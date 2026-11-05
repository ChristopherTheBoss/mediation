//! Extract original embedded image bytes on demand, never while indexing tags.
use anyhow::{Context, Result, ensure};
use lofty::{config::ParseOptions, file::TaggedFileExt, picture::PictureType, probe::Probe};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddedArtwork {
    pub file: String,
    pub front: bool,
}

pub fn embedded(file: &Path, directory: &Path) -> Result<Vec<EmbeddedArtwork>> {
    extract(file, directory, false)
}

pub fn inspect(file: &Path, directory: &Path) -> Result<Vec<EmbeddedArtwork>> {
    extract(file, directory, true)
}

fn extract(file: &Path, directory: &Path, strict: bool) -> Result<Vec<EmbeddedArtwork>> {
    let _guard = if strict {
        Some(crate::file_edit::locked_read(file)?)
    } else {
        None
    };
    let load = || {
        Probe::open(file)?
            .options(
                ParseOptions::new()
                    .read_cover_art(true)
                    .read_properties(false),
            )
            .guess_file_type()?
            .read()
    };
    let tagged = match load() {
        Ok(tagged) => tagged,
        Err(error) if strict => return Err(error).context("Could not inspect embedded artwork"),
        Err(_) => return Ok(Vec::new()),
    };
    let mut pictures = Vec::new();
    for picture in tagged.tags().iter().flat_map(|tag| tag.pictures()) {
        let data = picture.data();
        if strict {
            ensure!(
                !data.is_empty() && data.len() <= 32 * 1024 * 1024 && pictures.len() < 16,
                "Artwork analysis cannot include an empty/oversized image or more than 16 images per file"
            );
        }
        if data.is_empty() || data.len() > 32 * 1024 * 1024 || pictures.len() >= 16 {
            continue;
        }
        fs::create_dir_all(directory)?;
        let name = format!("{:x}.art", Sha256::digest(data));
        let target = directory.join(name);
        if !target.exists() || (strict && fs::read(&target).is_ok_and(|cached| cached != data)) {
            fs::write(&target, data)?;
        }
        pictures.push(EmbeddedArtwork {
            file: target.to_string_lossy().into_owned(),
            front: picture.pic_type() == PictureType::CoverFront,
        });
    }
    Ok(pictures)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lofty::{
        config::WriteOptions,
        file::AudioFile,
        picture::{MimeType, Picture},
    };

    #[test]
    fn original_cover_bytes_are_cached_without_modifying_the_media() {
        let temporary = tempfile::tempdir().unwrap();
        let file = temporary.path().join("track.mp3");
        let image = include_bytes!("../../src/assets/mumedia.png");
        fs::write(
            &file,
            include_bytes!("../../test/fixtures/tagged-track.mp3"),
        )
        .unwrap();
        let mut tagged = Probe::open(&file).unwrap().read().unwrap();
        tagged.primary_tag_mut().unwrap().push_picture(
            Picture::unchecked(image.to_vec())
                .pic_type(PictureType::CoverFront)
                .mime_type(MimeType::Png)
                .build(),
        );
        tagged.save_to_path(&file, WriteOptions::default()).unwrap();
        let original = fs::read(&file).unwrap();
        let cache = temporary.path().join("artwork");
        let covers = embedded(&file, &cache).unwrap();
        assert_eq!(covers.len(), 1);
        assert!(covers[0].front);
        assert_eq!(fs::read(&covers[0].file).unwrap(), image);
        let modified = fs::metadata(&covers[0].file).unwrap().modified().unwrap();
        embedded(&file, &cache).unwrap();
        assert_eq!(
            fs::metadata(&covers[0].file).unwrap().modified().unwrap(),
            modified
        );
        assert_eq!(fs::read(&file).unwrap(), original);
        assert_eq!(fs::read_dir(cache).unwrap().count(), 1);
        fs::write(&covers[0].file, b"damaged cached image").unwrap();
        let checked = inspect(&file, &temporary.path().join("artwork")).unwrap();
        assert_eq!(fs::read(&checked[0].file).unwrap(), image);
        assert_eq!(fs::read(&file).unwrap(), original);
    }

    #[test]
    fn unavailable_and_unsupported_media_leave_no_artwork_cache() {
        let temporary = tempfile::tempdir().unwrap();
        let file = temporary.path().join("broken.mp3");
        let cache = temporary.path().join("artwork");
        assert!(embedded(&file, &cache).unwrap().is_empty());
        fs::write(&file, "not audio").unwrap();
        assert!(embedded(&file, &cache).unwrap().is_empty());
        assert!(!cache.exists());
        assert!(inspect(&file, &cache).is_err());
    }
}
