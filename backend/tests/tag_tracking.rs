use mumedia_library::{
    file_edit,
    service::Service,
    tag_tracking::{ENGINE_REVISION, ENGINE_VERSION},
};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn fixture() -> (tempfile::TempDir, PathBuf, Service, String) {
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/test-data");
    fs::create_dir_all(&directory).unwrap();
    let root = tempfile::Builder::new()
        .prefix("tracking-")
        .tempdir_in(directory)
        .unwrap();
    let music = root.path().join("music");
    fs::create_dir(&music).unwrap();
    let source = music.join("track.flac");
    fs::copy(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures/tagged-track.flac"),
        &source,
    )
    .unwrap();
    let service = Service::open(&root.path().join("data")).unwrap();
    let result = service
        .dispatch("folders.add", json!({"folders":[music]}))
        .unwrap();
    let id = result["items"][0]["id"].as_str().unwrap().to_owned();
    (root, source, service, id)
}
fn read(service: &Service, id: &str) -> Value {
    service.dispatch("metadata.read", json!({"id":id})).unwrap()
}
fn save(service: &Service, id: &str, title: Option<&str>) -> Value {
    let before = read(service, id);
    let mut tags = before["tags"].clone();
    if let Some(title) = title {
        tags["title"] = json!(title);
    }
    service
        .dispatch(
            "metadata.save",
            json!({"id":id,"expectedSha256":before["sha256"],"tags":tags,"saveUndoPatch":true}),
        )
        .unwrap()
}

#[test]
fn saved_files_are_hash_stamped_protected_and_still_editable_after_reopening() {
    let (root, source, service, id) = fixture();
    assert_eq!(
        service.dispatch("library.get", json!({})).unwrap()["items"][0]["tagging"]["status"],
        "untracked"
    );
    let saved = save(&service, &id, Some("Reviewed title"));
    assert!(fs::metadata(&source).unwrap().permissions().readonly());
    let stamp = service.store.tag_stamp(&id).unwrap().unwrap();
    assert_eq!(stamp.engine_version, ENGINE_VERSION);
    assert_eq!(stamp.engine_revision, ENGINE_REVISION);
    assert_eq!(stamp.sha256, file_edit::hash_path(&source).unwrap());
    assert!(stamp.processed_at > 0);
    assert_eq!(saved["items"][0]["tagging"]["status"], "current");
    drop(service);
    let reopened = Service::open(&root.path().join("data")).unwrap();
    let details = read(&reopened, &id);
    assert_eq!(details["writable"], true);
    assert_eq!(details["managedReadOnly"], true);
    let next = save(&reopened, &id, Some("Second edit"));
    assert_eq!(next["items"][0]["title"], "Second edit");
    assert!(fs::metadata(&source).unwrap().permissions().readonly());
    let details = read(&reopened, &id);
    reopened.dispatch("metadata.restore",json!({"id":id,"expectedSha256":details["sha256"],"patchId":next["edit"]["undoPatch"]["id"]})).unwrap();
    assert_eq!(read(&reopened, &id)["tags"]["title"], "Reviewed title");
    assert!(fs::metadata(&source).unwrap().permissions().readonly());
    assert_eq!(
        reopened.store.tag_stamp(&id).unwrap().unwrap().sha256,
        file_edit::hash_path(&source).unwrap()
    );
}

#[test]
fn approving_an_old_engine_or_unprotected_file_changes_no_bytes_or_modification_time() {
    let (_root, source, service, id) = fixture();
    let original = fs::read(&source).unwrap();
    let modified = fs::metadata(&source).unwrap().modified().unwrap();
    save(&service, &id, None);
    let mut stamp = service.store.tag_stamp(&id).unwrap().unwrap();
    stamp.engine_revision = 1;
    stamp.engine_version = "0.1.0".into();
    service.store.save_tag_stamp(&id, &stamp).unwrap();
    assert_eq!(
        service.dispatch("library.get", json!({})).unwrap()["items"][0]["tagging"]["status"],
        "outdated"
    );
    let result = save(&service, &id, None);
    assert_eq!(result["edit"]["changed"], false);
    assert_eq!(result["items"][0]["tagging"]["status"], "current");
    assert_eq!(fs::read(&source).unwrap(), original);
    assert_eq!(fs::metadata(&source).unwrap().modified().unwrap(), modified);
    let mut permissions = fs::metadata(&source).unwrap().permissions();
    #[allow(clippy::permissions_set_readonly_false)]
    permissions.set_readonly(false);
    fs::set_permissions(&source, permissions).unwrap();
    assert_eq!(
        service.dispatch("library.get", json!({})).unwrap()["items"][0]["tagging"]["status"],
        "unprotected"
    );
    save(&service, &id, None);
    assert!(fs::metadata(&source).unwrap().permissions().readonly());
}

#[test]
fn independently_read_only_files_and_changed_protected_bytes_are_never_unlocked() {
    let (_root, source, service, id) = fixture();
    let mut permissions = fs::metadata(&source).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&source, permissions.clone()).unwrap();
    let details = read(&service, &id);
    assert_eq!(details["writable"], false);
    assert!(service.dispatch("metadata.save",json!({"id":id,"expectedSha256":details["sha256"],"tags":details["tags"],"saveUndoPatch":true})).is_err());
    assert!(service.store.tag_stamp(&id).unwrap().is_none());
    assert!(fs::metadata(&source).unwrap().permissions().readonly());
    #[allow(clippy::permissions_set_readonly_false)]
    permissions.set_readonly(false);
    fs::set_permissions(&source, permissions.clone()).unwrap();
    save(&service, &id, None);
    fs::set_permissions(&source, permissions.clone()).unwrap();
    let mut bytes = fs::read(&source).unwrap();
    bytes.push(0);
    fs::write(&source, &bytes).unwrap();
    permissions.set_readonly(true);
    fs::set_permissions(&source, permissions).unwrap();
    let details = read(&service, &id);
    assert_eq!(details["writable"], false);
    assert_eq!(details["managedReadOnly"], false);
    assert_eq!(
        service.dispatch("library.get", json!({})).unwrap()["items"][0]["tagging"]["status"],
        "changed"
    );
    assert!(service.dispatch("metadata.save",json!({"id":id,"expectedSha256":details["sha256"],"tags":details["tags"],"saveUndoPatch":true})).is_err());
    assert_eq!(fs::read(&source).unwrap(), bytes);
    assert!(fs::metadata(&source).unwrap().permissions().readonly());
}

#[test]
fn a_failed_protected_replacement_retains_the_old_stamp_and_read_only_flag() {
    let (_root, source, service, id) = fixture();
    save(&service, &id, None);
    let before = read(&service, &id);
    let bytes = fs::read(&source).unwrap();
    let mut tags = before["tags"].clone();
    tags["title"] = json!("Another title");
    #[cfg(windows)]
    let _lock = file_edit::locked_read(&source).unwrap();
    let expected = if cfg!(windows) {
        before["sha256"].clone()
    } else {
        json!("stale")
    };
    assert!(
        service
            .dispatch(
                "metadata.save",
                json!({"id":id,"expectedSha256":expected,"tags":tags,"saveUndoPatch":false})
            )
            .is_err()
    );
    assert_eq!(fs::read(&source).unwrap(), bytes);
    assert!(fs::metadata(&source).unwrap().permissions().readonly());
    assert_eq!(
        service.store.tag_stamp(&id).unwrap().unwrap().sha256,
        before["sha256"].as_str().unwrap()
    );
}

#[test]
fn v3_migration_adds_tracking_without_pretending_existing_files_were_processed() {
    let (root, _source, service, id) = fixture();
    service
        .dispatch("favorites.toggle", json!({"id":id}))
        .unwrap();
    drop(service);
    let db = rusqlite::Connection::open(root.path().join("data/library.sqlite")).unwrap();
    db.execute_batch("DROP TABLE tag_processing; PRAGMA user_version=3;")
        .unwrap();
    drop(db);
    let migrated = Service::open(&root.path().join("data")).unwrap();
    let result = migrated.dispatch("library.get", json!({})).unwrap();
    assert_eq!(result["state"]["favorites"], json!([id]));
    assert_eq!(result["items"][0]["tagging"]["status"], "untracked");
}
