//! Verified single-file writes, shared by manual and batch review workflows.
use crate::{
    file_edit, metadata,
    models::MediaTags,
    reverse_patch::{self, PatchInfo},
};
use anyhow::{Context, Result, ensure};
use lofty::{
    config::{ParseOptions, WriteOptions},
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
    tag::{ItemKey, Tag},
};
use serde::Serialize;
use std::{fs, io::Seek, path::Path};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Details {
    tags: MediaTags,
    sha256: String,
    writable: bool,
    read_only: bool,
    managed_read_only: bool,
    undo_patches: Vec<PatchInfo>,
    save_undo_patch: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub changed: bool,
    pub undo_patch: Option<PatchInfo>,
}

pub fn details(
    source: &Path,
    patches: &Path,
    save_undo_patch: bool,
    managed_hash: Option<&str>,
) -> Result<Details> {
    let mut guard = file_edit::locked_read(source)?;
    let sha256 = file_edit::hash(&mut guard)?;
    let tagged = Probe::open(source)?
        .options(ParseOptions::new().read_cover_art(false))
        .guess_file_type()?
        .read()?;
    let read_only = guard.metadata()?.permissions().readonly();
    let managed_read_only = read_only && managed_hash == Some(sha256.as_str());
    let writable = (!read_only || managed_read_only)
        && tagged
            .file_type()
            .tag_support(tagged.primary_tag_type())
            .is_writable();
    Ok(Details {
        tags: metadata::read(source, true).0,
        undo_patches: reverse_patch::available(patches, &sha256)?,
        sha256,
        writable,
        read_only,
        managed_read_only,
        save_undo_patch,
    })
}

fn validate(tags: &mut MediaTags) -> Result<()> {
    for field in [
        &mut tags.title,
        &mut tags.artist,
        &mut tags.album,
        &mut tags.album_artist,
        &mut tags.genre,
    ] {
        if let Some(text) = field {
            ensure!(
                text.chars().count() <= 2048 && !text.chars().any(char::is_control),
                "Tag text must be at most 2048 characters without control characters"
            );
            *text = text.trim().to_owned();
            if text.is_empty() {
                *field = None;
            }
        }
    }
    if let Some(side) = &mut tags.vinyl_side {
        *side = side.trim().to_ascii_uppercase();
        ensure!(
            side.len() == 1 && side.as_bytes()[0].is_ascii_uppercase(),
            "Vinyl side must be one letter, A–Z"
        );
        ensure!(
            tags.track_number.is_some(),
            "A vinyl side requires a track number"
        );
    }
    for value in [
        tags.year,
        tags.track_number,
        tags.track_total,
        tags.disc_number,
        tags.disc_total,
    ]
    .into_iter()
    .flatten()
    {
        ensure!(value > 0, "Tag numbers must be positive, or blank");
    }
    ensure!(
        tags.year.is_none_or(|year| year <= 9999),
        "Year must be between 1 and 9999"
    );
    Ok(())
}

pub fn save(
    source: &Path,
    patches: &Path,
    expected: &str,
    mut desired: MediaTags,
    undo: bool,
    managed_hash: Option<&str>,
) -> Result<Saved> {
    validate(&mut desired)?;
    let mut guard = file_edit::locked_read(source)?;
    ensure!(
        !guard.metadata()?.permissions().readonly() || managed_hash == Some(expected),
        "This file is read-only and is not protected by a matching µmedia processing stamp"
    );
    ensure!(
        file_edit::hash(&mut guard)? == expected,
        "The file changed since this editor opened. Reopen it before saving."
    );
    let before = metadata::read(source, true).0;
    // Check format support even when the user is approving unchanged tags.
    let mut tagged = Probe::open(source)?.guess_file_type()?.read()?;
    let primary = tagged.primary_tag_type();
    ensure!(
        tagged.file_type().tag_support(primary).is_writable(),
        "This audio format does not support tag writing"
    );
    if before == desired {
        drop(guard);
        protect(source)?;
        return Ok(Saved {
            changed: false,
            undo_patch: None,
        });
    }
    // Load pictures and all existing tags here; the normal scanner deliberately skips pictures.
    if tagged.primary_tag().is_none() {
        tagged.insert_tag(Tag::new(primary));
    }
    let kinds: Vec<_> = tagged.tags().iter().map(|tag| tag.tag_type()).collect();
    for kind in kinds {
        let tag = tagged.tag_mut(kind).context("Missing tag")?;
        macro_rules! text {
            ($field:ident,$key:ident) => {
                if before.$field != desired.$field {
                    tag.remove_key(ItemKey::$key);
                    if let Some(value) = &desired.$field {
                        tag.insert_text(ItemKey::$key, value.clone());
                    }
                }
            };
        }
        text!(title, TrackTitle);
        text!(artist, TrackArtist);
        text!(album, AlbumTitle);
        text!(album_artist, AlbumArtist);
        text!(genre, Genre);
        macro_rules! number {
            ($field:ident,$key:ident) => {
                if before.$field != desired.$field {
                    tag.remove_key(ItemKey::$key);
                    if let Some(value) = desired.$field {
                        tag.insert_text(ItemKey::$key, value.to_string());
                    }
                }
            };
        }
        number!(track_total, TrackTotal);
        number!(disc_number, DiscNumber);
        number!(disc_total, DiscTotal);
        if before.year != desired.year {
            tag.remove_key(ItemKey::Year);
            tag.remove_key(ItemKey::RecordingDate);
            if let Some(year) = desired.year {
                tag.insert_text(ItemKey::RecordingDate, year.to_string());
            }
        }
        if before.track_number != desired.track_number || before.vinyl_side != desired.vinyl_side {
            tag.remove_key(ItemKey::TrackNumber);
            if let Some(number) = desired.track_number {
                tag.insert_text(
                    ItemKey::TrackNumber,
                    format!("{}{number}", desired.vinyl_side.as_deref().unwrap_or("")),
                );
            }
        }
    }
    let mut stage = file_edit::temporary(source)?;
    guard.rewind()?;
    std::io::copy(&mut guard, stage.as_file_mut())?;
    stage.as_file_mut().rewind()?;
    tagged.save_to(stage.as_file_mut(), WriteOptions::default())?;
    stage.as_file_mut().sync_all()?;
    let staged = stage.into_temp_path();
    let actual = metadata::read(&staged, true).0;
    macro_rules! verify {
        ($($field:ident),+) => {$(ensure!(before.$field==desired.$field || actual.$field==desired.$field,"The file format could not store {} as requested; no changes were made",stringify!($field));)+};
    }
    verify!(
        title,
        artist,
        album,
        album_artist,
        genre,
        year,
        track_number,
        track_total,
        disc_number,
        disc_total,
        vinyl_side
    );
    let edited_hash = file_edit::hash_path(&staged)?;
    let patch = if undo {
        Some(reverse_patch::create(source, &staged, patches)?)
    } else {
        None
    };
    drop(guard);
    commit_and_protect(source, staged, expected, &edited_hash)?;
    Ok(Saved {
        changed: true,
        undo_patch: patch,
    })
}

pub fn restore(
    source: &Path,
    patches: &Path,
    key: &str,
    expected: &str,
    managed_hash: Option<&str>,
) -> Result<()> {
    ensure!(
        !fs::metadata(source)?.permissions().readonly() || managed_hash == Some(expected),
        "This file is read-only and has no matching µmedia processing stamp"
    );
    ensure!(
        file_edit::hash_path(source)? == expected,
        "The file changed since this editor opened. Reopen it before restoring."
    );
    let mut stage = file_edit::temporary(source)?;
    let original_hash = reverse_patch::reconstruct(source, patches, key, &mut stage)?;
    commit_and_protect(source, stage.into_temp_path(), expected, &original_hash)
}

fn protect(source: &Path) -> Result<()> {
    let mut permissions = fs::metadata(source)?.permissions();
    permissions.set_readonly(true);
    fs::set_permissions(source, permissions)
        .context("Tags were saved, but setting the file read-only failed")
}

fn commit_and_protect(
    source: &Path,
    staged: tempfile::TempPath,
    expected: &str,
    result: &str,
) -> Result<()> {
    // Only Service can grant access to a matching protected hash. Unlock at replacement,
    // then restore protection even on errors; never clear independently set read-only flags.
    let original_permissions = fs::metadata(source)?.permissions();
    let was_read_only = original_permissions.readonly();
    let mut writable = original_permissions.clone();
    #[cfg(windows)]
    #[allow(clippy::permissions_set_readonly_false)]
    // Windows attribute only; Unix uses owner-write below.
    writable.set_readonly(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        writable.set_mode(writable.mode() | 0o200);
    }
    fs::set_permissions(&staged, writable.clone())?;
    if was_read_only {
        fs::set_permissions(source, writable)?;
    }
    let committed = file_edit::commit(source, staged, expected, result);
    if committed.is_err() {
        if was_read_only {
            fs::set_permissions(source, original_permissions)
                .context("Replacement failed, and restoring the read-only flag also failed")?;
        }
        return committed;
    }
    protect(source)
}
