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
        return (MediaTags::default(), None);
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
        track_number: positive(tags.iter().find_map(|tag| tag.track())),
        track_total: positive(tags.iter().find_map(|tag| tag.track_total())),
        disc_number: positive(tags.iter().find_map(|tag| tag.disk())),
        disc_total: positive(tags.iter().find_map(|tag| tag.disk_total())),
    };
    let duration = tagged.properties().duration().as_secs_f64();
    (
        metadata,
        (duration.is_finite() && duration > 0.0).then_some(duration),
    )
}
