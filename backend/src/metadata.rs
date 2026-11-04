//! Embedded metadata is read locally; this module never writes to media files.
use crate::models::MediaTags;
use lofty::{
    config::ParseOptions,
    file::{AudioFile, TaggedFileExt},
    probe::Probe,
    tag::{Accessor, ItemKey},
};
use std::path::Path;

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
    let Ok(tagged) = load(music).or_else(|_| load(false)) else {
        return (MediaTags {
            vinyl_side: music.then(|| folder_side(file)).flatten(),
            disc_number: music.then(|| folder_disc(file)).flatten(),
            ..MediaTags::default()
        }, None);
    };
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
    let duration = tagged.properties().duration().as_secs_f64();
    (
        metadata,
        (duration.is_finite() && duration > 0.0).then_some(duration),
    )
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
