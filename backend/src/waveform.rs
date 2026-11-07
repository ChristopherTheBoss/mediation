//! Read-only audio decoding, packed amplitude caching, and reusable SVG overviews.
use anyhow::{Context, Result, anyhow, ensure};
use audio_waveform::{Measure, WaveformOptions, generate_from_samples, generate_from_u8_samples};
use audio_waveform_render::{Color, RenderOptions, WaveformStyle, render_svg};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{fs, io::ErrorKind, path::Path, time::UNIX_EPOCH};
use symphonia::core::{
    codecs::{
        CodecParameters,
        audio::{AudioDecoderOptions, CODEC_ID_NULL_AUDIO},
    },
    errors::Error,
    formats::{FormatOptions, probe::Hint},
    io::MediaSourceStream,
    meta::MetadataOptions,
};

pub const POINTS_PER_SECOND: usize = 100;
const MAX_POINTS: usize = POINTS_PER_SECOND * 86_400;
// Bump when decoding, quantization, or overview options change.
const VERSION: &[u8] = b"UMWF0001";
const HEADER: usize = 8 + 32 + 8;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Waveform {
    pub svg: String,
    pub duration: f64,
    pub points: usize,
    pub points_per_second: usize,
    pub cached: bool,
}

fn fingerprint(source: &Path) -> Result<[u8; 32]> {
    let metadata = fs::metadata(source).context("Could not read waveform source")?;
    ensure!(metadata.is_file(), "Waveform source is not a file");
    let modified = metadata.modified()?.duration_since(UNIX_EPOCH)?.as_nanos();
    let mut hash = Sha256::new();
    hash.update(VERSION);
    hash.update(fs::canonicalize(source)?.to_string_lossy().as_bytes());
    hash.update(metadata.len().to_le_bytes());
    hash.update(modified.to_le_bytes());
    Ok(hash.finalize().into())
}

fn cached(file: &Path, identity: &[u8; 32]) -> Option<(Vec<u8>, f64)> {
    if fs::metadata(file).ok()?.len() > (HEADER + MAX_POINTS) as u64 {
        return None;
    }
    let data = fs::read(file).ok()?;
    if data.len() <= HEADER || &data[..8] != VERSION || &data[8..40] != identity {
        return None;
    }
    let duration = f64::from_le_bytes(data[40..48].try_into().ok()?);
    if !duration.is_finite() || duration <= 0.0 {
        return None;
    }
    let points = data[HEADER..].to_vec();
    // A partial/truncated cache must not silently cover the entire track.
    if (points.len() as f64 - (duration * POINTS_PER_SECOND as f64).ceil()).abs() > 1.0 {
        return None;
    }
    Some((points, duration))
}

fn atomic_write(file: &Path, bytes: &[u8]) -> Result<()> {
    let temporary = file.with_extension(format!("{}.tmp", std::process::id()));
    let result = fs::write(&temporary, bytes).and_then(|_| fs::rename(&temporary, file));
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result.with_context(|| format!("Could not cache {}", file.display()))
}

/// Streams packets and retains only a 10 ms window plus the amplitude envelope.
/// Taking channel energy before reduction avoids cancellation of opposite-phase stereo.
fn decode(source: &Path) -> Result<(Vec<u8>, f64)> {
    let mut hint = Hint::new();
    if let Some(extension) = source.extension().and_then(|s| s.to_str()) {
        hint.with_extension(extension);
    }
    let stream = MediaSourceStream::new(Box::new(fs::File::open(source)?), Default::default());
    let mut format = symphonia::default::get_probe().probe(
        &hint,
        stream,
        FormatOptions::default(),
        MetadataOptions::default(),
    )?;
    let (track_id, parameters) = format
        .tracks()
        .iter()
        .find_map(|track| match &track.codec_params {
            Some(CodecParameters::Audio(parameters)) if parameters.codec != CODEC_ID_NULL_AUDIO => {
                Some((track.id, parameters.clone()))
            }
            _ => None,
        })
        .context("No audio track found")?;
    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(&parameters, &AudioDecoderOptions::default())?;
    let mut sample_rate = None;
    let options = WaveformOptions::new(1)
        .measure(Measure::Rms)
        .normalize(false);
    let mut interleaved = Vec::<f32>::new();
    let mut window = Vec::<f32>::new();
    let mut envelope = Vec::<f32>::new();
    let mut frames: usize = 0;
    let flush = |window: &mut Vec<f32>, envelope: &mut Vec<f32>| {
        if !window.is_empty() {
            envelope.push(generate_from_samples(window, &options)[0]);
            window.clear();
        }
    };
    loop {
        let packet = match format.next_packet() {
            Ok(Some(packet)) => packet,
            Ok(None) => break,
            Err(Error::IoError(error)) if error.kind() == ErrorKind::UnexpectedEof => break,
            Err(error) => return Err(anyhow!("Could not read audio packet: {error}")),
        };
        if packet.track_id != track_id {
            continue;
        }
        let decoded = decoder
            .decode(&packet)
            .context("Could not decode waveform audio")?;
        // Decoder output is authoritative (HE-AAC may expand the header's rate).
        let rate = decoded.spec().rate() as usize;
        ensure!(
            (100..=768_000).contains(&rate),
            "Unsupported audio sample rate"
        );
        ensure!(
            sample_rate.is_none_or(|previous| previous == rate),
            "Audio sample rate changed within the track"
        );
        sample_rate = Some(rate);
        let channels = decoded.num_planes();
        ensure!(
            (1..=32).contains(&channels),
            "Unsupported audio channel count"
        );
        decoded.copy_to_vec_interleaved(&mut interleaved);
        for frame in interleaved.chunks_exact(channels) {
            let energy = frame
                .iter()
                .map(|sample| {
                    if sample.is_finite() {
                        sample * sample
                    } else {
                        0.0
                    }
                })
                .sum::<f32>()
                / channels as f32;
            window.push(energy.sqrt());
            frames += 1;
            if frames * POINTS_PER_SECOND / rate > envelope.len() {
                flush(&mut window, &mut envelope);
                ensure!(
                    envelope.len() < MAX_POINTS,
                    "Waveforms are limited to tracks shorter than 24 hours"
                );
            }
        }
    }
    flush(&mut window, &mut envelope);
    ensure!(
        frames > 0 && !envelope.is_empty(),
        "Audio contains no decodable samples"
    );
    let maximum = envelope.iter().copied().fold(0.0f32, f32::max);
    let points = envelope
        .into_iter()
        .map(|value| {
            if maximum > 0.0 {
                (value / maximum * 255.0).round().clamp(0.0, 255.0) as u8
            } else {
                0
            }
        })
        .collect();
    Ok((
        points,
        frames as f64 / sample_rate.context("Audio sample rate is unknown")? as f64,
    ))
}

pub fn generate(source: &Path, directory: &Path) -> Result<Waveform> {
    let identity = fingerprint(source)?;
    fs::create_dir_all(directory)?;
    // Stable per-source filename: replacement does not leave obsolete cache versions behind.
    let name = format!(
        "{:x}",
        Sha256::digest(fs::canonicalize(source)?.to_string_lossy().as_bytes())
    );
    let file = directory.join(format!("{name}.wave"));
    let (points, duration, hit) = if let Some((points, duration)) = cached(&file, &identity) {
        (points, duration, true)
    } else {
        let (points, duration) = decode(source)?;
        ensure!(
            fingerprint(source)? == identity,
            "Audio changed while generating its waveform; try again"
        );
        let mut data = Vec::with_capacity(HEADER + points.len());
        data.extend_from_slice(VERSION);
        data.extend_from_slice(&identity);
        data.extend_from_slice(&duration.to_le_bytes());
        data.extend_from_slice(&points);
        atomic_write(&file, &data)?;
        (points, duration, false)
    };
    let overview = generate_from_u8_samples(
        &points,
        &WaveformOptions::new(points.len().min(2048))
            .measure(Measure::Peak)
            .normalize(false),
    );
    let svg = render_svg(
        &overview,
        &RenderOptions::new(2048, 32)
            .style(WaveformStyle::Polygon)
            .color(Color::rgb(255, 255, 255))
            .transparent_background()
            .padding(0)
            .mirror(true),
    )?;
    let svg_file = file.with_extension("svg");
    if !hit || !svg_file.exists() {
        atomic_write(&svg_file, svg.as_bytes())?;
    }
    Ok(Waveform {
        svg,
        duration,
        points: points.len(),
        points_per_second: POINTS_PER_SECOND,
        cached: hit,
    })
}
