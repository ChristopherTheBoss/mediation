//! Export a waveform without starting Electron or changing a media library.
use anyhow::{Context, Result, ensure};
use mumedia_library::waveform;
use std::{fs, io::Write, path::PathBuf};

fn main() -> Result<()> {
    let arguments: Vec<_> = std::env::args_os().skip(1).collect();
    ensure!(
        arguments.len() == 2,
        "Usage: waveform <audio file> <output.svg>"
    );
    let source = PathBuf::from(&arguments[0]);
    let output = PathBuf::from(&arguments[1]);
    let parent = output
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or(std::path::Path::new("."));
    fs::create_dir_all(parent)?;
    ensure!(
        output
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("svg")),
        "Output filename must end in .svg"
    );
    ensure!(!output.exists(), "Choose an unused output filename");
    let result = waveform::generate(&source, &parent.join("waveform-cache"))?;
    // create_new also protects existing audio through symlinks and hard links.
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&output)
        .context("Could not create SVG output")?
        .write_all(result.svg.as_bytes())?;
    println!(
        "{} points, {:.3} seconds, cache hit: {} → {}",
        result.points,
        result.duration,
        result.cached,
        output.display()
    );
    Ok(())
}
