//! Lexical paths preserve the JavaScript scanner's IDs, including offline paths.
//! Canonicalizing here would follow symlinks and change existing identities.
use std::path::{Component, Path, PathBuf};

pub fn absolute(path: &Path) -> PathBuf {
    let input = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(path)
    };
    let mut result = PathBuf::new();
    for component in input.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                result.pop();
            }
            value => result.push(value.as_os_str()),
        }
    }
    result
}

pub fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

pub fn key(path: &Path) -> String {
    let value = display(&absolute(path));
    if cfg!(windows) {
        value.to_lowercase()
    } else {
        value
    }
}

pub fn contains(folder: &str, file: &str) -> bool {
    // Path::starts_with compares whole components, unlike string prefixes.
    Path::new(&key(Path::new(file))).starts_with(Path::new(&key(Path::new(folder))))
}
