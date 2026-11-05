//! Local processing stamps. File hashes, not embedded app-specific tags, identify versions.
use crate::{file_edit, models::Media};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

pub const ENGINE_VERSION: &str = "0.2.0";
pub const ENGINE_REVISION: u32 = 2;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stamp {
    pub engine_version: String,
    pub engine_revision: u32,
    pub sha256: String,
    pub processed_at: u64,
    pub bytes: u64,
    pub modified_ns: String,
}

pub fn modified_ns(metadata: &fs::Metadata) -> Result<String> {
    Ok(metadata
        .modified()?
        .duration_since(UNIX_EPOCH)?
        .as_nanos()
        .to_string())
}

pub fn stamp(source: &Path) -> Result<Stamp> {
    let mut guard = file_edit::locked_read(source)?;
    let sha256 = file_edit::hash(&mut guard)?;
    let metadata = guard.metadata()?;
    Ok(Stamp {
        engine_version: ENGINE_VERSION.into(),
        engine_revision: ENGINE_REVISION,
        sha256,
        processed_at: SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as u64,
        bytes: metadata.len(),
        modified_ns: modified_ns(&metadata)?,
    })
}

/// Snapshots use cheap attributes; opening/saving always verifies the complete hash.
pub fn status(item: &Media, stamp: Option<&Stamp>) -> &'static str {
    let Ok(metadata) = fs::metadata(&item.path) else {
        return "unavailable";
    };
    let Some(stamp) = stamp else {
        return "untracked";
    };
    if metadata.len() != stamp.bytes
        || modified_ns(&metadata).ok().as_ref() != Some(&stamp.modified_ns)
    {
        return "changed";
    }
    if stamp.engine_revision > ENGINE_REVISION {
        return "newer";
    }
    if stamp.engine_revision < ENGINE_REVISION || stamp.engine_version != ENGINE_VERSION {
        return "outdated";
    }
    if !metadata.permissions().readonly() {
        return "unprotected";
    }
    "current"
}
