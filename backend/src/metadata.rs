//! Embedded metadata is read locally; this module never writes to media files.
use crate::models::MediaTags;
use lofty::{
    config::ParseOptions,
    file::{AudioFile, FileType, TaggedFileExt},
    probe::Probe,
    tag::{Accessor, ItemKey},
};
use std::{collections::HashMap, path::Path, process::Command};

fn clean(value: &str) -> Option<String> {
    let text: String = value
        .chars()
        .filter(|c| !c.is_control())
        .take(2048)
        .collect();
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

// Accept explicit vinyl positions such as A1/B02; never guess a side from
// track count, duration, or a numeric track-number reset.
fn vinyl_position(value: &str) -> Option<(String, u32)> {
    let value = value.trim();
    let (letter, number) = value.split_at_checked(1)?;
    if !letter.as_bytes()[0].is_ascii_alphabetic()
        || number.is_empty()
        || !number.bytes().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    let number: u32 = number.parse().ok()?;
    (number > 0).then(|| (letter.to_ascii_uppercase(), number))
}

fn folder_side(file: &Path) -> Option<String> {
    let name = file.parent()?.file_name()?.to_str()?.to_ascii_uppercase();
    let side = name.strip_prefix("SIDE")?.trim_start_matches([' ', '-', '_']);
    (side.len() == 1 && side.as_bytes()[0].is_ascii_alphabetic()).then(|| side.to_owned())
}

fn folder_disc(file: &Path) -> Option<u32> {
    let name = file.parent()?.file_name()?.to_str()?.to_ascii_uppercase();
    let number = ["DISC", "DISK", "CD"].iter().find_map(|prefix| name.strip_prefix(prefix))?;
    number.trim_start_matches([' ', '-', '_']).parse::<u32>().ok().filter(|number| *number > 0)
}

pub fn read(file: &Path, music: bool) -> (MediaTags, Option<f64>) {
    let load = |properties| {
        Probe::open(file)?
            .options(
                ParseOptions::new()
                    .read_cover_art(false)
                    .read_properties(properties),
            )
            .guess_file_type()?
            .read()
    };
    // A damaged audio stream may still have useful tags. Unsupported files retain
    // the filename fallback and remain playable through libmpv.
    let Ok(tagged) = load(true).or_else(|_| load(false)) else {
        if !music {
            return probe_video(file, false).unwrap_or_default();
        }
        return (MediaTags {
            vinyl_side: music.then(|| folder_side(file)).flatten(),
            disc_number: music.then(|| folder_disc(file)).flatten(),
            ..MediaTags::default()
        }, None);
    };
    if !music && tagged.file_type() != FileType::Mp4 {
        return probe_video(file, false).unwrap_or_default();
    }
    let tags: Vec<_> = tagged
        .primary_tag()
        .into_iter()
        .chain(tagged.tags().iter())
        .collect();
    let text = |key: ItemKey| {
        tags.iter()
            .find_map(|tag| tag.get_string(key).and_then(clean))
    };
    let positive = |number: Option<u32>| number.filter(|value| *value > 0);
    let vinyl = music.then(|| text(ItemKey::TrackNumber).and_then(|value| vinyl_position(&value))).flatten();
    let metadata = MediaTags {
        title: text(ItemKey::TrackTitle),
        artist: text(ItemKey::TrackArtist),
        album: text(ItemKey::AlbumTitle),
        album_artist: text(ItemKey::AlbumArtist),
        genre: text(ItemKey::Genre),
        comment: (!music).then(|| text(ItemKey::Comment)).flatten(),
        description: (!music).then(|| text(ItemKey::Description)).flatten(),
        year: tags
            .iter()
            .find_map(|tag| tag.date())
            .map(|date| u32::from(date.year))
            .filter(|year| *year > 0),
        track_number: positive(tags.iter().find_map(|tag| tag.track())).or_else(|| vinyl.as_ref().map(|(_, number)| *number)),
        track_total: positive(tags.iter().find_map(|tag| tag.track_total())),
        disc_number: positive(tags.iter().find_map(|tag| tag.disk())).or_else(|| music.then(|| folder_disc(file)).flatten()),
        disc_total: positive(tags.iter().find_map(|tag| tag.disk_total())),
        vinyl_side: vinyl.map(|(side, _)| side).or_else(|| music.then(|| folder_side(file)).flatten()),
    };
    let duration = positive_duration(tagged.properties().duration().as_secs_f64());
    if !music && (duration.is_none() || metadata == MediaTags::default()) {
        if let Some((container_tags, container_duration)) = probe_video(file, false) {
            let tags = if metadata == MediaTags::default() { container_tags } else { metadata };
            return (tags, duration.or(container_duration));
        }
    }
    (metadata, duration)
}

fn positive_duration(seconds: f64) -> Option<f64> {
    (seconds.is_finite() && seconds > 0.0).then_some(seconds)
}

pub(crate) fn probe_video(file: &Path, matroska: bool) -> Option<(MediaTags, Option<f64>)> {
    // Only probe local files. Keep external playlist and network protocols out of the probe.
    let mut command = Command::new("ffprobe");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let output = command
        .args([
            "-v", "error", "-protocol_whitelist", "file", "-format_whitelist",
            "mov,matroska,webm,avi,asf,mpegts,mpeg,mpegvideo",
            "-show_entries", "format=duration,format_name:format_tags", "-of", "json", "-i",
        ])
        .arg(file)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let response: serde_json::Value = serde_json::from_slice(&output.stdout).ok()?;
    let format = response.get("format")?;
    if matroska && !format.get("format_name")?.as_str()?.split(',').any(|name| name == "matroska") {
        return None;
    }
    let tags: HashMap<_, _> = format.get("tags").and_then(|tags| tags.as_object())
        .into_iter().flatten().map(|(key, value)| (key.to_ascii_lowercase(), value)).collect();
    let text = |key| tags.get(key).and_then(|value| value.as_str()).and_then(clean);
    let year = text("date_released").or_else(|| text("date_release")).or_else(|| text("date")).or_else(|| text("year"))
        .and_then(|value| value.get(..4)?.parse::<u32>().ok()).filter(|year| *year > 0);
    let duration = format.get("duration").and_then(|value| value.as_str())
        .and_then(|value| value.parse().ok()).and_then(positive_duration);
    Some((MediaTags {
        title: text("title"),
        artist: text("artist"),
        album: text("album"),
        album_artist: text("album_artist"),
        genre: text("genre"),
        comment: text("comment"),
        description: text("description").or_else(|| text("synopsis")),
        year,
        ..MediaTags::default()
    }, duration))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sides_require_explicit_labels() {
        assert_eq!(vinyl_position("a02"), Some(("A".into(), 2)));
        for invalid in ["2", "A", "A0", "A-1", "A1/10", "AA1", "é1"] {
            assert_eq!(vinyl_position(invalid), None);
        }
        assert_eq!(folder_side(Path::new("Album/Side B/song.flac")), Some("B".into()));
        assert_eq!(folder_side(Path::new("Album/CD 2/song.flac")), None);
        assert_eq!(folder_disc(Path::new("Album/CD 2/song.flac")), Some(2));
        assert_eq!(folder_disc(Path::new("Album/Disc 0/song.flac")), None);
        assert_eq!(folder_disc(Path::new("Album/Side A/song.flac")), None);
    }
}
