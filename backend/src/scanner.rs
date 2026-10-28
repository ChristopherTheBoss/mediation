//! File traversal runs in the Rust process, keeping Electron's UI thread free.
use crate::{
    metadata,
    models::{Media, ScanResult},
    paths,
};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

fn kind(extension: &str) -> Option<&'static str> {
    match extension {
        "mp3" | "flac" | "m4a" | "aac" | "ogg" | "opus" | "wav" | "wma" | "aiff" | "alac" => {
            Some("music")
        }
        "mp4" | "mkv" | "webm" | "avi" | "mov" | "m4v" | "wmv" | "ts" | "mts" | "mpeg" | "mpg" => {
            Some("video")
        }
        _ => None,
    }
}

pub fn media_item(file: &Path, metadata: &fs::Metadata) -> Option<Media> {
    let normalized = paths::absolute(file);
    let file = normalized.as_path();
    let extension = file.extension()?.to_str()?.to_lowercase();
    let media_kind = kind(&extension)?;
    let file_string = paths::display(file);
    let identity = if cfg!(windows) {
        file_string.to_lowercase()
    } else {
        file_string.clone()
    };
    let digest = format!("{:x}", Sha256::digest(identity.as_bytes()));
    let (tags, duration) = metadata::read(file, media_kind == "music");
    Some(Media {
        id: digest[..24].into(),
        path: file_string,
        title: tags.title.clone().unwrap_or_else(|| {
            file.file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .replace('_', " ")
        }),
        folder: file
            .parent()?
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
        kind: media_kind.into(),
        format: extension.to_uppercase(),
        bytes: metadata.len() as f64,
        tags,
        duration,
        modified: metadata
            .modified()
            .ok()?
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_secs_f64()
            * 1000.0,
    })
}

pub fn scan(folders: &[String]) -> ScanResult {
    let mut result = ScanResult::default();
    let mut items = HashMap::new();
    let mut visited = HashSet::new();
    let mut pending: Vec<PathBuf> = folders
        .iter()
        .map(|folder| paths::absolute(Path::new(folder)))
        .collect();
    while let Some(folder) = pending.pop() {
        if !visited.insert(paths::key(&folder)) {
            continue;
        }
        let entries = match fs::read_dir(&folder) {
            Ok(entries) => entries,
            Err(error) => {
                warn(&mut result, &folder, &error);
                continue;
            }
        };
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    warn(&mut result, &folder, &error);
                    continue;
                }
            };
            let file = entry.path();
            let file_type = match entry.file_type() {
                Ok(value) => value,
                Err(error) => {
                    warn(&mut result, &file, &error);
                    continue;
                }
            };
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                pending.push(file);
            } else if file_type.is_file()
                && file
                    .extension()
                    .and_then(|v| v.to_str())
                    .is_some_and(|v| kind(&v.to_lowercase()).is_some())
            {
                match entry.metadata() {
                    Ok(metadata) => {
                        if let Some(item) = media_item(&file, &metadata) {
                            items.insert(item.id.clone(), item);
                        }
                    }
                    Err(error) => warn(&mut result, &file, &error),
                }
            }
        }
    }
    result.items = items.into_values().collect();
    result
        .items
        .sort_by_cached_key(|item| item.title.to_lowercase());
    result
}

fn warn(result: &mut ScanResult, path: &Path, error: &std::io::Error) {
    result.unreadable.push(paths::display(path));
    result
        .warnings
        .push(format!("{}: {}", path.display(), error));
}
