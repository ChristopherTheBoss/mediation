//! Stage writes beside the source; retain the original until replacement verifies.
use anyhow::{Context, Result, bail, ensure};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Seek},
    path::Path,
};
use tempfile::{NamedTempFile, TempPath};

pub fn locked_read(path: &Path) -> Result<File> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Block concurrent writes/deletes while hashing, mapping, or making a patch.
        options.share_mode(windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ);
    }
    let file = options
        .open(path)
        .with_context(|| format!("Could not read {}; it may be in use", path.display()))?;
    ensure!(file.metadata()?.is_file(), "Source is not a regular file");
    Ok(file)
}

pub fn hash(file: &mut File) -> Result<String> {
    file.rewind()?;
    let mut digest = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let count = file.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        digest.update(&buffer[..count]);
    }
    Ok(format!("{:x}", digest.finalize()))
}
pub fn hash_path(path: &Path) -> Result<String> {
    hash(&mut locked_read(path)?)
}
pub fn temporary(source: &Path) -> Result<NamedTempFile> {
    Ok(tempfile::Builder::new()
        .prefix(".mumedia-edit-")
        .suffix(".tmp")
        .tempfile_in(source.parent().context("Missing source directory")?)?)
}

#[cfg(windows)]
fn replace(source: &Path, staged: &Path, backup: &Path) -> Result<()> {
    use std::{os::windows::ffi::OsStrExt, ptr};
    use windows_sys::Win32::Storage::FileSystem::ReplaceFileW;
    // Canonical parents also supply extended-length Windows paths for long names.
    let wide = |path: &Path| -> Result<Vec<u16>> {
        let path = fs::canonicalize(path.parent().context("Missing parent")?)?
            .join(path.file_name().context("Missing filename")?);
        Ok(path.as_os_str().encode_wide().chain(Some(0)).collect())
    };
    let source = wide(source)?;
    let staged = wide(staged)?;
    let backup = wide(backup)?;
    // ReplaceFileW preserves the original ACLs and creates a same-volume recovery copy.
    let result = unsafe {
        ReplaceFileW(
            source.as_ptr(),
            staged.as_ptr(),
            backup.as_ptr(),
            0,
            ptr::null_mut(),
            ptr::null_mut(),
        )
    };
    if result == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(())
}
#[cfg(not(windows))]
fn replace(source: &Path, staged: &Path, backup: &Path) -> Result<()> {
    fs::hard_link(source, backup)?;
    fs::rename(staged, source)?;
    Ok(())
}

pub fn commit(
    source: &Path,
    staged: TempPath,
    expected_source: &str,
    expected_result: &str,
) -> Result<()> {
    ensure!(
        !fs::metadata(source)?.permissions().readonly(),
        "This file is read-only"
    );
    ensure!(
        hash_path(source)? == expected_source,
        "The file changed while editing. Reopen the editor before saving."
    );
    let backup = temporary(source)?.into_temp_path();
    fs::remove_file(&backup)?;
    if let Err(error) = replace(source, &staged, &backup) {
        if backup.exists() {
            // Do not auto-delete recovery data if Windows reported partial replacement.
            let recovery = backup.keep()?;
            let edited = staged.keep()?;
            bail!(
                "Could not replace the file: {error}. Recovery original: {}. Staged edit: {}",
                recovery.display(),
                edited.display()
            );
        }
        return Err(error).context(
            "Could not replace the file; it may be playing in another program or write-protected",
        );
    }
    if !hash_path(source).is_ok_and(|actual| actual == expected_result) {
        let recovery = backup.keep()?;
        bail!(
            "Replacement verification failed. The original was retained at {}",
            recovery.display()
        );
    }
    // TempPath removes the recovery copy only after the new file verifies.
    Ok(())
}
