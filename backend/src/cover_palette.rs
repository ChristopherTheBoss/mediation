//! Read-only cover analysis. Production requests run on the dedicated palette thread.
use anyhow::{Context, Result, ensure};
use auto_palette::{Algorithm, ImageData, Palette, Swatch, Theme};
use image::{DynamicImage, ImageDecoder, ImageReader, imageops::FilterType};
use moxcms::{ColorProfile, DataColorSpace, Layout, TransformOptions};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, io::Cursor, path::Path, time::Instant};

pub const VERSION: &str = "auto-palette-0.9.2-cover-v6-kmeans-nearest-256-oklch";
pub const SAMPLE_SIZE: u32 = 256;
const MAX_DIMENSION: u32 = 32768;
const COLORS: usize = 8;
const MAX_IMAGE_BYTES: u64 = 32 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    asset: String,
}

pub fn request(
    artwork: &Path,
    cache: &Path,
    params: serde_json::Value,
) -> Result<serde_json::Value> {
    let input: Input = serde_json::from_value(params)?;
    Ok(serde_json::to_value(generate(
        artwork,
        cache,
        &input.asset,
    )?)?)
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorSwatch {
    pub hex: String,
    pub rgb: [u8; 3],
    pub lab: [f64; 3],
    pub oklch: [f64; 3],
    pub population: usize,
    pub ratio: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverPalette {
    pub version: String,
    pub asset: String,
    pub width: u32,
    pub height: u32,
    pub sample_width: u32,
    pub sample_height: u32,
    pub color_profile: String,
    pub algorithm: String,
    pub default: Vec<ColorSwatch>,
    pub light: Vec<ColorSwatch>,
    pub dark: Vec<ColorSwatch>,
    pub default_note: Option<String>,
    pub light_note: Option<String>,
    pub dark_note: Option<String>,
    pub swatches: usize,
    pub elapsed_ms: u64,
    pub cached: bool,
}

fn swatch(value: Swatch<f64>) -> ColorSwatch {
    let color = value.color();
    let rgb = color.to_rgb();
    let lab = color.to_lab();
    let oklch = color.to_oklch();
    ColorSwatch {
        hex: color.to_hex_string(),
        rgb: [rgb.r, rgb.g, rgb.b],
        lab: [lab.l, lab.a, lab.b],
        oklch: [oklch.l, oklch.c, oklch.h.to_degrees()],
        population: value.population(),
        ratio: value.ratio(),
    }
}

fn select(
    palette: &Palette<f64>,
    theme: Option<Theme>,
) -> Result<(Vec<ColorSwatch>, Option<String>)> {
    let selected = match theme {
        Some(theme) => palette.find_swatches_with_theme(COLORS, theme),
        None => palette.find_swatches(COLORS),
    };
    match selected {
        Ok(swatches) => Ok((swatches.into_iter().map(swatch).collect(), None)),
        // A monochrome cover can leave a preset with no eligible weights.
        // Keep the other preset and expose the library's explanation for review.
        Err(auto_palette::Error::SwatchSelectionError { cause }) => {
            Ok((Vec::new(), Some(cause.to_string())))
        }
        Err(error) => Err(error.into()),
    }
}

impl CoverPalette {
    fn valid(&self, asset: &str) -> bool {
        self.version == VERSION
            && self.asset == asset
            && (1..=MAX_DIMENSION).contains(&self.width)
            && (1..=MAX_DIMENSION).contains(&self.height)
            && (1..=self.width.min(SAMPLE_SIZE)).contains(&self.sample_width)
            && (1..=self.height.min(SAMPLE_SIZE)).contains(&self.sample_height)
            && self.algorithm == "K-means"
            && self.default.len() <= COLORS
            && self.light.len() <= COLORS
            && self.dark.len() <= COLORS
            && self
                .default
                .iter()
                .chain(&self.light)
                .chain(&self.dark)
                .all(|color| {
                    color.hex.eq_ignore_ascii_case(&format!(
                        "#{:02x}{:02x}{:02x}",
                        color.rgb[0], color.rgb[1], color.rgb[2]
                    )) && color.lab.iter().all(|value| value.is_finite())
                        && color.oklch.iter().all(|value| value.is_finite())
                        && (0.0..=1.0001).contains(&color.oklch[0])
                        && color.oklch[1] >= 0.0
                        && (0.0..360.0).contains(&color.oklch[2])
                        && color.ratio.is_finite()
                        && (0.0..=1.0).contains(&color.ratio)
                        && color.population > 0
                })
    }
}

/// The asset is an immutable SHA-256 image already selected by AlbumArtwork.
/// Accepting only this name keeps all input inside the private artwork cache.
pub fn generate(artwork: &Path, cache: &Path, asset: &str) -> Result<CoverPalette> {
    ensure!(
        asset.len() == 64
            && asset
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)),
        "Invalid cover asset"
    );
    let source = artwork.join(format!("{asset}.art"));
    let metadata = fs::symlink_metadata(&source).context("Album cover is unavailable")?;
    ensure!(
        metadata.is_file() && metadata.len() <= MAX_IMAGE_BYTES,
        "Album cover is not a supported cache file"
    );
    let bytes = fs::read(&source)?;
    ensure!(
        bytes.len() as u64 <= MAX_IMAGE_BYTES && format!("{:x}", Sha256::digest(&bytes)) == asset,
        "Album cover cache failed its fingerprint check"
    );
    let target = cache.join(format!("{asset}.json"));
    if fs::metadata(&target).is_ok_and(|metadata| metadata.len() <= 64 * 1024)
        && let Ok(bytes) = fs::read(&target)
        && let Ok(mut palette) = serde_json::from_slice::<CoverPalette>(&bytes)
        && palette.valid(asset)
    {
        palette.cached = true;
        return Ok(palette);
    }
    let started = Instant::now();
    let mut reader = ImageReader::new(Cursor::new(&bytes)).with_guessed_format()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_DIMENSION);
    limits.max_image_height = Some(MAX_DIMENSION);
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader
        .into_decoder()
        .context("Could not decode the album cover")?;
    ensure!(
        decoder.total_bytes() <= 256 * 1024 * 1024,
        "Album cover is too large to analyze"
    );
    let profile = decoder
        .icc_profile()
        .context("Could not read the cover color profile")?;
    let (width, height) = decoder.dimensions();
    let image = DynamicImage::from_decoder(decoder)?;
    let mut pixels = if width > SAMPLE_SIZE || height > SAMPLE_SIZE {
        // Sample original pixels across the entire cover. Averaging filters can
        // blend thin colored marks into their background before clustering.
        let pixels = image
            .resize(SAMPLE_SIZE, SAMPLE_SIZE, FilterType::Nearest)
            .into_rgba8();
        drop(image);
        pixels
    } else {
        image.into_rgba8()
    };
    let (sample_width, sample_height) = pixels.dimensions();
    let color_profile = if let Some(profile) = profile {
        let source = ColorProfile::new_from_slice(&profile).context("Invalid cover ICC profile")?;
        ensure!(
            matches!(
                source.color_space,
                DataColorSpace::Rgb | DataColorSpace::Gray
            ),
            "Unsupported cover ICC color space"
        );
        let gray: Vec<u8> = if source.color_space == DataColorSpace::Gray {
            pixels
                .pixels()
                .flat_map(|pixel| [pixel[0], pixel[3]])
                .collect()
        } else {
            Vec::new()
        };
        let (layout, input) = if gray.is_empty() {
            (Layout::Rgba, pixels.as_raw().as_slice())
        } else {
            (Layout::GrayAlpha, gray.as_slice())
        };
        let transform = source
            .create_transform_8bit(
                layout,
                &ColorProfile::new_srgb(),
                Layout::Rgba,
                TransformOptions::default(),
            )
            .context("Cover ICC profile cannot be converted to sRGB")?;
        let mut output = vec![0; pixels.len()];
        transform
            .transform(input, &mut output)
            .context("Could not convert cover colors to sRGB")?;
        pixels.as_mut().copy_from_slice(&output);
        "ICC converted to sRGB"
    } else {
        "Untagged RGB interpreted as sRGB"
    };
    let image_data = ImageData::new(sample_width, sample_height, pixels.as_raw())?;
    // K-means preserves distinct accents that spatial region-growing can average
    // into a larger surrounding region (for example, fine ink on paper).
    let palette = Palette::<f64>::builder()
        .algorithm(Algorithm::KMeans)
        .build(&image_data)?;
    let (default, default_note) = select(&palette, None)?;
    let (light, light_note) = select(&palette, Some(Theme::Light))?;
    let (dark, dark_note) = select(&palette, Some(Theme::Dark))?;
    let result = CoverPalette {
        version: VERSION.to_owned(),
        asset: asset.to_owned(),
        width,
        height,
        sample_width,
        sample_height,
        color_profile: color_profile.to_owned(),
        algorithm: "K-means".to_owned(),
        default,
        light,
        dark,
        default_note,
        light_note,
        dark_note,
        swatches: palette.len(),
        elapsed_ms: started.elapsed().as_millis() as u64,
        cached: false,
    };
    ensure!(
        result.valid(asset),
        "Palette extraction returned invalid color data"
    );
    fs::create_dir_all(cache)?;
    let temporary = tempfile::NamedTempFile::new_in(cache)?;
    serde_json::to_writer(temporary.as_file(), &result)?;
    temporary
        .persist(&target)
        .context("Could not cache album palettes")?;
    Ok(result)
}
