use mumedia_library::{file_edit, reverse_patch, service::Service};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn temporary() -> tempfile::TempDir {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join("test-data");
    fs::create_dir_all(&root).unwrap();
    tempfile::Builder::new()
        .prefix("tags-")
        .tempdir_in(root)
        .unwrap()
}
fn fixture(extension: &str) -> (tempfile::TempDir, Service, PathBuf, String, Vec<u8>) {
    let root = temporary();
    let music = root.path().join("music");
    fs::create_dir(&music).unwrap();
    let source = music.join(format!("song.{extension}"));
    let fixture_kind = if extension == "mp4" { "video" } else { "track" };
    let original = fs::read(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../test/fixtures")
            .join(format!("tagged-{fixture_kind}.{extension}")),
    )
    .unwrap();
    fs::write(&source, &original).unwrap();
    let service = Service::open(&root.path().join("data")).unwrap();
    let result = service
        .dispatch("folders.add", json!({"folders":[music]}))
        .unwrap();
    let id = result["items"][0]["id"].as_str().unwrap().to_owned();
    (root, service, source, id, original)
}
fn read(service: &Service, id: &str) -> Value {
    service.dispatch("metadata.read", json!({"id":id})).unwrap()
}
fn save(service: &Service, id: &str, details: &Value, title: &str, undo: bool) -> Value {
    let mut tags = details["tags"].clone();
    tags["title"] = json!(title);
    service
        .dispatch(
            "metadata.save",
            json!({"id":id,"expectedSha256":details["sha256"],"tags":tags,"saveUndoPatch":undo}),
        )
        .unwrap()
}

#[test]
fn real_tag_edits_and_exact_binary_undo_work_across_supported_containers() {
    for extension in ["mp3", "flac", "m4a", "opus"] {
        let (_root, service, source, id, original) = fixture(extension);
        let before = read(&service, &id);
        assert_eq!(before["writable"], true, "{extension}");
        let result = save(
            &service,
            &id,
            &before,
            "Edited É & <title> with a longer tag",
            true,
        );
        assert_eq!(
            result["items"][0]["title"], "Edited É & <title> with a longer tag",
            "{extension}"
        );
        assert!(result["edit"]["undoPatch"]["id"].is_string());
        assert_ne!(fs::read(&source).unwrap(), original);
        let edited = read(&service, &id);
        assert_eq!(edited["undoPatches"].as_array().unwrap().len(), 1);
        service.dispatch("metadata.restore",json!({"id":id,"expectedSha256":edited["sha256"],"patchId":result["edit"]["undoPatch"]["id"]})).unwrap();
        assert_eq!(
            fs::read(&source).unwrap(),
            original,
            "restoration must match every original byte for {extension}"
        );
        assert_eq!(read(&service, &id)["tags"], before["tags"]);
    }
}

#[test]
fn video_tag_edits_preserve_music_fields_and_can_restore_exact_bytes() {
    let (_root, service, source, id, original) = fixture("mp4");
    let before = read(&service, &id);
    assert_eq!(before["writable"], true);
    assert_eq!(before["tags"]["title"], "Été & <night>");
    let result = service.dispatch("metadata.save", json!({
        "id":id,"expectedSha256":before["sha256"],"saveUndoPatch":true,
        "tags":{"title":"Video edit","artist":"Director","genre":"Documentary","year":2026,
                "comment":"A comment","description":"A longer description"}
    })).unwrap();
    let item = &result["items"][0];
    assert_eq!(item["kind"], "video");
    assert_eq!(item["title"], "Video edit");
    assert_eq!(item["tagging"]["status"], "current");
    for key in ["album", "albumArtist", "trackNumber", "discNumber"] {
        assert_eq!(item["tags"][key], before["tags"][key], "{key}");
    }
    let edited = read(&service, &id);
    assert_eq!(edited["tags"]["comment"], "A comment");
    assert_eq!(edited["tags"]["description"], "A longer description");
    assert_eq!(edited["tags"]["year"], 2026);
    assert_eq!(edited["managedReadOnly"], true);
    service.dispatch("metadata.restore", json!({
        "id":id,"expectedSha256":edited["sha256"],"patchId":edited["undoPatches"][0]["id"]
    })).unwrap();
    assert_eq!(fs::read(&source).unwrap(), original);
}

#[test]
fn patches_chain_and_wrong_versions_or_external_changes_are_refused() {
    let (_root, service, source, id, original) = fixture("flac");
    let a = read(&service, &id);
    let first = save(&service, &id, &a, "Version B", true);
    let b = read(&service, &id);
    let b_bytes = fs::read(&source).unwrap();
    let second = save(&service, &id, &b, "Version C", true);
    let c = read(&service, &id);
    let c_bytes = fs::read(&source).unwrap();
    assert!(service.dispatch("metadata.restore",json!({"id":id,"expectedSha256":c["sha256"],"patchId":first["edit"]["undoPatch"]["id"]})).is_err());
    assert_eq!(fs::read(&source).unwrap(), c_bytes);
    assert!(
        service
            .dispatch(
                "metadata.save",
                json!({"id":id,"expectedSha256":a["sha256"],"tags":a["tags"],"saveUndoPatch":true})
            )
            .is_err()
    );
    assert_eq!(fs::read(&source).unwrap(), c_bytes);
    service.dispatch("metadata.restore",json!({"id":id,"expectedSha256":c["sha256"],"patchId":second["edit"]["undoPatch"]["id"]})).unwrap();
    assert_eq!(fs::read(&source).unwrap(), b_bytes);
    let b = read(&service, &id);
    service.dispatch("metadata.restore",json!({"id":id,"expectedSha256":b["sha256"],"patchId":first["edit"]["undoPatch"]["id"]})).unwrap();
    assert_eq!(fs::read(&source).unwrap(), original);
}

#[test]
fn all_editable_fields_round_trip_and_unchanged_precise_dates_and_artwork_are_preserved() {
    use lofty::{
        config::WriteOptions,
        file::{AudioFile, TaggedFileExt},
        picture::{MimeType, Picture, PictureType},
        probe::Probe,
        tag::ItemKey,
    };
    let (_root, service, source, id, _) = fixture("flac");
    let image = include_bytes!("../../src/assets/mumedia.png");
    let mut tagged = Probe::open(&source).unwrap().read().unwrap();
    let tag = tagged.primary_tag_mut().unwrap();
    tag.insert_text(ItemKey::RecordingDate, "2004-05-06".into());
    tag.insert_text(ItemKey::Comment, "Preserve this unrelated field".into());
    tag.push_picture(
        Picture::unchecked(image.to_vec())
            .pic_type(PictureType::CoverFront)
            .mime_type(MimeType::Png)
            .build(),
    );
    tagged
        .save_to_path(&source, WriteOptions::default())
        .unwrap();
    let details = read(&service, &id);
    let mut tags = details["tags"].clone();
    for (key, value) in [
        ("title", "A title"),
        ("artist", "New artist"),
        ("album", "New album"),
        ("albumArtist", "New album artist"),
        ("genre", "Ambient"),
        ("vinylSide", "B"),
    ] {
        tags[key] = json!(value);
    }
    for (key, value) in [
        ("trackNumber", 3),
        ("trackTotal", 15),
        ("discNumber", 2),
        ("discTotal", 3),
    ] {
        tags[key] = json!(value);
    }
    service
        .dispatch(
            "metadata.save",
            json!({"id":id,"expectedSha256":details["sha256"],"tags":tags,"saveUndoPatch":true}),
        )
        .unwrap();
    let after = read(&service, &id);
    assert_eq!(after["tags"], tags);
    let tagged = Probe::open(&source).unwrap().read().unwrap();
    let tag = tagged.primary_tag().unwrap();
    assert_eq!(tag.get_string(ItemKey::RecordingDate), Some("2004-05-06"));
    assert_eq!(
        tag.get_string(ItemKey::Comment),
        Some("Preserve this unrelated field")
    );
    assert_eq!(tag.pictures()[0].data(), image);
    let mut cleared = after["tags"].clone();
    for key in [
        "title",
        "artist",
        "album",
        "albumArtist",
        "genre",
        "year",
        "trackTotal",
        "discNumber",
        "discTotal",
        "vinylSide",
    ] {
        cleared[key] = Value::Null;
    }
    service
        .dispatch(
            "metadata.save",
            json!({"id":id,"expectedSha256":after["sha256"],"tags":cleared,"saveUndoPatch":true}),
        )
        .unwrap();
    let tags = read(&service, &id)["tags"].clone();
    assert_eq!(tags, json!({"trackNumber":3}));
}

#[test]
fn corrupt_and_truncated_patches_do_not_change_the_edited_file() {
    let (root, service, source, id, _) = fixture("mp3");
    let first = save(&service, &id, &read(&service, &id), "Edited", true);
    let edited = read(&service, &id);
    let bytes = fs::read(&source).unwrap();
    let path = reverse_patch::patch_path(
        &root.path().join("data/tag-patches"),
        first["edit"]["undoPatch"]["id"].as_str().unwrap(),
    )
    .unwrap();
    let mut patch = fs::read(&path).unwrap();
    let end = patch.len() - 1;
    patch[end] ^= 1;
    fs::write(&path, &patch).unwrap();
    let params = json!({"id":id,"expectedSha256":edited["sha256"],"patchId":first["edit"]["undoPatch"]["id"]});
    assert!(
        service
            .dispatch("metadata.restore", params.clone())
            .is_err()
    );
    assert_eq!(fs::read(&source).unwrap(), bytes);
    fs::write(&path, &patch[..15]).unwrap();
    assert!(service.dispatch("metadata.restore", params).is_err());
    assert_eq!(fs::read(&source).unwrap(), bytes);
    assert!(reverse_patch::patch_path(root.path(), "../outside").is_err());
}

#[test]
fn no_op_edits_preserve_bytes_and_timestamp_and_undo_is_optional_and_persisted_as_a_preference() {
    let (_root, service, source, id, original) = fixture("flac");
    let before = read(&service, &id);
    let time = fs::metadata(&source).unwrap().modified().unwrap();
    let same = save(
        &service,
        &id,
        &before,
        before["tags"]["title"].as_str().unwrap(),
        true,
    );
    assert_eq!(same["edit"]["changed"], false);
    assert!(same["edit"]["undoPatch"].is_null());
    assert_eq!(fs::read(&source).unwrap(), original);
    assert_eq!(fs::metadata(&source).unwrap().modified().unwrap(), time);
    let result = save(&service, &id, &before, "No patch requested", false);
    assert!(result["edit"]["undoPatch"].is_null());
    assert!(
        read(&service, &id)["undoPatches"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    service
        .dispatch(
            "settings.set",
            json!({"key":"music_save_undo_patch","value":true}),
        )
        .unwrap();
    assert_eq!(read(&service, &id)["saveUndoPatch"], true);
}

#[test]
fn reverse_deltas_reuse_unchanged_binary_blocks_instead_of_storing_the_whole_file() {
    let root = temporary();
    let a = root.path().join("a.bin");
    let b = root.path().join("b.bin");
    let mut state = 17u32;
    let mut original = vec![0u8; 1024 * 1024];
    for byte in &mut original {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        *byte = state as u8;
    }
    let mut edited = b"a different sized header".to_vec();
    edited.extend_from_slice(&original[11..]);
    edited.extend_from_slice(b"new tail");
    fs::write(&a, &original).unwrap();
    fs::write(&b, &edited).unwrap();
    let directory = root.path().join("patches");
    let info = reverse_patch::create(&a, &b, &directory).unwrap();
    assert!(info.patch_bytes < original.len() as u64 / 10);
    let mut result = file_edit::temporary(&a).unwrap();
    reverse_patch::reconstruct(&b, &directory, &info.id, &mut result).unwrap();
    assert_eq!(fs::read(result.path()).unwrap(), original);
}

#[test]
#[cfg(windows)]
fn replacement_blocked_by_another_reader_leaves_the_original_untouched() {
    let (_root, service, source, id, original) = fixture("flac");
    let before = read(&service, &id);
    let _lock = file_edit::locked_read(&source).unwrap();
    let mut tags = before["tags"].clone();
    tags["title"] = json!("Blocked edit");
    assert!(
        service
            .dispatch(
                "metadata.save",
                json!({"id":id,"expectedSha256":before["sha256"],"tags":tags,"saveUndoPatch":true})
            )
            .is_err()
    );
    assert_eq!(fs::read(&source).unwrap(), original);
}
