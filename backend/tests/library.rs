use mumedia_library::{
    keyvalues,
    models::{Media, ScanResult},
    paths, scanner,
    service::Service,
    steam,
    store::Store,
};
use rusqlite::Connection;
use serde_json::json;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

fn temporary() -> tempfile::TempDir {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/test-data");
    fs::create_dir_all(&root).unwrap();
    tempfile::Builder::new()
        .prefix("library-")
        .tempdir_in(root)
        .unwrap()
}
fn item(folder: &Path) -> Media {
    Media {
        id: "movie".into(),
        path: paths::display(&folder.join("Movie.mp4")),
        title: "Movie".into(),
        folder: "Movies".into(),
        kind: "video".into(),
        format: "MP4".into(),
        bytes: 10.0,
        modified: 1000.0,
        tags: Default::default(),
        duration: None,
    }
}

#[test]
fn legacy_import_is_transactional_and_runs_once() {
    let root = temporary();
    let legacy = root.path().join("library.json");
    let original=json!({"folders":[paths::display(root.path())],"favorites":["a"],"positions":{"a":45.0},"dll":"custom.dll"}).to_string();
    fs::write(&legacy, &original).unwrap();
    let store = Store::open(root.path()).unwrap();
    assert_eq!(store.state().unwrap().favorites, vec!["a"]);
    assert_eq!(store.state().unwrap().positions["a"], 45.0);
    assert_eq!(fs::read_to_string(&legacy).unwrap(), original);
    store.set_setting("developer_refresh_button", "1").unwrap();
    drop(store);
    fs::write(&legacy, "invalid").unwrap();
    let reopened = Store::open(root.path()).unwrap();
    assert_eq!(reopened.state().unwrap().dll, "custom.dll");
    assert_eq!(
        reopened
            .setting("developer_refresh_button")
            .unwrap()
            .as_deref(),
        Some("1")
    );
}

#[test]
fn malformed_json_preserves_original_and_allows_retry() {
    let root = temporary();
    let legacy = root.path().join("library.json");
    fs::write(&legacy, "invalid").unwrap();
    assert!(Store::open(root.path()).is_err());
    assert_eq!(fs::read_to_string(&legacy).unwrap(), "invalid");
    fs::write(
        &legacy,
        r#"{"folders":[],"favorites":["a"],"positions":{"a":12}}"#,
    )
    .unwrap();
    assert_eq!(
        Store::open(root.path()).unwrap().state().unwrap().positions["a"],
        12.0
    );
}

#[test]
fn future_schema_is_rejected_without_overwriting_version() {
    let root = temporary();
    let file = root.path().join("library.sqlite");
    let connection = Connection::open(&file).unwrap();
    connection.execute_batch("PRAGMA user_version=99").unwrap();
    drop(connection);
    assert!(Store::open(root.path()).is_err());
    let connection = Connection::open(file).unwrap();
    assert_eq!(
        connection
            .query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
            .unwrap(),
        99
    );
}

#[test]
fn existing_v1_data_survives_schema_upgrade() {
    let root = temporary();
    let store = Store::open(root.path()).unwrap();
    drop(store);
    let connection = Connection::open(root.path().join("library.sqlite")).unwrap();
    connection.execute_batch("DROP TABLE games; PRAGMA user_version=1; INSERT INTO media(id) VALUES ('a'); INSERT INTO favorites VALUES ('a'); INSERT INTO positions VALUES ('a',23);").unwrap();
    drop(connection);
    let upgraded = Store::open(root.path()).unwrap();
    assert_eq!(upgraded.state().unwrap().positions["a"], 23.0);
    assert_eq!(upgraded.state().unwrap().favorites, vec!["a"]);
    assert!(upgraded.games().unwrap().is_empty());
}

#[test]
fn rescans_preserve_favorites_resume_offline_paths_and_returning_files() {
    let root = temporary();
    let store = Store::open(root.path()).unwrap();
    let folder = root.path().join("Movies");
    fs::create_dir(&folder).unwrap();
    let folders = vec![paths::display(&folder)];
    store.add_folders(&folders).unwrap();
    let media = item(&folder);
    store
        .update_index(
            &ScanResult {
                items: vec![media.clone()],
                ..Default::default()
            },
            &folders,
        )
        .unwrap();
    store.favorite(&media.id).unwrap();
    store
        .save_playback(&BTreeMap::from([(media.id.clone(), 12.0)]), &BTreeMap::new(), "")
        .unwrap();
    store
        .update_index(
            &ScanResult {
                unreadable: folders.clone(),
                ..Default::default()
            },
            &folders,
        )
        .unwrap();
    assert_eq!(store.media().unwrap(), vec![media.clone()]);
    store
        .update_index(&ScanResult::default(), &folders)
        .unwrap();
    assert!(store.media().unwrap().is_empty());
    store
        .update_index(
            &ScanResult {
                items: vec![media.clone()],
                ..Default::default()
            },
            &folders,
        )
        .unwrap();
    assert_eq!(store.state().unwrap().favorites, vec![media.id.clone()]);
    assert_eq!(store.state().unwrap().positions[&media.id], 12.0);
    store
        .remove_folder(&store.state().unwrap().folders[0])
        .unwrap();
    assert!(store.snapshot().unwrap().items.is_empty());
}

#[test]
fn index_error_rolls_back_all_rows_and_marker() {
    let root = temporary();
    let store = Store::open(root.path()).unwrap();
    let media = item(root.path());
    let folders = vec![paths::display(root.path())];
    store
        .update_index(
            &ScanResult {
                items: vec![media.clone()],
                ..Default::default()
            },
            &folders,
        )
        .unwrap();
    let mut changed = media.clone();
    changed.title = "Changed".into();
    let mut bad = media.clone();
    bad.id = "invalid".into();
    bad.path += "bad";
    bad.kind = "invalid".into();
    assert!(
        store
            .update_index(
                &ScanResult {
                    items: vec![changed, bad],
                    ..Default::default()
                },
                &folders
            )
            .is_err()
    );
    assert_eq!(store.media().unwrap(), vec![media]);
}

#[test]
fn playback_save_cannot_overwrite_folders_favorites_or_settings() {
    let root = temporary();
    let service = Service::open(root.path()).unwrap();
    fs::write(root.path().join("Song.flac"), "test").unwrap();
    let value = service
        .dispatch(
            "folders.add",
            json!({"folders":[paths::display(root.path())]}),
        )
        .unwrap();
    let id = value["items"][0]["id"].as_str().unwrap();
    service
        .dispatch("favorites.toggle", json!({"id":id}))
        .unwrap();
    service
        .dispatch(
            "settings.set",
            json!({"key":"developer_refresh_button","value":true}),
        )
        .unwrap();
    service
        .dispatch(
            "playback.save",
            json!({"positions":{id:25},"dll":"custom.dll"}),
        )
        .unwrap();
    let state = service.store.state().unwrap();
    assert_eq!(state.folders.len(), 1);
    assert_eq!(state.favorites, vec![id]);
    assert_eq!(
        service
            .store
            .setting("developer_refresh_button")
            .unwrap()
            .as_deref(),
        Some("1")
    );
    assert!(
        service
            .dispatch("settings.set", json!({"key":"arbitrary","value":true}))
            .is_err()
    );
}

#[test]
fn media_break_setting_is_bounded_and_persistent() {
    let root = temporary();
    let service = Service::open(root.path()).unwrap();
    for value in [3000, 0, 60000] {
        let result = service.dispatch("settings.set", json!({"key":"music_media_break_ms","value":value})).unwrap();
        assert_eq!(result["settings"]["music_media_break_ms"], value.to_string());
    }
    for value in [json!(-1), json!(60001), json!(3.5), json!(true), json!("3000")] {
        assert!(service.dispatch("settings.set", json!({"key":"music_media_break_ms","value":value})).is_err());
    }
    drop(service);
    assert_eq!(Service::open(root.path()).unwrap().store.snapshot().unwrap().settings["music_media_break_ms"], "60000");
}

#[test]
fn vinyl_track_positions_and_side_folders_are_read_without_rewriting_sources() {
    use lofty::{config::WriteOptions, file::TaggedFileExt, probe::Probe, tag::{ItemKey, TagExt}};
    let root = temporary();
    let folder = root.path().join("Album/Side B");fs::create_dir_all(&folder).unwrap();
    let file = folder.join("track.flac");
    fs::copy(Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures/tagged-track.flac"), &file).unwrap();
    let bytes = fs::read(&file).unwrap();
    let (tags, _) = mumedia_library::metadata::read(&file, true);
    assert_eq!(tags.vinyl_side.as_deref(), Some("B"));assert_eq!(fs::read(&file).unwrap(), bytes);
    let mut tagged = Probe::open(&file).unwrap().read().unwrap();
    let tag = tagged.primary_tag_mut().unwrap();
    tag.insert_text(ItemKey::TrackNumber, "A3".into());
    tag.save_to_path(&file, WriteOptions::default()).unwrap();
    let bytes = fs::read(&file).unwrap();
    let (tags, _) = mumedia_library::metadata::read(&file, true);
    assert_eq!(tags.vinyl_side.as_deref(), Some("A"));assert_eq!(tags.track_number, Some(3));
    assert_eq!(fs::read(&file).unwrap(), bytes);
}

#[test]
fn scanner_deduplicates_roots_handles_extensions_and_ignores_non_media() {
    let root = temporary();
    let album = root.path().join("Album");
    fs::create_dir(&album).unwrap();
    fs::write(album.join("One.FLAC"), "audio").unwrap();
    fs::write(root.path().join("Film.mkv"), "video").unwrap();
    fs::write(root.path().join("notes.txt"), "ignore").unwrap();
    let folders = vec![paths::display(root.path()), paths::display(&album)];
    let result = scanner::scan(&folders);
    assert_eq!(result.items.len(), 2);
    assert!(result.warnings.is_empty());
    assert!(result.items.iter().any(|item| item.kind == "music"));
    assert!(result.items.iter().any(|item| item.kind == "video"));
    let again = scanner::scan(&folders);
    assert_eq!(result.items, again.items);
}

#[test]
fn missing_folders_warn_and_path_boundaries_are_component_based() {
    let root = temporary();
    let missing = root.path().join("missing");
    let result = scanner::scan(&[paths::display(&missing)]);
    assert_eq!(result.warnings.len(), 1);
    assert_eq!(result.unreadable.len(), 1);
    assert!(paths::contains(
        &paths::display(root.path()),
        &paths::display(&missing)
    ));
    assert!(!paths::contains(
        &paths::display(&missing),
        &format!("{}-extra/movie.mp4", missing.display())
    ));
}

#[test]
fn keyvalues_handles_comments_unicode_quotes_and_literal_braces() {
    let value=keyvalues::parse("\u{feff}// comment\n\"root\" { path \"C:\\\\Steam\" name \"音楽 \\\"quoted\\\"\" brace \"}\" nested { key value } }").unwrap();
    assert_eq!(value["root"]["path"], "C:\\Steam");
    assert_eq!(value["root"]["name"], "音楽 \"quoted\"");
    assert_eq!(value["root"]["brace"], "}");
    assert_eq!(value["root"]["nested"]["key"], "value");
    for invalid in ["}", "root { key \"unfinished", "root { key value"] {
        assert!(keyvalues::parse(invalid).is_err());
    }
    assert_eq!(steam::app_id("000100").as_deref(), Some("100"));
    assert!(steam::app_id("0").is_none());
    assert!(steam::app_id("4294967296").is_none());
}

fn steam_fixture(root: &Path) -> (PathBuf, PathBuf, PathBuf) {
    let steam = root.join("Steam");
    let other = root.join("Other library");
    for library in [&steam, &other] {
        fs::create_dir_all(library.join("steamapps")).unwrap();
    }
    let file = steam.join("steamapps/libraryfolders.vdf");
    fs::write(
        &file,
        format!(
            "\"libraryfolders\" {{ \"0\" {{ \"path\" {} }} \"1\" {{ \"path\" {} }} }}",
            json!(paths::display(&steam)),
            json!(paths::display(&other))
        ),
    )
    .unwrap();
    (file, steam, other)
}
fn manifest(root: &Path, id: &str, title: &str, directory: &str, flags: &str) -> PathBuf {
    let file = root.join("steamapps").join(format!("appmanifest_{id}.acf"));
    fs::write(&file,format!("AppState {{ appid {id} name {} installdir {} StateFlags {flags} SizeOnDisk 100 LastUpdated 100 buildid 77 }}",json!(title),json!(directory))).unwrap();
    file
}

#[test]
fn steam_import_deduplicates_copies_and_preserves_offline_favorites() {
    let root = temporary();
    let (file, steam, other) = steam_fixture(root.path());
    manifest(&steam, "100", "Old copy", "Game", "4");
    fs::create_dir_all(steam.join("config")).unwrap();
    fs::create_dir_all(steam.join("userdata/42/config")).unwrap();
    fs::write(steam.join("config/loginusers.vdf"), "users { 76561197960265770 { MostRecent 1 } }").unwrap();
    fs::write(steam.join("userdata/42/config/localconfig.vdf"), "UserLocalConfigStore { Software { Valve { Steam { apps { 100 { Playtime 123 Playtime2wks 2 } } } } } }").unwrap();
    manifest(&other, "100", "Installed copy", "Game", "4");
    fs::create_dir_all(other.join("steamapps/common/Game")).unwrap();
    manifest(&other, "200", "Partial", "Partial", "2");
    let result = steam::scan(&file).unwrap();
    assert_eq!(result.games.len(), 2);
    assert!(result.warnings.is_empty());
    let game = result
        .games
        .iter()
        .find(|game| game.appid == "100")
        .unwrap();
    assert!(game.installed);
    assert_eq!(game.title, "Installed copy");
    assert_eq!(game.playtime_minutes, 123);
    let store = Store::open(&root.path().join("data")).unwrap();
    store.update_games(&result, &paths::display(&file)).unwrap();
    store.favorite(&game.id).unwrap();
    assert_eq!(store.games().unwrap().iter().find(|g| g.appid == "100").unwrap().playtime_minutes, 123);
    fs::rename(other.join("steamapps"), other.join("offline")).unwrap();
    let offline = steam::scan(&file).unwrap();
    store
        .update_games(&offline, &paths::display(&file))
        .unwrap();
    assert_eq!(store.state().unwrap().favorites, vec![game.id.clone()]);
    assert_eq!(store.games().unwrap().len(), 2);
    assert!(store.games().unwrap().iter().all(|game| !game.installed));
}

#[test]
fn steam_bad_manifests_do_not_hide_good_entries_and_source_failure_does_not_write() {
    let root = temporary();
    let (file, steam, _) = steam_fixture(root.path());
    manifest(&steam, "100", "Good", "Game", "4");
    manifest(&steam, "200", "Escape", "../../escape", "4");
    fs::write(steam.join("steamapps/appmanifest_300.acf"), "AppState {").unwrap();
    let result = steam::scan(&file).unwrap();
    assert_eq!(result.games.len(), 1);
    assert_eq!(result.warnings.len(), 2);
    let service = Service::open(&root.path().join("data")).unwrap();
    service
        .dispatch("steam.import", json!({"file":paths::display(&file)}))
        .unwrap();
    fs::write(&file, "invalid").unwrap();
    assert!(
        service
            .dispatch("steam.import", json!({"file":paths::display(&file)}))
            .is_err()
    );
    assert_eq!(service.store.games().unwrap().len(), 1);
}

#[test]
fn old_steam_folder_format_and_empty_library_are_supported() {
    let root = temporary();
    let (file, steam, other) = steam_fixture(root.path());
    fs::write(
        &file,
        format!(
            "LibraryFolders {{ TimeNextStatsReport 0 1 {} }}",
            json!(paths::display(&other))
        ),
    )
    .unwrap();
    manifest(&other, "100", "Game", "Game", "4");
    let result = steam::scan(&file).unwrap();
    assert_eq!(result.games.len(), 1);
    assert!(
        result
            .libraries
            .iter()
            .any(|root| paths::key(Path::new(root)) == paths::key(&steam))
    );
    assert_eq!(result.games[0].appid, "100");
}

#[test]
fn embedded_tags_across_audio_formats_are_read_without_modifying_files() {
    for extension in ["mp3", "flac", "m4a", "opus"] {
        let file = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../test/fixtures")
            .join(format!("tagged-track.{extension}"));
        let original = fs::read(&file).unwrap();
        let (tags, duration) = mumedia_library::metadata::read(&file, true);
        assert_eq!(tags.title.as_deref(), Some("Été & <night>"), "{extension}");
        assert_eq!(tags.artist.as_deref(), Some("Track Artist"), "{extension}");
        assert_eq!(tags.album.as_deref(), Some("Shared Album"), "{extension}");
        assert_eq!(
            tags.album_artist.as_deref(),
            Some("Album Artist"),
            "{extension}"
        );
        assert_eq!(tags.track_number, Some(2), "{extension}");
        assert_eq!(tags.track_total, Some(12), "{extension}");
        assert_eq!(tags.disc_number, Some(1), "{extension}");
        assert_eq!(tags.disc_total, Some(2), "{extension}");
        assert_eq!(tags.year, Some(2004), "{extension}");
        assert_eq!(tags.genre.as_deref(), Some("Electronic"), "{extension}");
        assert!(
            duration.is_some_and(|seconds| (1.1..1.5).contains(&seconds)),
            "{extension}: {duration:?}"
        );
        assert_eq!(fs::read(&file).unwrap(), original);
    }
}

#[test]
fn video_tags_and_malformed_media_use_the_same_safe_filename_fallback() {
    let root = temporary();
    let movie = root.path().join("Filename_video.mp4");
    fs::copy(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures/tagged-video.mp4"),
        &movie,
    )
    .unwrap();
    let tagged = scanner::media_item(&movie, &fs::metadata(&movie).unwrap()).unwrap();
    assert_eq!(tagged.title, "Été & <night>");
    assert_eq!(tagged.kind, "video");
    assert_eq!(tagged.tags.artist.as_deref(), Some("Track Artist"));
    fs::write(&movie, b"damaged metadata").unwrap();
    let fallback = scanner::media_item(&movie, &fs::metadata(&movie).unwrap()).unwrap();
    assert_eq!(fallback.id, tagged.id);
    assert_eq!(fallback.title, "Filename video");
    assert_eq!(fallback.tags, Default::default());
    assert_eq!(fallback.duration, None);
}

#[test]
fn v2_upgrade_and_metadata_rescans_preserve_identity_and_saved_state() {
    let root = temporary();
    let folder = root.path().join("Music");
    fs::create_dir(&folder).unwrap();
    let file = folder.join("Old_filename.flac");
    fs::copy(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures/tagged-track.flac"),
        &file,
    )
    .unwrap();
    let media = scanner::media_item(&file, &fs::metadata(&file).unwrap()).unwrap();
    let connection = Connection::open(root.path().join("library.sqlite")).unwrap();
    connection
        .execute_batch(include_str!("../../test/fixtures/library-v2.sql"))
        .unwrap();
    connection.execute_batch("INSERT INTO settings VALUES ('legacy_imported','1'),('index_initialized','1'),('developer_refresh_button','1'),('dll','existing.dll');").unwrap();
    connection
        .execute(
            "INSERT INTO folders VALUES (?1,0)",
            [paths::display(&folder)],
        )
        .unwrap();
    connection.execute("INSERT INTO media(id,path,title,folder,kind,format,bytes,modified,present) VALUES (?1,?2,'Old filename','Music','music','FLAC',1,1,1)", rusqlite::params![media.id,media.path]).unwrap();
    connection
        .execute("INSERT INTO favorites VALUES (?1)", [&media.id])
        .unwrap();
    connection
        .execute("INSERT INTO positions VALUES (?1,27)", [&media.id])
        .unwrap();
    drop(connection);
    let service = Service::open(root.path()).unwrap();
    let cached = service.store.snapshot().unwrap();
    assert!(!cached.has_index);
    assert_eq!(cached.items[0]["title"], "Old filename");
    assert_eq!(cached.items[0]["tags"], json!({}));
    let scanned = service.dispatch("library.scan", json!({})).unwrap();
    assert_eq!(scanned["items"][0]["id"], media.id);
    assert_eq!(scanned["items"][0]["title"], "Été & <night>");
    assert_eq!(scanned["items"][0]["tags"]["albumArtist"], "Album Artist");
    assert_eq!(scanned["state"]["favorites"][0], media.id);
    assert_eq!(scanned["state"]["positions"][&media.id], 27.0);
    assert_eq!(scanned["state"]["dll"], "existing.dll");
    assert_eq!(scanned["settings"]["developer_refresh_button"], "1");
    drop(service);
    let service = Service::open(root.path()).unwrap();
    assert!(service.store.snapshot().unwrap().has_index);
    fs::rename(&folder, root.path().join("Offline")).unwrap();
    let offline = service.dispatch("library.scan", json!({})).unwrap();
    assert_eq!(offline["items"][0]["tags"]["album"], "Shared Album");
    fs::rename(root.path().join("Offline"), &folder).unwrap();
    fs::write(&file, b"untagged or damaged audio").unwrap();
    let changed = service.dispatch("library.scan", json!({})).unwrap();
    assert_eq!(changed["items"][0]["title"], "Old filename");
    assert_eq!(changed["items"][0]["tags"], json!({}));
    assert_eq!(changed["state"]["positions"][&media.id], 27.0);
    drop(service);
    let connection = Connection::open(root.path().join("library.sqlite")).unwrap();
    assert_eq!(
        connection
            .query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
            .unwrap(),
        5
    );
    assert_eq!(
        connection
            .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap(),
        0
    );
}
