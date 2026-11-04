//! Small, explicit command surface shared by the desktop adapter and tests.
use crate::{models::Snapshot, scanner, steam, store::Store};
use anyhow::{Context, Result, bail};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::BTreeMap, path::{Path, PathBuf}};

pub struct Service {
    pub store: Store,
    artwork_directory: PathBuf,
}

#[derive(Deserialize)]
struct Folders {
    folders: Vec<String>,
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
struct Setting {
    key: String,
    value: Value,
}

impl Service {
    pub fn open(directory: &Path) -> Result<Self> {
        Ok(Self {
            store: Store::open(directory)?,
            artwork_directory: directory.join("artwork"),
        })
    }

    pub fn dispatch(&self, method: &str, params: Value) -> Result<Value> {
        match method {
            "artwork.embedded" => {
                let input: Favorite = serde_json::from_value(params)?;
                let media = self.store.media()?.into_iter()
                    .find(|item| item.id == input.id && item.kind == "music")
                    .context("Unknown music item")?;
                Ok(serde_json::to_value(crate::artwork::embedded(
                    Path::new(&media.path), &self.artwork_directory,
                )?)?)
            }
            "library.get" => Ok(serde_json::to_value(self.store.snapshot()?)?),
            "library.scan" => self.scan(),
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
                self.store.save_playback(&input.positions, &input.position_saved_at, &input.dll)?;
                Ok(json!({"saved":true}))
            }
            "settings.set" => {
                let input: Setting = serde_json::from_value(params)?;
                let value = match input.key.as_str() {
                    "developer_refresh_button" | "music_pad_track_numbers" => {
                        if input.value.as_bool().context("Setting must be a boolean")? { "1".to_owned() } else { "0".to_owned() }
                    }
                    "music_media_break_ms" => {
                        let delay = input.value.as_u64().filter(|value| *value <= 120_000).context("Side/disc delay must be between 0 and 120000 milliseconds")?;
                        delay.to_string()
                    }
                    _ => bail!("Unknown library setting"),
                };
                self.store.set_setting(&input.key, &value)?;
                Ok(serde_json::to_value(self.store.snapshot()?)?)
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

    fn scan(&self) -> Result<Value> {
        let folders = self.store.state()?.folders;
        let result = scanner::scan(&folders);
        self.store.update_index(&result, &folders)?;
        with_warnings(self.store.snapshot()?, result.warnings)
    }
}

fn with_warnings(snapshot: Snapshot, warnings: Vec<String>) -> Result<Value> {
    let mut value = serde_json::to_value(snapshot)?;
    value
        .as_object_mut()
        .context("Invalid snapshot")?
        .insert("warnings".into(), json!(warnings));
    Ok(value)
}
