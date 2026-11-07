use image::{ImageBuffer, ImageEncoder, Rgba, codecs::png::PngEncoder};
use mumedia_library::cover_palette::{self, CoverPalette};
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

fn temporary() -> tempfile::TempDir {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/test-data");
    fs::create_dir_all(&root).unwrap();
    tempfile::Builder::new()
        .prefix("palettes-")
        .tempdir_in(root)
        .unwrap()
}

fn save(root: &Path, pixels: ImageBuffer<Rgba<u8>, Vec<u8>>, profile: Option<Vec<u8>>) -> String {
    fs::create_dir_all(root.join("artwork")).unwrap();
    let mut bytes = Vec::new();
    let mut encoder = PngEncoder::new(&mut bytes);
    if let Some(profile) = profile {
        encoder.set_icc_profile(profile).unwrap();
    }
    encoder
        .write_image(
            pixels.as_raw(),
            pixels.width(),
            pixels.height(),
            image::ExtendedColorType::Rgba8,
        )
        .unwrap();
    let asset = format!("{:x}", Sha256::digest(&bytes));
    fs::write(root.join("artwork").join(format!("{asset}.art")), bytes).unwrap();
    asset
}

fn generate(root: &Path, asset: &str) -> CoverPalette {
    cover_palette::generate(&root.join("artwork"), &root.join("palettes"), asset).unwrap()
}

#[test]
fn extracts_default_light_and_dark_and_reuses_repairs_and_versions_the_album_cache() {
    let temporary = temporary();
    let root = temporary.path();
    let colors = [
        [25, 30, 35, 255],
        [220, 222, 215, 255],
        [50, 60, 40, 255],
        [180, 190, 160, 255],
    ];
    let asset = save(
        root,
        ImageBuffer::from_fn(256, 256, |x, y| {
            Rgba(colors[((x / 128) + 2 * (y / 128)) as usize])
        }),
        None,
    );
    let source = root.join("artwork").join(format!("{asset}.art"));
    let original = fs::read(&source).unwrap();
    let first = generate(root, &asset);
    assert!(!first.cached);
    assert_eq!((first.width, first.height), (256, 256));
    assert_eq!((first.sample_width, first.sample_height), (256, 256));
    assert_eq!(first.algorithm, "K-means");
    assert_eq!(
        first
            .default
            .iter()
            .map(|color| color.population)
            .sum::<usize>(),
        256 * 256,
        "all source pixels contribute to this opaque four-color cover"
    );
    assert!(!first.light.is_empty());
    assert!(!first.default.is_empty());
    assert!(first.default.iter().any(|color| color.lab[0] < 50.0));
    assert!(first.default.iter().any(|color| color.lab[0] > 50.0));
    assert!(!first.dark.is_empty());
    assert!(first.light.iter().all(|swatch| swatch.lab[0] > 50.0));
    assert!(first.dark.iter().any(|swatch| swatch.lab[0] < 50.0));
    // Presets rank cover colors; they are not strict lightness cutoffs.
    let average = |colors: &[cover_palette::ColorSwatch]| {
        colors.iter().map(|color| color.lab[0]).sum::<f64>() / colors.len() as f64
    };
    assert!(average(&first.dark) < average(&first.light));
    assert!(
        first
            .default
            .iter()
            .chain(&first.light)
            .chain(&first.dark)
            .all(|color| color.hex.len() == 7 && color.ratio > 0.0)
    );
    let second = generate(root, &asset);
    assert!(second.cached);
    assert_eq!(second.elapsed_ms, first.elapsed_ms);
    assert_eq!(
        first.default[0].oklch, second.default[0].oklch,
        "cache reads preserve OKLCH precision"
    );
    assert_eq!(
        fs::read(&source).unwrap(),
        original,
        "original artwork is never rewritten"
    );
    let cache = root.join("palettes").join(format!("{asset}.json"));
    fs::write(&cache, "truncated").unwrap();
    assert!(!generate(root, &asset).cached);
    let mut stale: serde_json::Value = serde_json::from_slice(&fs::read(&cache).unwrap()).unwrap();
    stale["version"] = "auto-palette-0.9.2-cover-v1".into();
    stale.as_object_mut().unwrap().remove("default");
    fs::write(&cache, serde_json::to_vec(&stale).unwrap()).unwrap();
    let upgraded = generate(root, &asset);
    assert!(!upgraded.cached);
    assert!(!upgraded.default.is_empty());
    let mut downsampled: serde_json::Value = serde_json::to_value(&upgraded).unwrap();
    downsampled["version"] = "auto-palette-0.9.2-cover-v2".into();
    downsampled["sampleWidth"] = 128.into();
    downsampled["sampleHeight"] = 128.into();
    fs::write(&cache, serde_json::to_vec(&downsampled).unwrap()).unwrap();
    let full = generate(root, &asset);
    assert!(!full.cached);
    assert_eq!((full.sample_width, full.sample_height), (256, 256));
    let mut legacy = serde_json::to_value(&full).unwrap();
    legacy["version"] = "auto-palette-0.9.2-cover-v4-snic-256".into();
    for theme in ["default", "light", "dark"] {
        for color in legacy[theme].as_array_mut().unwrap() {
            color.as_object_mut().unwrap().remove("oklch");
        }
    }
    fs::write(&cache, serde_json::to_vec(&legacy).unwrap()).unwrap();
    let upgraded = generate(root, &asset);
    assert!(!upgraded.cached);
    assert!(
        upgraded.default[0]
            .oklch
            .iter()
            .all(|value| value.is_finite())
    );
}

#[test]
fn oklch_uses_css_units_and_retains_more_than_display_precision() {
    let temporary = temporary();
    let root = temporary.path();
    let asset = save(
        root,
        ImageBuffer::from_pixel(1, 1, Rgba([255, 0, 0, 255])),
        None,
    );
    let palette = generate(root, &asset);
    let [l, c, h] = palette.default[0].oklch;
    assert!((l - 0.627955).abs() < 0.001);
    assert!((c - 0.25768).abs() < 0.001);
    assert!((h - 29.234).abs() < 0.1);
    assert!(
        (l * 100.0 - (l * 100.0).round()).abs() > 1e-6,
        "OKLCH output must not use the library's two-decimal Display formatter"
    );
}

#[test]
fn thin_colored_marks_are_not_averaged_into_the_paper_background() {
    let temporary = temporary();
    let root = temporary.path();
    // Synthetic print-like artwork, not a bundled copy of a copyrighted cover.
    let image = ImageBuffer::from_fn(512, 512, |x, y| {
        let dx = x as f64 - 256.0;
        let dy = y as f64 - 256.0;
        let radius = dx.hypot(dy);
        let stripe = (dy.atan2(dx) * 72.0 / std::f64::consts::TAU).rem_euclid(1.0);
        if (110.0..240.0).contains(&radius) && stripe < 0.04 {
            Rgba([170, 65, 65, 255])
        } else {
            let texture = ((x * 7 + y * 11) % 7) as u8;
            Rgba([178 + texture, 155 + texture, 128 + texture, 255])
        }
    });
    let asset = save(root, image, None);
    let palette = generate(root, &asset);
    let red = |color: &cover_palette::ColorSwatch| {
        color.rgb[0] as f64 > color.rgb[1] as f64 * 1.25
            && color.rgb[0] as f64 > color.rgb[2] as f64 * 1.3
    };
    assert!(
        palette.default.iter().any(red),
        "default selection must retain a distinct red accent: {:?}",
        palette
            .default
            .iter()
            .map(|color| &color.hex)
            .collect::<Vec<_>>()
    );
}

#[test]
fn monochrome_transparent_and_tiny_covers_do_not_prevent_later_extractions() {
    let temporary = temporary();
    let root = temporary.path();
    for color in [
        [255, 255, 255, 255],
        [0, 0, 0, 255],
        [150, 150, 150, 255],
        [0, 0, 0, 0],
    ] {
        let asset = save(root, ImageBuffer::from_pixel(1, 1, Rgba(color)), None);
        let palette = generate(root, &asset);
        assert_eq!(
            (palette.sample_width, palette.sample_height),
            (1, 1),
            "tiny covers are not enlarged"
        );
        if color[3] == 0 {
            assert!(
                palette.default.is_empty() && palette.light.is_empty() && palette.dark.is_empty()
            );
        }
        assert!(palette.default.len() <= 8 && palette.light.len() <= 8 && palette.dark.len() <= 8);
    }
}

#[test]
fn downsampling_preserves_the_whole_cover_and_its_landscape_or_portrait_shape() {
    let temporary = temporary();
    let root = temporary.path();
    for (width, height, expected) in [(512, 256, (256, 128)), (256, 512, (128, 256))] {
        let asset = save(
            root,
            ImageBuffer::from_fn(width, height, |x, y| {
                let first_half = if width > height {
                    x < width / 2
                } else {
                    y < height / 2
                };
                Rgba(if first_half {
                    [25, 30, 35, 255]
                } else {
                    [220, 222, 215, 255]
                })
            }),
            None,
        );
        let palette = generate(root, &asset);
        assert_eq!((palette.width, palette.height), (width, height));
        assert_eq!((palette.sample_width, palette.sample_height), expected);
        assert!(
            palette.default.iter().any(|color| color.lab[0] < 50.0),
            "the dark half remains in the sample"
        );
        assert!(
            palette.default.iter().any(|color| color.lab[0] > 50.0),
            "the light half remains in the sample"
        );
    }
}

#[test]
fn uses_embedded_rgb_icc_profiles_before_palette_extraction() {
    let temporary = temporary();
    let root = temporary.path();
    let pixels = ImageBuffer::from_pixel(128, 128, Rgba([160, 100, 60, 255]));
    let untagged = save(root, pixels.clone(), None);
    let tagged = save(
        root,
        pixels,
        Some(moxcms::ColorProfile::new_display_p3().encode().unwrap()),
    );
    let plain = generate(root, &untagged);
    let converted = generate(root, &tagged);
    assert_eq!(converted.color_profile, "ICC converted to sRGB");
    let a = plain.light.iter().chain(&plain.dark).next().unwrap();
    let b = converted
        .light
        .iter()
        .chain(&converted.dark)
        .next()
        .unwrap();
    assert_ne!(
        a.rgb, b.rgb,
        "P3 channel values cannot be silently reinterpreted as sRGB"
    );
    let mut bytes = Vec::new();
    let mut encoder = PngEncoder::new(&mut bytes);
    encoder
        .set_icc_profile(
            moxcms::ColorProfile::new_gray_with_gamma(2.2)
                .encode()
                .unwrap(),
        )
        .unwrap();
    encoder
        .write_image(
            &[120, 255].repeat(128 * 128),
            128,
            128,
            image::ExtendedColorType::La8,
        )
        .unwrap();
    let asset = format!("{:x}", Sha256::digest(&bytes));
    fs::write(root.join("artwork").join(format!("{asset}.art")), bytes).unwrap();
    let gray = generate(root, &asset);
    assert_eq!(gray.color_profile, "ICC converted to sRGB");
    assert!(
        gray.light
            .iter()
            .chain(&gray.dark)
            .all(|color| color.rgb[0].abs_diff(color.rgb[1]) <= 1
                && color.rgb[1].abs_diff(color.rgb[2]) <= 1)
    );
}

#[test]
fn rejects_unknown_traversal_corrupt_and_misnamed_assets_without_writing_a_palette() {
    let temporary = temporary();
    let root = temporary.path();
    for asset in ["../secret", "x", &"A".repeat(64), &"0".repeat(64)] {
        assert!(
            cover_palette::generate(&root.join("artwork"), &root.join("palettes"), asset).is_err()
        );
    }
    fs::create_dir_all(root.join("artwork")).unwrap();
    fs::write(
        root.join("artwork").join(format!("{}.art", "0".repeat(64))),
        b"corrupt",
    )
    .unwrap();
    assert!(
        cover_palette::generate(
            &root.join("artwork"),
            &root.join("palettes"),
            &"0".repeat(64)
        )
        .is_err()
    );
    assert!(!root.join("palettes").exists());
}
