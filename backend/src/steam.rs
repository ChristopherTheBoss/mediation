//! Steam discovery and appmanifest import; Steam remains responsible for launch.
use crate::{
    keyvalues::{self, field},
    models::{Game, SteamResult},
    paths,
};
use anyhow::{Context, Result, bail};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    path::{Path, PathBuf},
};

pub fn app_id(value: &str) -> Option<String> {
    if value.is_empty() || !value.bytes().all(|v| v.is_ascii_digit()) {
        return None;
    }
    let number = value.parse::<u32>().ok()?;
    (number > 0).then(|| number.to_string())
}

pub fn discover() -> Option<String> {
    let mut roots = Vec::new();
    #[cfg(windows)]
    {
        use std::{os::windows::process::CommandExt, process::Command};
        if let Ok(output) = Command::new("reg.exe")
            .args(["query", r"HKCU\Software\Valve\Steam", "/v", "SteamPath"])
            .creation_flags(0x08000000)
            .output()
        {
            let text = String::from_utf8_lossy(&output.stdout);
            for line in text.lines().filter(|line| line.contains("SteamPath")) {
                if let Some((_, value)) = line.split_once("REG_SZ") {
                    roots.push(PathBuf::from(value.trim()));
                }
            }
        }
    }
    for variable in ["ProgramFiles(x86)", "ProgramFiles"] {
        if let Some(root) = std::env::var_os(variable) {
            roots.push(PathBuf::from(root).join("Steam"));
        }
    }
    if cfg!(windows) {
        roots.push(PathBuf::from(r"C:\Program Files (x86)\Steam"));
    }
    roots
        .into_iter()
        .map(|root| root.join("steamapps").join("libraryfolders.vdf"))
        .find(|file| drive_available(file) && file.is_file())
        .map(|file| paths::display(&file))
}

#[cfg(windows)]
fn drive_available(path: &Path) -> bool {
    use std::path::{Component, Prefix};
    use windows_sys::Win32::Storage::FileSystem::GetLogicalDrives;

    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return true;
    };
    let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else {
        return true;
    };
    // An absent drive letter can be ruled out without opening a path on it.
    let drives = unsafe { GetLogicalDrives() };
    drives == 0 || drives & (1 << (letter - b'A')) != 0
}

#[cfg(not(windows))]
fn drive_available(_: &Path) -> bool {
    true
}

fn read_text(file: &Path) -> Result<String> {
    let mut bytes = Vec::new();
    fs::File::open(file)?
        .take(16 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > 16 * 1024 * 1024 {
        bail!("Steam metadata file is too large");
    }
    Ok(String::from_utf8(bytes)?)
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    field(value, key)?.as_str()
}
fn number(value: &Value, key: &str) -> f64 {
    text(value, key)
        .and_then(|value| value.parse::<f64>().ok())
        .filter(|value| value.is_finite())
        .unwrap_or(0.0)
        .max(0.0)
}

fn cached_playtimes(root: &Path) -> Option<HashMap<String, u32>> {
    let users = read_text(&root.join("config/loginusers.vdf")).ok()
        .and_then(|raw| keyvalues::parse(&raw).ok());
    let account = users.as_ref().and_then(|doc| field(doc, "users")) 
        .and_then(Value::as_object)
        .and_then(|users| users.iter().filter_map(|(id,user)| {
            let recent = text(user, "MostRecent") == Some("1");
            let timestamp = text(user, "Timestamp").and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
            (recent || timestamp > 0).then_some(((recent,timestamp),id.parse::<u64>().ok()? as u32))
        }).max().map(|(_,id)| id))
        .or_else(|| {
            let mut accounts = fs::read_dir(root.join("userdata")).ok()?.flatten()
                .filter_map(|entry| entry.file_name().to_str()?.parse::<u32>().ok());
            let account = accounts.next()?;
            accounts.next().is_none().then_some(account)
        })?;
    let file = root.join("userdata").join(account.to_string()).join("config/localconfig.vdf");
    let config = keyvalues::parse(&read_text(&file).ok()?).ok()?;
    let apps = ["UserLocalConfigStore", "Software", "Valve", "Steam", "apps"]
        .iter().try_fold(&config, |node, key| field(node, key))?;
    Some(apps.as_object()?.iter().filter_map(|(id, app)| {
        Some((app_id(id)?, text(app, "Playtime")?.parse().ok()?))
    }).collect())
}

fn manifest(file: &Path, library: &Path, filename_id: &str) -> Result<Game> {
    let document = keyvalues::parse(&read_text(file)?)?;
    let state = field(&document, "AppState").context("Invalid Steam app manifest")?;
    let id = text(state, "appid")
        .and_then(app_id)
        .context("Invalid Steam AppID")?;
    if Some(id.clone()) != app_id(filename_id) {
        bail!("Manifest filename and AppID differ");
    }
    let title = text(state, "name")
        .filter(|value| !value.trim().is_empty())
        .context("Missing Steam app name")?;
    let directory = text(state, "installdir")
        .filter(|value| !value.trim().is_empty())
        .context("Missing installation directory")?;
    let common = library.join("steamapps").join("common");
    let install = paths::absolute(&common.join(directory));
    if Path::new(directory).is_absolute()
        || !paths::contains(&paths::display(&common), &paths::display(&install))
        || paths::key(&common) == paths::key(&install)
    {
        bail!("Invalid game installation directory");
    }
    let flags = number(state, "StateFlags") as i64;
    Ok(Game {
        id: format!("steam:{id}"),
        playtime_minutes: 0,
        appid: id,
        title: title.trim().into(),
        path: paths::display(&install),
        library: paths::display(library),
        manifest: paths::display(file),
        kind: "game".into(),
        folder: "Steam".into(),
        format: "STEAM".into(),
        bytes: number(state, "SizeOnDisk"),
        modified: number(state, "LastUpdated") * 1000.0,
        buildid: text(state, "buildid").unwrap_or("").into(),
        state_flags: flags,
        installed: flags & 4 != 0 && install.is_dir(),
    })
}

pub fn scan(file: &Path) -> Result<SteamResult> {
    let file = paths::absolute(file);
    if !drive_available(&file) {
        bail!("Steam library file is on an unavailable drive: {}", file.display());
    }
    let document = keyvalues::parse(&read_text(&file)?)?;
    let entries = field(&document, "libraryfolders")
        .and_then(Value::as_object)
        .context("This is not a Steam libraryfolders.vdf file")?;
    let mut roots = vec![
        file.parent()
            .and_then(Path::parent)
            .context("Invalid Steam library path")?
            .to_path_buf(),
    ];
    for (key, value) in entries {
        if !key.is_empty()
            && key.bytes().all(|value| value.is_ascii_digit())
            && let Some(root) = value
                .as_str()
                .or_else(|| text(value, "path"))
                .filter(|root| !root.trim().is_empty())
        {
            roots.push(paths::absolute(Path::new(root)));
        }
    }
    let mut seen = HashSet::new();
    roots.retain(|root| seen.insert(paths::key(root)));
    let mut result = SteamResult {
        libraries: roots.iter().map(|root| paths::display(root)).collect(),
        ..SteamResult::default()
    };
    let mut games: HashMap<String, Game> = HashMap::new();
    let minutes = cached_playtimes(&roots[0]).unwrap_or_default();
    for root in roots {
        let steamapps = root.join("steamapps");
        if !drive_available(&steamapps) {
            warn(&mut result, &steamapps, "Drive is unavailable");
            continue;
        }
        let entries = match fs::read_dir(&steamapps) {
            Ok(entries) => entries,
            Err(error) => {
                warn(&mut result, &steamapps, &error.to_string());
                continue;
            }
        };
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    warn(&mut result, &steamapps, &error.to_string());
                    continue;
                }
            };
            let name = entry.file_name().to_string_lossy().into_owned();
            let lower = name.to_ascii_lowercase();
            let Some(id) = lower
                .strip_prefix("appmanifest_")
                .and_then(|name| name.strip_suffix(".acf"))
            else {
                continue;
            };
            if app_id(id).is_none() || !entry.file_type().is_ok_and(|kind| kind.is_file()) {
                continue;
            }
            match manifest(&entry.path(), &root, id) {
                Ok(mut game) => {
                    game.playtime_minutes = minutes.get(&game.appid).copied().unwrap_or(0);
                    let replace = games.get(&game.id).is_none_or(|previous| {
                        (game.installed && !previous.installed)
                            || (game.installed == previous.installed
                                && game.modified > previous.modified)
                    });
                    if replace {
                        games.insert(game.id.clone(), game);
                    }
                }
                Err(error) => warn(&mut result, &entry.path(), &error.to_string()),
            }
        }
    }
    result.games = games.into_values().collect();
    result
        .games
        .sort_by_cached_key(|game| game.title.to_lowercase());
    Ok(result)
}

fn warn(result: &mut SteamResult, file: &Path, error: &str) {
    result.unreadable.push(paths::display(file));
    result.warnings.push(format!("{}: {error}", file.display()));
}
