//! Small, explicit command surface shared by the desktop adapter and tests.
use crate::{models::Snapshot, scanner, steam, store::Store};
use anyhow::{Context, Result, bail};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::BTreeMap, path::Path};

pub struct Service {
    pub store: Store,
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
    dll: String,
}
#[derive(Deserialize)]
struct SteamFile {
    file: String,
}
#[derive(Deserialize)]
struct Setting {
    key: String,
    value: bool,
}

impl Service {
    pub fn open(directory: &Path) -> Result<Self> {
        Ok(Self {
            store: Store::open(directory)?,
        })
    }

    pub fn dispatch(&self, method: &str, params: Value) -> Result<Value> {
        match method {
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
                self.store.save_playback(&input.positions, &input.dll)?;
                Ok(json!({"saved":true}))
            }
            "settings.set" => {
                let input: Setting = serde_json::from_value(params)?;
                if !matches!(
                    input.key.as_str(),
                    "developer_refresh_button" | "music_pad_track_numbers"
                ) {
                    bail!("Unknown library setting");
                }
                self.store
                    .set_setting(&input.key, if input.value { "1" } else { "0" })?;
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
