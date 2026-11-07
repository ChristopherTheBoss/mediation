//! Each process owns one connection; SQLite coordinates concurrent writers.
//! Transactions roll back automatically if any statement returns an error.
use crate::{
    models::{Game, Media, MediaTags, ScanResult, Snapshot, State, SteamResult},
    paths,
};
use anyhow::{Context, Result, bail};
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::Path,
    time::Duration,
};

pub struct Store {
    connection: Connection,
}

impl Store {
    pub fn open(directory: &Path) -> Result<Self> {
        fs::create_dir_all(directory)?;
        let connection = Connection::open(directory.join("library.sqlite"))?;
        connection.busy_timeout(Duration::from_secs(5))?;
        connection.execute_batch("PRAGMA foreign_keys=ON;")?;
        let version: i64 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version > 4 {
            bail!("This library was created by a newer version of µmedia");
        }
        connection.execute_batch("PRAGMA journal_mode=WAL;")?;
        let store = Self { connection };
        store.transaction(|connection| {
            connection.execute_batch(include_str!("schema.sql"))?;
            if version < 3 {
                // CREATE TABLE leaves existing tables intact; add only the missing columns.
                let columns: HashSet<String> = connection
                    .prepare("PRAGMA table_info(media)")?
                    .query_map([], |row| row.get(1))?
                    .collect::<rusqlite::Result<_>>()?;
                if !columns.contains("tags") {
                    connection.execute_batch(
                        "ALTER TABLE media ADD COLUMN tags TEXT NOT NULL DEFAULT '{}';",
                    )?;
                }
                if !columns.contains("duration") {
                    connection.execute_batch("ALTER TABLE media ADD COLUMN duration REAL;")?;
                }
                if store.setting("index_initialized")?.as_deref() == Some("1") {
                    set_setting(connection, "index_initialized", "0")?;
                }
            }
            connection.execute_batch("PRAGMA user_version=4;")?;
            Ok(())
        })?;
        if store.setting("legacy_imported")?.is_none() {
            let legacy = directory.join("library.json");
            let state = if legacy.exists() {
                read_legacy(&legacy)
                    .context("Could not import saved library. The saved file has been preserved")?
            } else {
                State::default()
            };
            store.transaction(|connection| {
                write_state(connection, &state)?;
                set_setting(connection, "legacy_imported", "1")
            })?;
        }
        Ok(store)
    }

    fn transaction<T>(&self, operation: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let transaction =
            Transaction::new_unchecked(&self.connection, TransactionBehavior::Immediate)?;
        let value = operation(&transaction)?;
        transaction.commit()?;
        Ok(value)
    }

    pub fn setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .connection
            .query_row("SELECT value FROM settings WHERE key=?1", [key], |row| {
                row.get(0)
            })
            .optional()?)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        set_setting(&self.connection, key, value)
    }

    pub fn state(&self) -> Result<State> {
        let folders = strings(
            &self.connection,
            "SELECT path FROM folders ORDER BY ordinal",
        )?;
        let favorites = strings(
            &self.connection,
            "SELECT media_id FROM favorites ORDER BY rowid",
        )?;
        let mut query = self
            .connection
            .prepare("SELECT media_id,seconds FROM positions")?;
        let positions = query
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
            })?
            .collect::<rusqlite::Result<BTreeMap<_, _>>>()?;
        Ok(State {
            folders,
            favorites,
            positions,
            position_saved_at: serde_json::from_str(
                &self
                    .setting("position_saved_at")?
                    .unwrap_or_else(|| "{}".into()),
            )?,
            dll: self.setting("dll")?.unwrap_or_default(),
        })
    }

    pub fn snapshot(&self) -> Result<Snapshot> {
        let state = self.state()?;
        let stamps = self.tag_stamps()?;
        // Filtering by current roots also handles an interrupted folder-removal scan.
        let mut items = Vec::new();
        for item in self.media()? {
            if state
                .folders
                .iter()
                .any(|folder| paths::contains(folder, &item.path))
            {
                let mut value = serde_json::to_value(&item)?;
                if item.kind == "music" {
                    let stamp = stamps.get(&item.id);
                    value["tagging"] = serde_json::json!({
                        "status": crate::tag_tracking::status(&item, stamp),
                        "stamp": stamp,
                        "engineVersion": crate::tag_tracking::ENGINE_VERSION,
                    });
                }
                items.push(value);
            }
        }
        for game in self.games()? {
            items.push(serde_json::to_value(game)?);
        }
        let mut query = self.connection.prepare("SELECT key,value FROM settings")?;
        let settings = query
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<rusqlite::Result<BTreeMap<_, _>>>()?;
        Ok(Snapshot {
            protocol_version: 1,
            state,
            items,
            settings,
            has_index: self.setting("index_initialized")?.as_deref() == Some("1"),
        })
    }

    pub fn media(&self) -> Result<Vec<Media>> {
        let mut query = self.connection.prepare(
            "SELECT id,path,title,folder,kind,format,bytes,modified,tags,duration FROM media WHERE present=1",
        )?;
        Ok(query
            .query_map([], |row| {
                Ok(Media {
                    id: row.get(0)?,
                    path: row.get(1)?,
                    title: row.get(2)?,
                    folder: row.get(3)?,
                    kind: row.get(4)?,
                    format: row.get(5)?,
                    bytes: row.get(6)?,
                    modified: row.get(7)?,
                    tags: serde_json::from_str::<MediaTags>(&row.get::<_, String>(8)?).map_err(
                        |error| {
                            rusqlite::Error::FromSqlConversionFailure(
                                8,
                                rusqlite::types::Type::Text,
                                Box::new(error),
                            )
                        },
                    )?,
                    duration: row.get(9)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn tag_stamps(&self) -> Result<BTreeMap<String, crate::tag_tracking::Stamp>> {
        let mut query = self
            .connection
            .prepare("SELECT media_id,stamp FROM tag_processing")?;
        let rows = query.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        let mut result = BTreeMap::new();
        for row in rows {
            let (id, json) = row?;
            result.insert(id, serde_json::from_str(&json)?);
        }
        Ok(result)
    }

    pub fn tag_stamp(&self, id: &str) -> Result<Option<crate::tag_tracking::Stamp>> {
        let value: Option<String> = self
            .connection
            .query_row(
                "SELECT stamp FROM tag_processing WHERE media_id=?1",
                [id],
                |row| row.get(0),
            )
            .optional()?;
        value
            .map(|value| serde_json::from_str(&value).map_err(Into::into))
            .transpose()
    }

    pub fn save_tag_stamp(&self, id: &str, stamp: &crate::tag_tracking::Stamp) -> Result<()> {
        self.connection.execute("INSERT INTO tag_processing(media_id,stamp) VALUES (?1,?2) ON CONFLICT(media_id) DO UPDATE SET stamp=excluded.stamp", params![id, serde_json::to_string(stamp)?])?;
        Ok(())
    }

    pub fn games(&self) -> Result<Vec<Game>> {
        let mut query = self.connection.prepare("SELECT id,appid,title,path,library,manifest,bytes,modified,buildid,state_flags,installed FROM games WHERE active=1")?;
        Ok(query
            .query_map([], |row| {
                Ok(Game {
                    id: row.get(0)?,
                    appid: row.get(1)?,
                    title: row.get(2)?,
                    path: row.get(3)?,
                    library: row.get(4)?,
                    manifest: row.get(5)?,
                    bytes: row.get(6)?,
                    modified: row.get(7)?,
                    buildid: row.get(8)?,
                    state_flags: row.get(9)?,
                    installed: row.get(10)?,
                    kind: "game".into(),
                    folder: "Steam".into(),
                    format: "STEAM".into(),
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn add_folders(&self, folders: &[String]) -> Result<()> {
        self.transaction(|connection| {
            let first_ordinal: i64 = connection.query_row(
                "SELECT COALESCE(MAX(ordinal)+1,0) FROM folders",
                [],
                |row| row.get(0),
            )?;
            for (offset, folder) in folders.iter().enumerate() {
                let ordinal = first_ordinal + offset as i64;
                if folder.trim().is_empty() {
                    bail!("Empty media folder");
                }
                let folder = paths::display(&paths::absolute(Path::new(folder)));
                connection.execute(
                    "INSERT OR IGNORE INTO folders VALUES (?1,?2)",
                    params![folder, ordinal],
                )?;
            }
            Ok(())
        })
    }

    pub fn remove_folder(&self, folder: &str) -> Result<()> {
        if self
            .connection
            .execute("DELETE FROM folders WHERE path=?1", [folder])?
            == 0
        {
            bail!("Unknown folder");
        }
        Ok(())
    }

    pub fn favorite(&self, id: &str) -> Result<()> {
        let snapshot = self.snapshot()?;
        if !snapshot.items.iter().any(|item| item["id"] == id) {
            bail!("Unknown media");
        }
        self.transaction(|connection| {
            connection.execute("INSERT OR IGNORE INTO media(id) VALUES (?1)", [id])?;
            let removed = connection.execute("DELETE FROM favorites WHERE media_id=?1", [id])?;
            if removed == 0 {
                connection.execute("INSERT INTO favorites VALUES (?1)", [id])?;
            }
            Ok(())
        })
    }

    pub fn save_playback(
        &self,
        positions: &BTreeMap<String, f64>,
        saved_at: &BTreeMap<String, u64>,
        dll: &str,
    ) -> Result<()> {
        self.transaction(|connection| {
            connection.execute("DELETE FROM positions", [])?;
            for (id, seconds) in positions {
                if !seconds.is_finite() || *seconds < 0.0 {
                    bail!("Invalid resume position");
                }
                connection.execute("INSERT OR IGNORE INTO media(id) VALUES (?1)", [id])?;
                connection.execute("INSERT INTO positions VALUES (?1,?2)", params![id, seconds])?;
            }
            let timestamps: BTreeMap<_, _> = saved_at
                .iter()
                .filter(|(id, _)| positions.get(*id).is_some_and(|seconds| *seconds > 0.0))
                .collect();
            set_setting(
                connection,
                "position_saved_at",
                &serde_json::to_string(&timestamps)?,
            )?;
            set_setting(connection, "dll", dll)
        })
    }

    pub fn update_index(&self, result: &ScanResult, folders: &[String]) -> Result<()> {
        self.update_media(result, folders, None)
    }

    pub fn update_changed(
        &self,
        result: &ScanResult,
        folders: &[String],
        scopes: &[String],
    ) -> Result<()> {
        self.update_media(result, folders, Some(scopes))
    }

    fn update_media(
        &self,
        result: &ScanResult,
        folders: &[String],
        scopes: Option<&[String]>,
    ) -> Result<()> {
        self.transaction(|connection| {
            for item in self.media()? {
                if scopes.is_some_and(|scopes| !scopes.iter().any(|root| paths::contains(root, &item.path))) { continue; }
                let keep = folders.iter().any(|root| paths::contains(root, &item.path))
                    && result.unreadable.iter().any(|root| paths::contains(root, &item.path));
                connection.execute("UPDATE media SET present=?1 WHERE id=?2", params![keep, item.id])?;
            }
            let mut upsert = connection.prepare(
                "INSERT INTO media(id,path,title,folder,kind,format,bytes,modified,tags,duration,present) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,1)
                 ON CONFLICT(id) DO UPDATE SET path=excluded.path,title=excluded.title,folder=excluded.folder,kind=excluded.kind,format=excluded.format,bytes=excluded.bytes,modified=excluded.modified,tags=excluded.tags,duration=excluded.duration,present=1")?;
            for item in &result.items {
                upsert.execute(params![item.id,item.path,item.title,item.folder,item.kind,item.format,item.bytes,item.modified,serde_json::to_string(&item.tags)?,item.duration])?;
            }
            set_setting(connection, "index_initialized", "1")
        })
    }

    pub fn update_games(&self, result: &SteamResult, source: &str) -> Result<()> {
        self.transaction(|connection| {
            let libraries: HashSet<_> = result.libraries.iter().map(|root| paths::key(Path::new(root))).collect();
            for game in self.games()? {
                let keep = libraries.contains(&paths::key(Path::new(&game.library)))
                    && result.unreadable.iter().any(|root| paths::contains(root, &game.manifest));
                connection.execute("UPDATE games SET active=?1,installed=CASE WHEN ?1 THEN 0 ELSE installed END WHERE id=?2", params![keep,game.id])?;
            }
            let mut upsert = connection.prepare(
                "INSERT INTO games(id,appid,title,path,library,manifest,bytes,modified,buildid,state_flags,installed,active) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,1)
                 ON CONFLICT(id) DO UPDATE SET title=excluded.title,path=excluded.path,library=excluded.library,manifest=excluded.manifest,bytes=excluded.bytes,modified=excluded.modified,buildid=excluded.buildid,state_flags=excluded.state_flags,installed=excluded.installed,active=1")?;
            for game in &result.games {
                upsert.execute(params![game.id,game.appid,game.title,game.path,game.library,game.manifest,game.bytes,game.modified,game.buildid,game.state_flags,game.installed])?;
            }
            set_setting(connection, "steam_source", source)
        })
    }
}

fn strings(connection: &Connection, sql: &str) -> Result<Vec<String>> {
    let mut query = connection.prepare(sql)?;
    Ok(query
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?)
}

fn set_setting(connection: &Connection, key: &str, value: &str) -> Result<()> {
    connection.execute(
        "INSERT INTO settings VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![key, value],
    )?;
    Ok(())
}

fn write_state(connection: &Connection, state: &State) -> Result<()> {
    for (index, folder) in state.folders.iter().enumerate() {
        connection.execute(
            "INSERT OR IGNORE INTO folders VALUES (?1,?2)",
            params![folder, index as i64],
        )?;
    }
    for id in &state.favorites {
        connection.execute("INSERT OR IGNORE INTO media(id) VALUES (?1)", [id])?;
        connection.execute("INSERT OR IGNORE INTO favorites VALUES (?1)", [id])?;
    }
    for (id, seconds) in &state.positions {
        connection.execute("INSERT OR IGNORE INTO media(id) VALUES (?1)", [id])?;
        connection.execute("INSERT INTO positions VALUES (?1,?2)", params![id, seconds])?;
    }
    set_setting(connection, "dll", &state.dll)
}

fn read_legacy(file: &Path) -> Result<State> {
    let value: Value = serde_json::from_str(&fs::read_to_string(file)?)?;
    if !value.is_object() {
        bail!("Invalid saved library object");
    }
    let strings = |key: &str| {
        value[key]
            .as_array()
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(String::from)
                    .collect()
            })
            .unwrap_or_default()
    };
    let positions = value["positions"]
        .as_object()
        .map(|items| {
            items
                .iter()
                .filter_map(|(id, seconds)| {
                    seconds
                        .as_f64()
                        .filter(|seconds| seconds.is_finite() && *seconds >= 0.0)
                        .map(|seconds| (id.clone(), seconds))
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(State {
        folders: strings("folders"),
        favorites: strings("favorites"),
        positions,
        position_saved_at: BTreeMap::new(),
        dll: value["dll"].as_str().unwrap_or("").into(),
    })
}
