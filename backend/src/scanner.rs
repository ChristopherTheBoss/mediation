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
    preview_item(file, file, metadata)
}

// Read the source tags but identify the future library copy by its destination.
pub fn preview_item(source: &Path, file: &Path, metadata: &fs::Metadata) -> Option<Media> {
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
    let (tags, duration) = metadata::read(source, media_kind == "music");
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
    scan_cached(folders, &[])
}

// Automatic catch-up scans reuse unchanged tags; explicit Rescan still rereads them.
pub fn scan_cached(folders: &[String], previous: &[Media]) -> ScanResult {
    let cached: HashMap<_, _> = previous
        .iter()
        .map(|item| (paths::key(Path::new(&item.path)), item))
        .collect();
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
                        let modified = metadata
                            .modified()
                            .ok()
                            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                            .map(|time| time.as_secs_f64() * 1000.0);
                        let known = cached.get(&paths::key(&file)).filter(|item| {
                            item.bytes == metadata.len() as f64 && Some(item.modified) == modified
                        });
                        let item = if let Some(known) = known {
                            Some((*known).clone())
                        } else {
                            read_item(&file, &metadata, &mut result)
                        };
                        if let Some(item) = item {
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

fn read_item(file: &Path, metadata: &fs::Metadata, result: &mut ScanResult) -> Option<Media> {
    // An exclusively locked file is often being copied/tagged. Keep its old record
    // until a retry can read it instead of replacing good tags with a fallback.
    match fs::File::open(file) {
        Ok(_) => media_item(file, metadata),
        Err(error) => {
            warn(result, file, &error);
            None
        }
    }
}

pub struct Changes {
    pub result: ScanResult,
    pub scopes: Vec<String>,
    pub artwork_changed: bool,
}

pub fn scan_changed(folders: &[String], changed: &[String], previous: &[Media]) -> Changes {
    let mut scopes: Vec<String> = changed
        .iter()
        .map(|path| paths::display(&paths::absolute(Path::new(path))))
        .filter(|path| folders.iter().any(|root| paths::contains(root, path)))
        .collect();
    scopes.sort_by_key(|path| {
        (
            Path::new(path).components().count(),
            paths::key(Path::new(path)),
        )
    });
    let mut selected: Vec<String> = Vec::new();
    for scope in scopes {
        if !selected
            .iter()
            .any(|parent| paths::contains(parent, &scope))
        {
            selected.push(scope);
        }
    }
    let mut result = ScanResult::default();
    let mut scopes = Vec::new();
    let mut artwork_changed = false;
    for scope in selected {
        let file = Path::new(&scope);
        let extension = file
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let image = matches!(extension.as_str(), "jpg" | "jpeg" | "png" | "webp" | "bmp");
        result.unreadable.extend(
            folders
                .iter()
                .filter(|root| paths::contains(&scope, root) && !Path::new(root).is_dir())
                .cloned(),
        );
        let offline = folders
            .iter()
            .find(|root| paths::contains(root, &scope) && !Path::new(root).is_dir());
        if let Some(root) = offline {
            result.unreadable.push(root.clone());
            scopes.push(scope);
            continue;
        }
        // Match the full scanner's symlink policy, including changed descendants.
        let mut ancestor = Some(file);
        let mut linked = false;
        while let Some(path) = ancestor {
            if folders
                .iter()
                .any(|root| paths::key(Path::new(root)) == paths::key(path))
            {
                break;
            }
            if fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
                linked = true;
                break;
            }
            ancestor = path.parent();
        }
        if linked {
            scopes.push(scope);
            artwork_changed = true;
            continue;
        }
        match fs::metadata(file) {
            Ok(metadata) if metadata.is_dir() => {
                let scan = scan_cached(std::slice::from_ref(&scope), previous);
                result.items.extend(scan.items);
                result.unreadable.extend(scan.unreadable);
                result.warnings.extend(scan.warnings);
                scopes.push(scope);
                artwork_changed = true;
            }
            Ok(metadata) if metadata.is_file() && kind(&extension).is_some() => {
                if let Some(item) = read_item(file, &metadata, &mut result) {
                    result.items.push(item);
                    artwork_changed = true;
                }
                scopes.push(scope);
            }
            Ok(_) => {
                artwork_changed |= image;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if previous
                    .iter()
                    .any(|item| paths::contains(&scope, &item.path))
                {
                    scopes.push(scope);
                    artwork_changed = true;
                }
                artwork_changed |= image;
            }
            Err(error) => {
                warn(&mut result, file, &error);
                scopes.push(scope);
            }
        }
    }
    Changes {
        result,
        scopes,
        artwork_changed,
    }
}

fn warn(result: &mut ScanResult, path: &Path, error: &std::io::Error) {
    result.unreadable.push(paths::display(path));
    result
        .warnings
        .push(format!("{}: {}", path.display(), error));
}
