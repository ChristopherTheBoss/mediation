//! Small, explicit command surface shared by the desktop adapter and tests.
use crate::{
    models::{LastFmCheckpoint, LastFmListen, LastFmLovedTrack, Snapshot},
    scanner, steam,
    store::Store,
};
use anyhow::{Context, Result, bail};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

pub struct Service {
    pub store: Store,
    artwork_directory: PathBuf,
    palette_directory: PathBuf,
    waveform_directory: PathBuf,
    patch_directory: PathBuf,
}

#[derive(Deserialize)]
struct Folders {
    folders: Vec<String>,
}
#[derive(Deserialize)]
struct ImportFile {
    source: PathBuf,
    destination: PathBuf,
}
#[derive(Deserialize)]
struct Folder {
    folder: String,
}
#[derive(Deserialize)]
struct Favorite {
    id: String,
}
#[derive(Deserialize)]
struct Lyrics {
    id: String,
    text: String,
}
#[derive(Deserialize)]
struct Playback {
    positions: BTreeMap<String, f64>,
    #[serde(default, rename = "positionSavedAt")]
    position_saved_at: BTreeMap<String, u64>,
    dll: String,
}
#[derive(Deserialize)]
struct SteamFile {
    file: String,
}
#[derive(Deserialize)]
struct LastFmAccount {
    account: String,
}
#[derive(Deserialize)]
struct LastFmPage {
    account: String,
    listens: Vec<LastFmListen>,
    checkpoint: Option<LastFmCheckpoint>,
}
#[derive(Deserialize)]
struct LastFmImport {
    account: String,
    through: i64,
}
#[derive(Deserialize)]
struct LastFmLovedTracks {
    account: String,
    tracks: Vec<LastFmLovedTrack>,
}
#[derive(Deserialize)]
struct Setting {
    key: String,
    value: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct EditTags {
    id: String,
    expected_sha256: String,
    tags: crate::models::MediaTags,
    save_undo_patch: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RestoreTags {
    id: String,
    expected_sha256: String,
    patch_id: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Reconcile {
    paths: Vec<String>,
    full: bool,
    force: bool,
}

impl Service {
    pub fn open(directory: &Path) -> Result<Self> {
        Ok(Self {
            store: Store::open(directory)?,
            artwork_directory: directory.join("artwork"),
            palette_directory: directory.join("palettes"),
            waveform_directory: directory.join("waveforms"),
            patch_directory: directory.join("tag-patches"),
        })
    }

    pub fn dispatch(&self, method: &str, params: Value) -> Result<Value> {
        match method {
            "lyrics.get" => {
                let input: Favorite = serde_json::from_value(params)?;
                Ok(json!(self.store.lyrics(&input.id)?))
            }
            "lyrics.save" => {
                let input: Lyrics = serde_json::from_value(params)?;
                if input.text.encode_utf16().count() > 65_536 {
                    bail!("Lyrics are limited to 65,536 characters");
                }
                self.store.save_lyrics(&input.id, &input.text)?;
                Ok(Value::Null)
            }
            "palette.generate" => crate::cover_palette::request(
                &self.artwork_directory,
                &self.palette_directory,
                params,
            ),
            "metadata.read" => {
                let input: Favorite = serde_json::from_value(params)?;
                let item = self.editable_media(&input.id, false)?;
                let stamp = self.store.tag_stamp(&input.id)?;
                let mut result = serde_json::to_value(crate::tag_editor::details(
                    Path::new(&item.path),
                    item.kind == "music",
                    &self.patch_directory,
                    self.store.setting("music_save_undo_patch")?.as_deref() == Some("1"),
                    stamp.as_ref().map(|stamp| stamp.sha256.as_str()),
                )?)?;
                result["tagging"] =
                    json!({"stamp":stamp,"engineVersion":crate::tag_tracking::ENGINE_VERSION});
                Ok(result)
            }
            "metadata.save" => {
                let input: EditTags = serde_json::from_value(params)?;
                let item = self.editable_media(&input.id, false)?;
                let stamp = self.store.tag_stamp(&input.id)?;
                let saved = crate::tag_editor::save(
                    Path::new(&item.path),
                    item.kind == "music",
                    &self.patch_directory,
                    &input.expected_sha256,
                    input.tags,
                    input.save_undo_patch,
                    stamp.as_ref().map(|stamp| stamp.sha256.as_str()),
                )?;
                self.store.save_tag_stamp(
                    &input.id,
                    &crate::tag_tracking::stamp(Path::new(&item.path))?,
                )?;
                let mut result =
                    self.dispatch("library.reconcile", json!({"paths":[item.path]}))?;
                result["edit"] = serde_json::to_value(saved)?;
                Ok(result)
            }
            "metadata.restore" => {
                let input: RestoreTags = serde_json::from_value(params)?;
                let item = self.editable_media(&input.id, false)?;
                let stamp = self.store.tag_stamp(&input.id)?;
                crate::tag_editor::restore(
                    Path::new(&item.path),
                    &self.patch_directory,
                    &input.patch_id,
                    &input.expected_sha256,
                    stamp.as_ref().map(|stamp| stamp.sha256.as_str()),
                )?;
                self.store.save_tag_stamp(
                    &input.id,
                    &crate::tag_tracking::stamp(Path::new(&item.path))?,
                )?;
                self.dispatch("library.reconcile", json!({"paths":[item.path]}))
            }
            "waveform.generate" => {
                let input: Favorite = serde_json::from_value(params)?;
                let media = self
                    .store
                    .media()?
                    .into_iter()
                    .find(|item| item.id == input.id && item.kind == "music")
                    .context("Unknown music item")?;
                Ok(serde_json::to_value(crate::waveform::generate(
                    Path::new(&media.path),
                    &self.waveform_directory,
                )?)?)
            }
            "artwork.embedded" => {
                let input: Favorite = serde_json::from_value(params)?;
                let media = self
                    .store
                    .media()?
                    .into_iter()
                    .find(|item| item.id == input.id && item.kind == "music")
                    .context("Unknown music item")?;
                Ok(serde_json::to_value(crate::artwork::embedded(
                    Path::new(&media.path),
                    &self.artwork_directory,
                )?)?)
            }
            "artwork.inspect" => {
                let input: Favorite = serde_json::from_value(params)?;
                let item = self.editable_media(&input.id, true)?;
                Ok(serde_json::to_value(crate::artwork::inspect(
                    Path::new(&item.path),
                    &self.artwork_directory,
                )?)?)
            }
            "library.get" => Ok(serde_json::to_value(self.store.snapshot()?)?),
            "library.preview" => {
                let files: Vec<ImportFile> = serde_json::from_value(params)?;
                let mut items = Vec::new();
                for file in files {
                    let metadata = file.source.metadata()?;
                    if let Some(item) = scanner::preview_item(&file.source, &file.destination, &metadata) {
                        items.push(item);
                    }
                }
                Ok(serde_json::to_value(items)?)
            }
            "library.scan" => self.scan(),
            "library.reconcile" => {
                let input: Reconcile = serde_json::from_value(params)?;
                if input.paths.len() > 2048 {
                    bail!("Too many changed paths");
                }
                let folders = self.store.state()?.folders;
                let previous = self.store.media()?;
                let (result, artwork_changed) = if input.full {
                    let result = if input.force {
                        scanner::scan(&folders)
                    } else {
                        scanner::scan_cached(&folders, &previous)
                    };
                    self.store.update_index(&result, &folders)?;
                    (result, input.force)
                } else {
                    let changed = scanner::scan_changed(&folders, &input.paths, &previous);
                    self.store
                        .update_changed(&changed.result, &folders, &changed.scopes)?;
                    (changed.result, changed.artwork_changed)
                };
                let retry_paths: Vec<_> = result
                    .unreadable
                    .iter()
                    .filter(|path| {
                        !folders.iter().any(|root| {
                            crate::paths::contains(root, path) && !Path::new(root).is_dir()
                        })
                    })
                    .cloned()
                    .collect();
                let mut value = with_warnings(self.store.snapshot()?, result.warnings)?;
                let media_changed = previous != self.store.media()?;
                value["artworkChanged"] = json!(artwork_changed || media_changed);
                value["retryPaths"] = json!(retry_paths);
                value["changed"] = json!(artwork_changed || media_changed);
                Ok(value)
            }
            "folders.add" => {
                let input: Folders =
                    serde_json::from_value(params).context("Invalid folder selection")?;
                if input.folders.len() > 1000 {
                    bail!("Too many media folders");
                }
                self.store.add_folders(&input.folders)?;
                self.scan()
            }
            "folders.remove" => {
                let input: Folder = serde_json::from_value(params)?;
                self.store.remove_folder(&input.folder)?;
                self.scan()
            }
            "favorites.toggle" => {
                let input: Favorite = serde_json::from_value(params)?;
                self.store.favorite(&input.id)?;
                Ok(serde_json::to_value(self.store.snapshot()?)?)
            }
            "playback.save" => {
                let input: Playback =
                    serde_json::from_value(params).context("Invalid playback state")?;
                self.store
                    .save_playback(&input.positions, &input.position_saved_at, &input.dll)?;
                Ok(json!({"saved":true}))
            }
            "settings.set" => {
                let input: Setting = serde_json::from_value(params)?;
                let value = match input.key.as_str() {
                    "developer_refresh_button"
                    | "developer_desktop_blur"
                    | "music_pad_track_numbers"
                    | "music_show_scrobbles"
                    | "music_save_undo_patch" => {
                        if input.value.as_bool().context("Setting must be a boolean")? {
                            "1".to_owned()
                        } else {
                            "0".to_owned()
                        }
                    }
                    "music_media_break_ms" => {
                        let delay = input
                            .value
                            .as_u64()
                            .filter(|value| *value <= 60_000)
                            .context("Side/disc delay must be between 0 and 60000 milliseconds")?;
                        delay.to_string()
                    }
                    _ => bail!("Unknown library setting"),
                };
                self.store.set_setting(&input.key, &value)?;
                Ok(serde_json::to_value(self.store.snapshot()?)?)
            }
            "lastfm.history" => {
                let input: LastFmAccount = serde_json::from_value(params)?;
                Ok(serde_json::to_value(
                    self.store.lastfm_history(&input.account)?,
                )?)
            }
            "lastfm.loved" => {
                let input: LastFmAccount = serde_json::from_value(params)?;
                Ok(serde_json::to_value(self.store.lastfm_loved_tracks(&input.account)?)?)
            }
            "lastfm.saveLoved" => {
                let input: LastFmLovedTracks = serde_json::from_value(params)?;
                self.store.save_lastfm_loved_tracks(&input.account, &input.tracks)?;
                Ok(Value::Null)
            }
            "lastfm.append" => {
                let input: LastFmPage = serde_json::from_value(params)?;
                self.store.save_lastfm_listens(
                    &input.account,
                    &input.listens,
                    input.checkpoint.as_ref(),
                )?;
                Ok(Value::Null)
            }
            "lastfm.finish" => {
                let input: LastFmImport = serde_json::from_value(params)?;
                self.store
                    .finish_lastfm_import(&input.account, input.through)?;
                Ok(serde_json::to_value(
                    self.store.lastfm_history(&input.account)?,
                )?)
            }
            "steam.discover" => Ok(serde_json::to_value(steam::discover())?),
            "steam.import" => {
                let input: SteamFile = serde_json::from_value(params)?;
                let result = steam::scan(Path::new(&input.file))
                    .context("Could not import Steam library")?;
                self.store.update_games(&result, &input.file)?;
                with_warnings(self.store.snapshot()?, result.warnings)
            }
            "shutdown" => Ok(json!({"closed":true})),
            _ => bail!("Unknown backend method: {method}"),
        }
    }

    fn editable_media(&self, id: &str, music_only: bool) -> Result<crate::models::Media> {
        let item = self
            .store
            .media()?
            .into_iter()
            .find(|item| item.id == id && (item.kind == "music" || (!music_only && item.kind == "video")))
            .context(if music_only { "Unknown music item" } else { "Unknown media item" })?;
        let roots = self.store.state()?.folders;
        let root = roots
            .iter()
            .filter(|root| crate::paths::contains(root, &item.path))
            .max_by_key(|root| root.len())
            .context("File is outside the library folders")?;
        let mut path = Path::new(&item.path);
        while crate::paths::key(path) != crate::paths::key(Path::new(root)) {
            ensure_not_symlink(path)?;
            path = path.parent().context("Invalid media path")?;
        }
        Ok(item)
    }

    fn scan(&self) -> Result<Value> {
        let folders = self.store.state()?.folders;
        let result = scanner::scan(&folders);
        self.store.update_index(&result, &folders)?;
        with_warnings(self.store.snapshot()?, result.warnings)
    }
}

fn ensure_not_symlink(path: &Path) -> Result<()> {
    if std::fs::symlink_metadata(path)?.file_type().is_symlink() {
        bail!("Tag editing through symbolic links is not supported");
    }
    Ok(())
}

fn with_warnings(snapshot: Snapshot, warnings: Vec<String>) -> Result<Value> {
    let mut value = serde_json::to_value(snapshot)?;
    value
        .as_object_mut()
        .context("Invalid snapshot")?
        .insert("warnings".into(), json!(warnings));
    Ok(value)
}
