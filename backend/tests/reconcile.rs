use lofty::{
    config::WriteOptions,
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
    tag::ItemKey,
};
use mumedia_library::{paths, service::Service};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn temporary() -> tempfile::TempDir {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("test-data");
    fs::create_dir_all(&root).unwrap();
    tempfile::Builder::new()
        .prefix("reconcile-")
        .tempdir_in(root)
        .unwrap()
}
fn audio(path: &Path) {
    fs::write(
        path,
        include_bytes!("../../test/fixtures/tagged-track.flac"),
    )
    .unwrap();
}
fn open(root: &Path) -> (Service, PathBuf) {
    let music = root.join("music");
    fs::create_dir(&music).unwrap();
    let service = Service::open(&root.join("data")).unwrap();
    service
        .dispatch("folders.add", json!({"folders":[music]}))
        .unwrap();
    (service, music)
}
fn reconcile(service: &Service, paths: &[&Path]) -> Value {
    service
        .dispatch("library.reconcile", json!({"paths":paths}))
        .unwrap()
}

#[test]
fn single_file_tag_changes_and_directory_moves_leave_unrelated_records_and_saved_state_intact() {
    let root = temporary();
    let (service, music) = open(root.path());
    let album = music.join("音楽 µ");
    fs::create_dir(&album).unwrap();
    let file = album.join("song.flac");
    audio(&file);
    let stable = music.join("stable.flac");
    audio(&stable);
    service.dispatch("library.scan", json!({})).unwrap();
    let before = service.store.media().unwrap();
    let keep = before
        .iter()
        .find(|item| item.path == paths::display(&stable))
        .unwrap()
        .clone();
    service
        .dispatch("favorites.toggle", json!({"id":keep.id}))
        .unwrap();
    service
        .dispatch(
            "playback.save",
            json!({"positions":{&keep.id:35.0},"dll":"custom.dll"}),
        )
        .unwrap();
    let mut tagged = Probe::open(&file).unwrap().read().unwrap();
    tagged
        .primary_tag_mut()
        .unwrap()
        .insert_text(ItemKey::TrackTitle, "Changed title".into());
    tagged.save_to_path(&file, WriteOptions::default()).unwrap();
    let result = reconcile(&service, &[&file]);
    assert_eq!(result["changed"], true);
    let records = service.store.media().unwrap();
    assert!(
        records
            .iter()
            .any(|item| item.path == paths::display(&file) && item.title == "Changed title")
    );
    assert!(records.contains(&keep));
    let moved = music.join("New album");
    fs::rename(&album, &moved).unwrap();
    reconcile(&service, &[&album, &moved]);
    let moved_file = moved.join("song.flac");
    let records = service.store.media().unwrap();
    assert_eq!(records.len(), 2);
    assert!(
        records
            .iter()
            .any(|item| item.path == paths::display(&moved_file))
    );
    assert!(
        !records
            .iter()
            .any(|item| item.path == paths::display(&file))
    );
    fs::remove_file(moved_file).unwrap();
    reconcile(&service, &[&moved]);
    assert_eq!(service.store.media().unwrap(), vec![keep.clone()]);
    assert_eq!(
        service.store.state().unwrap().favorites,
        vec![keep.id.clone()]
    );
    assert_eq!(service.store.state().unwrap().positions[&keep.id], 35.0);
    assert_eq!(service.store.state().unwrap().dll, "custom.dll");
}

#[test]
fn offline_roots_and_nested_offline_roots_keep_metadata_until_they_can_be_checked() {
    let root = temporary();
    let (service, music) = open(root.path());
    let nested = music.join("nested");
    fs::create_dir(&nested).unwrap();
    audio(&nested.join("song.flac"));
    service
        .dispatch("folders.add", json!({"folders":[nested]}))
        .unwrap();
    let before = service.store.media().unwrap();
    let away = root.path().join("offline");
    fs::rename(&nested, &away).unwrap();
    reconcile(&service, &[&music]);
    assert_eq!(service.store.media().unwrap(), before);
    fs::create_dir(&nested).unwrap();
    reconcile(&service, &[&nested]);
    assert!(service.store.media().unwrap().is_empty());
    audio(&nested.join("song.flac"));
    reconcile(&service, &[&nested]);
    assert_eq!(service.store.media().unwrap().len(), 1);
    let moved = root.path().join("music-offline");
    fs::rename(&music, &moved).unwrap();
    reconcile(&service, &[&music]);
    assert_eq!(service.store.media().unwrap().len(), 1);
}

#[test]
fn artwork_only_changes_invalidate_art_and_external_paths_are_ignored() {
    let root = temporary();
    let (service, music) = open(root.path());
    let cover = music.join("cover.png");
    fs::write(&cover, "image").unwrap();
    let result = reconcile(&service, &[&cover]);
    assert_eq!(result["changed"], true);
    assert_eq!(result["artworkChanged"], true);
    assert!(result["items"].as_array().unwrap().is_empty());
    let outside = root.path().join("outside.flac");
    audio(&outside);
    let result = reconcile(&service, &[&outside]);
    assert_eq!(result["changed"], false);
    assert!(service.store.media().unwrap().is_empty());
    fs::write(music.join("notes.txt"), "notes").unwrap();
    assert_eq!(
        reconcile(&service, &[&music.join("notes.txt")])["changed"],
        false
    );
}

#[test]
fn startup_reuses_unchanged_metadata_and_a_forced_reconciliation_rereads_it() {
    let root = temporary();
    let (service, music) = open(root.path());
    audio(&music.join("song.flac"));
    service.dispatch("library.scan", json!({})).unwrap();
    let mut records = service.store.media().unwrap();
    let original = records[0].title.clone();
    records[0].title = "Cached title".into();
    service
        .store
        .update_index(
            &mumedia_library::models::ScanResult {
                items: records,
                ..Default::default()
            },
            &[paths::display(&music)],
        )
        .unwrap();
    service
        .dispatch("library.reconcile", json!({"full":true}))
        .unwrap();
    assert_eq!(service.store.media().unwrap()[0].title, "Cached title");
    service
        .dispatch("library.reconcile", json!({"full":true,"force":true}))
        .unwrap();
    assert_eq!(service.store.media().unwrap()[0].title, original);
}

#[test]
#[cfg(windows)]
fn exclusive_locks_preserve_tags_and_request_a_retry() {
    use std::os::windows::fs::OpenOptionsExt;
    let root = temporary();
    let (service, music) = open(root.path());
    let file = music.join("song.flac");
    audio(&file);
    service.dispatch("library.scan", json!({})).unwrap();
    let before = service.store.media().unwrap();
    let lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&file)
        .unwrap();
    let result = reconcile(&service, &[&file]);
    assert_eq!(result["retryPaths"], json!([file]));
    assert_eq!(service.store.media().unwrap(), before);
    drop(lock);
    assert!(
        reconcile(&service, &[&file])["retryPaths"]
            .as_array()
            .unwrap()
            .is_empty()
    );
}
