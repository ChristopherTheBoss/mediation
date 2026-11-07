//! Binary reverse deltas. Logical tag values are never used to reconstruct bytes.
use crate::file_edit;
use anyhow::{Context, Result, ensure};
use fast_rsync::{Signature, SignatureOptions};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Seek, Write},
    ops::Deref,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;

const MAGIC: &[u8; 8] = b"MUREV001";
const MAX_HEADER: usize = 65536;
pub const MAX_FILE: u64 = 32 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Header {
    version: u32,
    algorithm: String,
    original_sha256: String,
    edited_sha256: String,
    payload_sha256: String,
    original_bytes: u64,
    edited_bytes: u64,
    payload_bytes: u64,
    original_name: String,
    created_at: u64,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchInfo {
    pub id: String,
    pub original_name: String,
    pub original_bytes: u64,
    pub patch_bytes: u64,
    pub created_at: u64,
    pub original_sha256: String,
}
fn hex(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn id(header: &Header) -> String {
    format!("{}-{}", header.edited_sha256, header.original_sha256)
}
pub fn patch_path(directory: &Path, key: &str) -> Result<std::path::PathBuf> {
    ensure!(
        key.len() == 129 && key.as_bytes()[64] == b'-' && hex(&key[..64]) && hex(&key[65..]),
        "Invalid undo patch ID"
    );
    Ok(directory.join(format!("{key}.mupatch")))
}

enum Data {
    Empty,
    #[cfg(windows)]
    Mapped(memmap2::Mmap),
    #[cfg(not(windows))]
    Owned(Vec<u8>),
}
impl Deref for Data {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        match self {
            Self::Empty => &[],
            #[cfg(windows)]
            Self::Mapped(data) => data,
            #[cfg(not(windows))]
            Self::Owned(data) => data,
        }
    }
}
struct LockedBytes {
    data: Data,
    _file: File,
}
impl LockedBytes {
    fn open(path: &Path) -> Result<Self> {
        let file = file_edit::locked_read(path)?;
        ensure!(
            file.metadata()?.len() <= MAX_FILE,
            "Files larger than 32 GiB are not supported by the undo-patch engine"
        );
        let data = if file.metadata()?.len() == 0 {
            Data::Empty
        } else {
            #[cfg(windows)]
            {
                // locked_read denies writes and deletion for the entire map lifetime.
                Data::Mapped(unsafe { memmap2::MmapOptions::new().map(&file)? })
            }
            #[cfg(not(windows))]
            {
                ensure!(
                    file.metadata()?.len() <= 512 * 1024 * 1024,
                    "Files larger than 512 MiB require the Windows mapped-file backend"
                );
                let mut bytes = Vec::new();
                (&file).read_to_end(&mut bytes)?;
                Data::Owned(bytes)
            }
        };
        Ok(Self { data, _file: file })
    }
}
fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn read_header(file: &mut File) -> Result<(Header, usize)> {
    file.rewind()?;
    let mut prefix = [0u8; 12];
    file.read_exact(&mut prefix)
        .context("Truncated undo patch")?;
    ensure!(&prefix[..8] == MAGIC, "Unrecognized undo patch");
    let length = u32::from_le_bytes(prefix[8..12].try_into()?) as usize;
    ensure!(
        length > 0 && length <= MAX_HEADER,
        "Invalid undo patch header size"
    );
    let mut bytes = vec![0u8; length];
    file.read_exact(&mut bytes)?;
    let h: Header = serde_json::from_slice(&bytes)?;
    ensure!(
        h.version == 1 && h.algorithm == "librsync-md4-v1",
        "Unsupported undo patch version"
    );
    ensure!(
        hex(&h.original_sha256) && hex(&h.edited_sha256) && hex(&h.payload_sha256),
        "Invalid undo patch checksums"
    );
    ensure!(
        h.original_bytes <= MAX_FILE && h.edited_bytes <= MAX_FILE,
        "Undo patch exceeds the file-size limit"
    );
    ensure!(
        h.payload_bytes.checked_add(12 + length as u64) == Some(file.metadata()?.len()),
        "Truncated or oversized undo patch payload"
    );
    Ok((h, 12 + length))
}
fn info(h: &Header, bytes: u64) -> PatchInfo {
    PatchInfo {
        id: id(h),
        original_name: h.original_name.clone(),
        original_bytes: h.original_bytes,
        patch_bytes: bytes,
        created_at: h.created_at,
        original_sha256: h.original_sha256.clone(),
    }
}

pub fn available(directory: &Path, edited_hash: &str) -> Result<Vec<PatchInfo>> {
    let mut result = Vec::new();
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(result),
        Err(error) => return Err(error.into()),
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.starts_with(&format!("{edited_hash}-")) || !name.ends_with(".mupatch") {
            continue;
        }
        let Ok(mut file) = file_edit::locked_read(&entry.path()) else {
            continue;
        };
        if let Ok((h, _)) = read_header(&mut file)
            && h.edited_sha256 == edited_hash
            && name == format!("{}.mupatch", id(&h))
        {
            result.push(info(&h, file.metadata()?.len()));
        }
    }
    result.sort_by_key(|patch| std::cmp::Reverse(patch.created_at));
    Ok(result)
}

pub fn create(original: &Path, edited: &Path, directory: &Path) -> Result<PatchInfo> {
    fs::create_dir_all(directory)?;
    let before = LockedBytes::open(original)?;
    let after = LockedBytes::open(edited)?;
    let signature = Signature::calculate(
        &after.data,
        SignatureOptions {
            block_size: 16384,
            crypto_hash_size: 16,
        },
    );
    let mut delta = tempfile::Builder::new()
        .prefix("delta-")
        .tempfile_in(directory)?;
    fast_rsync::diff(&signature.index(), &before.data, delta.as_file_mut())?;
    delta.as_file_mut().sync_all()?;
    let delta_path = delta.into_temp_path();
    let payload = LockedBytes::open(&delta_path)?;
    let mut reconstructed = file_edit::temporary(original)?;
    fast_rsync::apply_limited(
        &after.data,
        &payload.data,
        reconstructed.as_file_mut(),
        before.data.len(),
    )?;
    reconstructed.as_file_mut().rewind()?;
    let mut offset = 0;
    let mut buffer = [0u8; 65536];
    loop {
        let count = reconstructed.as_file_mut().read(&mut buffer)?;
        if count == 0 {
            break;
        }
        ensure!(
            before.data.get(offset..offset + count) == Some(&buffer[..count]),
            "Undo patch failed byte-for-byte verification"
        );
        offset += count;
    }
    ensure!(
        offset == before.data.len(),
        "Undo patch reconstructed an incorrect length"
    );
    let h = Header {
        version: 1,
        algorithm: "librsync-md4-v1".into(),
        original_sha256: sha(&before.data),
        edited_sha256: sha(&after.data),
        payload_sha256: sha(&payload.data),
        original_bytes: before.data.len() as u64,
        edited_bytes: after.data.len() as u64,
        payload_bytes: payload.data.len() as u64,
        original_name: original
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        created_at: SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as u64,
    };
    let header = serde_json::to_vec(&h)?;
    ensure!(header.len() <= MAX_HEADER, "Undo patch header is too large");
    let mut patch = tempfile::Builder::new()
        .prefix("patch-")
        .tempfile_in(directory)?;
    patch.write_all(MAGIC)?;
    patch.write_all(&(header.len() as u32).to_le_bytes())?;
    patch.write_all(&header)?;
    patch.write_all(&payload.data)?;
    patch.as_file_mut().sync_all()?;
    let bytes = patch.as_file().metadata()?.len();
    patch
        .persist(patch_path(directory, &id(&h))?)
        .map_err(|error| error.error)?;
    Ok(info(&h, bytes))
}

pub fn reconstruct(
    source: &Path,
    directory: &Path,
    key: &str,
    output: &mut NamedTempFile,
) -> Result<String> {
    let path = patch_path(directory, key)?;
    let mut file = file_edit::locked_read(&path)?;
    let (h, offset) = read_header(&mut file)?;
    ensure!(
        id(&h) == key,
        "Undo patch identity does not match its filename"
    );
    let base = LockedBytes::open(source)?;
    ensure!(
        base.data.len() as u64 == h.edited_bytes && sha(&base.data) == h.edited_sha256,
        "This file no longer matches the undo patch. Restore the most recent edit first, or use the correct file."
    );
    let patch = LockedBytes::open(&path)?;
    let payload = &patch.data[offset..];
    ensure!(sha(payload) == h.payload_sha256, "Undo patch is corrupted");
    output.as_file_mut().set_len(0)?;
    output.as_file_mut().rewind()?;
    fast_rsync::apply_limited(
        &base.data,
        payload,
        output.as_file_mut(),
        usize::try_from(h.original_bytes)?,
    )?;
    output.as_file_mut().sync_all()?;
    ensure!(
        output.as_file().metadata()?.len() == h.original_bytes
            && file_edit::hash(output.as_file_mut())? == h.original_sha256,
        "Restored bytes failed the original-file checksum"
    );
    Ok(h.original_sha256)
}
