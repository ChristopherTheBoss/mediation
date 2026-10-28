# Media metadata fixtures

These tiny synthetic files were generated locally with FFmpeg from a 440 Hz sine wave (1.25 seconds). tagged-video.mp4 adds a solid blue 64×64 image. They contain no downloaded music or artwork.

The MP3, FLAC, M4A, Opus, and MP4 fixtures have:

- title: Été & <night>
- artist: Track Artist
- album: Shared Album
- album_artist: Album Artist
- track: 2/12
- disc: 1/2
- date: 2004
- genre: Electronic

They exercise ID3, Vorbis comments, MP4 atoms, Unicode, track/disc totals, durations, and safe text rendering. Files are generated once; the test suite does not require FFmpeg.

library-v2.sql is the frozen schema used by the previous JavaScript and Rust backend versions. It verifies migration from an actual older table layout, independently of the current schema.
