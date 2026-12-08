//! Shared records at the JavaScript/Rust boundary.
//! Serde keeps the existing camelCase JSON interface intact.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct State {
    pub folders: Vec<String>,
    pub favorites: Vec<String>,
    pub positions: BTreeMap<String, f64>,
    #[serde(default, rename = "positionSavedAt")]
    pub position_saved_at: BTreeMap<String, u64>,
    pub dll: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastFmListen {
    pub played_at: i64,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub track_mbid: String,
    pub artist_mbid: String,
    pub album_mbid: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lastfm_album_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lastfm_track_url: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LastFmHistory {
    pub count: i64,
    pub imported_through: Option<i64>,
    pub recent: Vec<LastFmListen>,
    pub checkpoint: Option<LastFmCheckpoint>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastFmLovedTrack {
    pub title: String,
    pub artist: String,
    pub loved_at: Option<i64>,
    pub track_mbid: String,
    pub artist_mbid: String,
    pub url: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct LastFmCheckpoint {
    pub from: i64,
    pub page: i64,
    pub length: i64,
    pub first: LastFmListen,
    pub last: LastFmListen,
    pub total: Option<i64>,
}

/// Common tag names shared by ID3, Vorbis comments and MP4 metadata.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct MediaTags {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album_artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub genre: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub year: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub track_number: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub track_total: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disc_number: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disc_total: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vinyl_side: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Media {
    pub id: String,
    pub path: String,
    pub title: String,
    pub folder: String,
    pub kind: String,
    pub format: String,
    pub bytes: f64,
    pub modified: f64,
    #[serde(default)]
    pub tags: MediaTags,
    #[serde(default)]
    pub duration: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    #[serde(default)]
    pub playtime_minutes: u32,
    pub id: String,
    pub appid: String,
    pub title: String,
    pub path: String,
    pub library: String,
    pub manifest: String,
    pub kind: String,
    pub folder: String,
    pub format: String,
    pub bytes: f64,
    pub modified: f64,
    pub buildid: String,
    pub state_flags: i64,
    pub installed: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct ScanResult {
    pub items: Vec<Media>,
    pub warnings: Vec<String>,
    pub unreadable: Vec<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct SteamResult {
    pub games: Vec<Game>,
    pub libraries: Vec<String>,
    pub warnings: Vec<String>,
    pub unreadable: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub protocol_version: u32,
    pub state: State,
    pub items: Vec<serde_json::Value>,
    pub settings: BTreeMap<String, String>,
    pub has_index: bool,
}
