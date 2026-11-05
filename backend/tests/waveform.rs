use mumedia_library::{service::Service, waveform};
use serde_json::json;
use std::{f64::consts::TAU, fs, path::Path};

fn temporary() -> tempfile::TempDir {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/test-data");
    fs::create_dir_all(&root).unwrap();
    tempfile::Builder::new()
        .prefix("waveform-")
        .tempdir_in(root)
        .unwrap()
}

// Three amplitude regions, including silence; optionally opposite-phase stereo.
fn wav(frames: usize, channels: u16, silent: bool) -> Vec<u8> {
    let rate = 8000u32;
    let length = frames as u32 * channels as u32 * 2;
    let mut data = Vec::new();
    data.extend_from_slice(b"RIFF");
    data.extend_from_slice(&(36 + length).to_le_bytes());
    data.extend_from_slice(b"WAVEfmt ");
    data.extend_from_slice(&16u32.to_le_bytes());
    data.extend_from_slice(&1u16.to_le_bytes());
    data.extend_from_slice(&channels.to_le_bytes());
    data.extend_from_slice(&rate.to_le_bytes());
    data.extend_from_slice(&(rate * channels as u32 * 2).to_le_bytes());
    data.extend_from_slice(&(channels * 2).to_le_bytes());
    data.extend_from_slice(&16u16.to_le_bytes());
    data.extend_from_slice(b"data");
    data.extend_from_slice(&length.to_le_bytes());
    for frame in 0..frames {
        let amplitude = if silent || frame >= frames * 2 / 3 {
            0.0
        } else if frame < frames / 3 {
            0.15
        } else {
            0.75
        };
        let sample =
            ((frame as f64 * TAU * 125.0 / rate as f64).sin() * amplitude * i16::MAX as f64) as i16;
        for channel in 0..channels {
            data.extend_from_slice(
                &(if channel % 2 == 0 { sample } else { -sample }).to_le_bytes(),
            );
        }
    }
    data
}

#[test]
fn generates_real_svg_and_packed_amplitudes_then_reuses_and_repairs_the_cache() {
    let root = temporary();
    let source = root.path().join("test.wav");
    let cache = root.path().join("cache");
    let original = wav(16280, 2, false);
    fs::write(&source, &original).unwrap();
    let first = waveform::generate(&source, &cache).unwrap();
    assert!(!first.cached);
    assert_eq!(first.points, 204);
    assert_eq!(first.points_per_second, 100);
    assert!((first.duration - 2.035).abs() < 0.000001);
    assert!(first.svg.starts_with("<svg "));
    assert!(first.svg.contains("<path d=\"M"));
    assert!(!first.svg.contains("NaN"));
    assert!(!first.svg.contains("<image"));
    let file = fs::read_dir(&cache)
        .unwrap()
        .map(|file| file.unwrap().path())
        .find(|p| p.extension().unwrap() == "wave")
        .unwrap();
    let bytes = fs::read(&file).unwrap();
    assert_eq!(bytes.len(), 48 + 204);
    let points = &bytes[48..];
    assert!(
        (45..=58).contains(&points[20]),
        "quiet region must remain quieter, without stereo cancellation"
    );
    assert!(points[100] >= 250);
    assert_eq!(points[180], 0);
    let modified = fs::metadata(&file).unwrap().modified().unwrap();
    let again = waveform::generate(&source, &cache).unwrap();
    assert!(again.cached);
    assert_eq!(again.svg, first.svg);
    assert_eq!(fs::metadata(&file).unwrap().modified().unwrap(), modified);
    fs::write(&file, &bytes[..60]).unwrap();
    assert!(!waveform::generate(&source, &cache).unwrap().cached);
    assert_eq!(
        fs::read(&source).unwrap(),
        original,
        "source audio is never modified"
    );
    fs::write(&source, wav(24000, 1, true)).unwrap();
    let changed = waveform::generate(&source, &cache).unwrap();
    assert!(!changed.cached);
    assert_eq!(changed.points, 300);
    assert!(
        fs::read(&file).unwrap()[48..]
            .iter()
            .all(|point| *point == 0)
    );
    assert_eq!(
        fs::read_dir(cache).unwrap().count(),
        2,
        "obsolete versions are replaced"
    );
}

#[test]
fn supports_mp3_and_rejects_invalid_or_missing_audio_without_poisoning_future_requests() {
    let root = temporary();
    let source = root.path().join("test.mp3");
    let cache = root.path().join("cache");
    assert!(waveform::generate(&source, &cache).is_err());
    fs::write(&source, "not audio").unwrap();
    assert!(waveform::generate(&source, &cache).is_err());
    fs::write(
        &source,
        include_bytes!("../../test/fixtures/tagged-track.mp3"),
    )
    .unwrap();
    let result = waveform::generate(&source, &cache).unwrap();
    assert!(result.duration > 0.0);
    assert!(result.points > 0);
    assert!(waveform::generate(&source, &cache).unwrap().cached);
}

#[test]
fn service_only_decodes_indexed_music_and_a_separate_worker_can_share_the_library() {
    let root = temporary();
    let music = root.path().join("music");
    fs::create_dir(&music).unwrap();
    fs::write(music.join("test.wav"), wav(8000, 1, false)).unwrap();
    fs::write(music.join("video.mp4"), "video").unwrap();
    let data = root.path().join("data");
    let library = Service::open(&data).unwrap();
    let snapshot = library
        .dispatch("folders.add", json!({"folders":[music]}))
        .unwrap();
    let id = snapshot["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["kind"] == "music")
        .unwrap()["id"]
        .as_str()
        .unwrap();
    let worker = Service::open(&data).unwrap();
    assert!(
        worker
            .dispatch(
                "waveform.generate",
                json!({"id": "missing", "path": music.join("test.wav")})
            )
            .is_err()
    );
    let video = snapshot["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["kind"] == "video")
        .unwrap()["id"]
        .as_str()
        .unwrap();
    assert!(
        worker
            .dispatch("waveform.generate", json!({"id":video}))
            .is_err()
    );
    assert_eq!(
        worker
            .dispatch("waveform.generate", json!({"id":id}))
            .unwrap()["points"],
        100
    );
    assert_eq!(
        library.dispatch("library.get", json!({})).unwrap()["items"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
}
