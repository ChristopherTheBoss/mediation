# The Rust library backend

Electron still draws the interface, manages windows and the playback queue, and calls libmpv through Koffi. Rust owns the library: scanning folders, reading Steam metadata, SQLite storage, favorites, resume positions, and saved settings.

The boundary is deliberately small:

    renderer → preload → Electron main → private stdin/stdout → Rust → SQLite/files

No server, port, Lua runtime, or native Node addon is needed for the library. The renderer cannot issue SQL or read arbitrary files through this protocol. Games still launch through Electron's Steam URL handoff.

## Build and run

Use Rust 1.89 or newer and the C/C++ toolchain appropriate to its target. On Windows, the standard MSVC Rust installation needs the Visual Studio Build Tools C++ workload and Windows SDK. A GNU Rust installation needs a compatible MinGW C compiler. SQLite is compiled into the backend by rusqlite; no separate SQLite installation is needed.

From the project directory:

    npm run build:backend
    npm start

The first command builds with Cargo.lock and copies the executable to native/mumedia-library.exe. npm start also builds if the binary is missing or older than the source. The normal launcher uses the same check. A prebuilt executable can run without Rust installed; editing the backend requires rebuilding it.

This checkout was built with Rust 1.99.1 and a workspace-local GNU C toolchain. scripts/rust-toolchain.cjs detects that optional toolchain under ../../work; other checkouts use Cargo from the environment. CARGO can select another Cargo executable. No global Rust installation was changed.

For a packaged release, include native/mumedia-library.exe alongside the libmpv DLL. The executable and backend/target are generated files and are ignored by Git. Cargo.lock belongs in Git.

## Where to start reading

Waveforms use `waveform.generate` with an indexed music ID. Electron starts a separate, lazy Rust worker so decoding cannot block the library connection. Only one track is decoded at a time; rapid skips retain one active job and the latest waiting track. The interface ignores late results for older tracks. Unsupported audio leaves the ordinary seek bar available.

`src/waveform.rs` streams audio through Symphonia and uses audio-waveform's RMS/downsampling math plus audio-waveform-render's SVG renderer. It combines channel energy before reduction to avoid opposite-phase cancellation, normalizes once over the whole track, and stores 100 u8 amplitudes per second. A four-minute track uses 24,000 amplitude bytes plus a 48-byte header; these are uncompressed, lossy amplitude envelopes, not audio. The mirrored overview uses at most 2,048 points in a 2048 × 32 SVG. The interface stretches this overview to the rail and clips a colored copy for progress without regenerating geometry on playback ticks.

The `waveforms` directory beside SQLite contains a `.wave` amplitude file and a reusable `.svg` per source. Source path, byte length, modification timestamp, and extraction version invalidate the cache. Files are replaced through temporary files; truncated amplitude caches regenerate automatically. Originals are never rewritten. Long tracks retain only a small decoded packet, a 10 ms window, and the growing amplitude envelope; generation is bounded to tracks shorter than 24 hours. Current Symphonia codec coverage does not include Opus or WMA, so libmpv may play files that cannot yet produce a waveform.

For a standalone SVG export without opening Electron or a library database:

    cargo run --release --locked --manifest-path backend/Cargo.toml --example waveform -- "song.flac" "previews/song.svg"

The export example requires an unused `.svg` output filename and stores reusable amplitudes in `previews/waveform-cache`. Dependency notices are in [licenses](../licenses/waveform-dependencies.md). The magnifying-bubble design is bookmarked in [waveform-design.md](../waveform-design.md).

Read these in order:

1. src/backend.cjs starts the child process, assigns request IDs, and turns responses into JavaScript promises.
2. backend/src/main.rs reads one JSON request per line and writes a response.
3. backend/src/service.rs matches method names to typed operations.
4. backend/src/models.rs defines the values that cross the boundary.
5. backend/src/scanner.rs walks music/video folders and creates stable IDs.
6. backend/src/store.rs owns SQLite and its transactions.
7. backend/src/steam.rs imports Steam libraries, using the parser in keyvalues.rs.

paths.rs contains lexical path normalization and containment checks. schema.sql defines schema version 4. Store upgrades version 1/2 tables transactionally, adds tag/duration fields, and schedules one metadata scan. Version 3 upgrades add the tag_processing table without rewriting media or claiming old files were processed. lib.rs exposes modules so integration tests can exercise the same code as the executable.

Follow a favorite toggle as a first exercise: the renderer invokes library:favorite, Electron calls favorites.toggle, Service deserializes Favorite, and Store updates the favorites table inside a transaction. The resulting snapshot comes back through the same request ID.

## Rust ideas used here

- struct defines a named record; impl groups its associated functions and methods.
- String owns text. &str borrows text without copying it. &self borrows the current object.
- Vec<T> is a growable list; BTreeMap is a map with stable key order. Option<T> represents a value that may be absent.
- Result<T> represents success or failure. The ? operator returns an error to the caller immediately. context adds an explanation while preserving the underlying error.
- match handles alternatives explicitly: command names, file types, and successful or failed filesystem operations.
- #[derive(Serialize, Deserialize)] asks Serde to generate JSON conversion. camelCase annotations preserve the existing JavaScript interface.
- A SQLite transaction is a local value. commit saves it; if an operation fails, dropping it rolls back the transaction. Dropping the Store closes its connection.

The code uses ordinary functions and modules rather than an async runtime. Electron can submit concurrent requests; Rust processes them in order on one connection. A large scan can delay another library request, while the UI and libmpv continue running.

## Connection recovery and sleep

The primary `LibraryBackend` enables automatic reconnection. On a timeout or process failure, outstanding requests reject; the next request waits for the old process to exit, shares one replacement process with concurrent callers, validates its protocol, and publishes its current library snapshot. Request IDs continue increasing across reconnections so older snapshots cannot overwrite newer state. Late callbacks from the old process cannot invalidate its replacement. Failed commands are never automatically replayed because a write may already have reached disk before its response was lost.

The primary connection and the lazy waveform worker listen to Electron's [powerMonitor suspend/resume events](https://www.electronjs.org/docs/latest/api/power-monitor). Suspending pauses pending request timers, including requests submitted while suspended. Resuming restores their remaining timeout budget with at least five seconds for storage and queued pipe responses to settle. Genuine stalls still time out. Closing removes power listeners and prevents recovery from launching another process during shutdown.

Song selection and queue advancement report bookmark-save failures while continuing playback. Positions remain in memory for later saves; reconnecting does not recreate libmpv, seek, or interrupt the playing media. Main-process JavaScript changes require a full app restart, rather than a renderer reload.

## Native folder monitoring

The primary library process starts with `--watch-folders` on Windows. `src/watch.rs` owns a native `ReadDirectoryChangesWatcher` from notify, which calls Win32 `ReadDirectoryChangesW`; the waveform worker never starts another watcher. The native event thread does not access SQLite. Responses and background events share a mutex around complete JSON lines, so concurrent notifications cannot corrupt the request protocol.

Overlapping roots share recursive watches. Parent/nearest-existing-ancestor watches handle root removal, recreation, and intermediate-directory creation. Unavailable watches retry every five seconds; healthy trees are not polled. Adding/removing saved roots updates native subscriptions before replying. Watch cancellation completes before buffers and handles are released on shutdown. The application's own data directory is excluded to prevent SQLite/artwork/waveform writes from feeding back into scans.

Native events become `library.changed` notifications with paths, an overflow flag, and optional warning. The event channel is bounded; overflow at either the Win32 buffer or our channel requests a full reconciliation. Electron's `library-monitor.cjs` coalesces events for 500 ms with a 2-second maximum wait, serializes updates, retains events received during an update, and retries unreadable files up to three times at two-second intervals. An explicit Rescan still forces metadata reads; startup uses cached metadata when source size and modification time match, except when the index requires rebuilding.

`library.reconcile` validates changed paths against saved roots, scans only affected files/subtrees, and updates their presence inside one transaction. Offline roots and unreadable paths retain prior records. Non-media file changes are ignored except supported artwork. Directory scans reuse unchanged metadata. Renamed files keep the existing path-based ID policy: the new path receives a new ID, while old favorites/bookmarks remain stored under their previous IDs. Active playback is not restarted or sought, and its displayed metadata/cover remain available if the source leaves the index. Artwork replacements keep the old image visible until the new one loads.

The Windows dependency is pinned to **notify 9.0.0-rc.7**, whose Windows backend explicitly turns zero-byte/`ERROR_NOTIFY_ENUM_DIR` completions into rescan events; the older 8.2 backend does not do this. This is a prerelease dependency; review updates before changing the pin. Sources: [notify Windows backend](https://github.com/notify-rs/notify/blob/main/notify/src/windows.rs), [Microsoft ReadDirectoryChangesW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-readdirectorychangesw). Notices are in [licenses](../licenses/folder-monitoring-dependencies.md).

## Cover palettes

The Rust `auto-palette` library is pinned to 0.9.2. `cover_palette.rs` extracts up to eight swatches for the library's default selection (`find_swatches`) and its Light and Dark presets. The default selection balances prominence and color diversity without a light/dark theme preference. These are selections from the cover, rather than complete generated UI themes. A preset can contain fewer colors or none; selection errors such as an empty weight set are retained as notes while the other preset remains usable. Settings → Theme displays all three selections for evaluation, with selectable CSS OKLCH values and hex/RGB/CIELAB/population details on hover.

Electron resolves the same largest suitable folder cover or embedded fallback used by the album art. It sends that cached image's SHA-256 asset name to `palette.generate`. The primary Rust process sends this command to one dedicated OS thread through a bounded channel; decoding and extraction never borrow SQLite or block the request-reading thread. Existing stdout locking keeps background results and library responses from interleaving. The thread finishes outstanding work and joins at shutdown. Electron deduplicates matching covers, keeps only the latest waiting cover during rapid skips, and retains 64 recent results in memory. The interface ignores stale responses and keeps the palette when changing tracks within an album.

Results persist in `palettes/<cover-sha256>.json` beside the library. The content fingerprint shares results across the entire album (and identical covers); changing the artwork chooses a new cache entry. A version marker invalidates old extraction settings, and malformed cached JSON regenerates. Bump that marker when extraction, resizing, profile conversion, or dependency changes should replace existing colors. Source artwork is checked against its fingerprint and is never rewritten.

Analysis resizes the entire cover proportionally to at most 256 × 256 pixels, preserving its aspect ratio without cropping. Covers that already fit are not enlarged. For large square covers, this uses four times the pixels of the original 128 × 128 sample. Nearest-neighbor sampling retains original pixel colors rather than blending narrow accents with neighboring background pixels. Auto Palette’s K-means algorithm processes this sample, with its normal alpha filter excluding transparent pixels. K-means replaces SNIC because its region-growing merged the thin red marks in the supplied Lift Your Skinny Fists cover into the paper color. Both methods analyze the same sample size; no album-specific color rules or color boosting are applied. The preview reports both original and sample dimensions, labels resized covers explicitly, and shows the algorithm. The v6 cache marker invalidates earlier results so the sampling and clustering changes are applied. The `image` crate decodes PNG, JPEG, WebP, and BMP with size/allocation limits. Moxcms converts supported RGB/grayscale ICC profiles into sRGB before extraction; untagged RGB is explicitly interpreted as sRGB. Unsupported or malformed profiles produce an error rather than silently discarding the profile. This bounded sRGB analysis is not a wide-gamut palette pipeline. Original CIELAB and OKLCH swatch values are stored alongside RGB/hex values. OKLCH is derived directly from each original swatch before RGB/hex quantization, and its floating-point components are serialized without display rounding. The preview rounds lightness and chroma to four decimal places and hue to two for both the color chip and selectable CSS expression; the cached extraction values retain their original precision. Hex/RGB remains secondary hover information. Original artwork and the application's output color-profile preference are unchanged. Dependency notices are in [palette-dependencies.md](../licenses/palette-dependencies.md).

DevTools exposes `paletteTweaks.default`, `.light`, and `.dark` as arrays in displayed swatch order. Each row is `[OKLCH lightness, OKLCH chroma, hue in degrees, population fraction]`, derived from the original extracted OKLCH values without an RGB/HSL conversion. Lightness, chroma, and population are rounded to four decimal places; hue is rounded to two. These remain editable numbers, so DevTools may omit trailing zeros. Lightness and population range from 0 to 1 (`0.097` means 9.7% of sampled pixels); chroma is nonnegative and is not a normalized percentage. Hue can be edited from 0 to 360 degrees, with a full turn wrapping to zero. `paletteTweaks.columns` lists the row order.

```js
paletteTweaks.default[0] = [0.7, 0.15, 130.12, 0.097];
paletteTweaks.apply(); // Preview edits in Settings → Theme.
paletteTweaks.reset(); // Restore the extracted values.
```

These are temporary console edits: applying edits rounds the console rows to the same precision, and colors display as OKLCH with four decimal places for lightness/chroma and two for hue. Editing the population fraction changes its preview label, not clustering, ranking, or the actual pixel count. Switching albums or reloading clears edits; the cached extraction results are never modified. Older backend results without OKLCH retain their hex preview but require an application restart before console color editing is available.

## Protocol

The process takes --data-dir <directory> and optionally --watch-folders. Only Electron's main process holds its stdin/stdout pipes. stdout contains protocol messages only; startup errors go to stderr. Background events have `event` and `value` instead of a request ID.

Example request:

    {"id":1,"method":"favorites.toggle","params":{"id":"steam:42"}}

Successful responses have id, ok:true, and value. Failed operations have id, ok:false, and error. An ordinary operation error rejects that request; it does not crash the backend.

| Method | Parameters | Result |
| --- | --- | --- |
| library.get | none | Snapshot |
| library.scan | none | Scan, persist, then snapshot with warnings |
| library.reconcile | paths: string[], full?: boolean, force?: boolean | Reconcile changed paths (or the whole index), then snapshot with changed/artworkChanged/retryPaths |
| waveform.generate | id: string | Cached/generated amplitude overview SVG and duration |
| artwork.embedded | id: string | Cached embedded-art candidates |
| artwork.inspect | id: string | Strict embedded-image extraction for tag-editor analysis; fails on unreadable tags or image limits instead of silently skipping them |
| palette.generate | asset: lowercase SHA-256 of a cached album cover | Background-thread Default/Light/Dark swatches, source/sample dimensions, profile handling, extraction time, and cache status |
| metadata.read | id: string | Current file tags, SHA-256, writable/protection status, processing stamp, matching undo patches, and default undo preference |
| metadata.save | id, expectedSha256, tags: MediaTags, saveUndoPatch: boolean | Reconciled snapshot with edit.changed and edit.undoPatch |
| metadata.restore | id, expectedSha256, patchId | Reconciled snapshot after verified binary restoration |
| folders.add | folders: string[] | Add folders and scan |
| folders.remove | folder: string | Remove a root and scan |
| favorites.toggle | id: string | Updated snapshot |
| playback.save | positions: map, dll: string | saved:true |
| settings.set | key, value: boolean or bounded integer, depending on key | Updated snapshot |
| steam.discover | none | Source path or null |
| steam.import | file: string | Updated snapshot with warnings |
| shutdown | none | closed:true, then exit |

Snapshots have protocolVersion:1, state, items, settings, and hasIndex. The writable boolean settings.set keys are developer_refresh_button, music_pad_track_numbers, and music_save_undo_patch. music_media_break_ms accepts integer milliseconds from 0 through 60000; Electron defaults to 3000 when absent. Track-number padding defaults to enabled when its setting is absent; saving undo patches defaults to disabled. Steam source and migration/index markers are managed by the backend itself.

Requests are limited to 16 MiB. The adapter bounds buffered responses and times out a stalled operation after 120 seconds. A crash, malformed response, or timeout rejects pending requests and shows an app notice. It does not silently fall back to a different database implementation. Restart the app after fixing the cause.

Electron allows 10 minutes for metadata commands because hashing, staging, and reverse-patch verification can read the whole file several times. Metadata writes accept only indexed music IDs within saved roots, reject symlink descendants and stale expected hashes, and never accept arbitrary source paths from the renderer. The tag object uses the existing eleven optional camelCase MediaTags fields. Omitted/null fields mean blank values, so send the complete edited form rather than a partial field patch. The backend stages changes, verifies the requested fields, creates any requested reverse patch, and replaces the source before reconciling SQLite. See [metadata-engine.md](../metadata-engine.md).

Successful saves and restores store a current engine processing stamp and set the file read-only. A matching complete file hash authorizes later writes to µmedia-protected files; foreign read-only files are not unlocked. Snapshot music items include `tagging: {status, stamp, engineVersion}`. `stamp` contains engineVersion, engineRevision, sha256, processedAt, bytes, and modifiedNs (a string, preserving nanosecond precision). The batch UI reads each selected file and merges only explicitly selected changes into its current tags, then invokes metadata.save sequentially; it does not submit partial tags directly or promise a batch transaction.

On quit, Electron saves the current playback state, waits for shutdown, and then quits. Closing the parent's input also ends the Rust process. Scans and storage operations finish in request order; no renderer holds a database connection.

## Data compatibility

The database remains library.sqlite in the same data directory. Existing schema versions 1, 2, and 3 upgrade transactionally to version 4; a newer version is rejected before schema changes. Old library.json is imported once and left unchanged. Malformed JSON reports an error and can be corrected before retrying.

Media IDs retain the previous 24-character SHA-256 prefix of the absolute path, lowercased on Windows. Steam IDs remain steam:<AppID>. Favorites and resume positions stay attached to those IDs. Files returning to the same path recover their saved state.

Unavailable folders keep cached media. Unreadable Steam libraries/manifests keep cached games marked unavailable. Readable locations drop entries whose files/manifests have disappeared. Removing a media folder changes the active library without deleting files or their saved favorites/resume records.

Playback saves update only positions and the libmpv selection. They cannot overwrite folder edits, favorites, or developer settings that changed while a scan was running. SQLite writes use transactions, foreign keys, a busy timeout, and WAL mode.

To back up the library, close the app and copy library.sqlite. Include tag-patches/ to retain binary undo history; a patch still needs its matching edited media file. Leave the JSON backup alone until you no longer need it.

## Checks

    npm test
    npm run check

npm test runs Rust integration tests and then JavaScript tests against the compiled backend. It builds the native executable if needed. Rust tests cover migration, rollback, offline folders, path boundaries, Steam parsing, and deduplication. JavaScript tests exercise the real process protocol, JavaScript ID compatibility, reopening existing SQLite data, process failures, and the existing UI/playback behavior.

For additional Rust checks:

    cargo fmt --manifest-path backend/Cargo.toml --check
    cargo clippy --locked --manifest-path backend/Cargo.toml --all-targets -- -D warnings

Use the toolchain helper's environment if running these with this checkout's optional local toolchain.

Live Electron checks additionally verified initial migration, cached startup on a second launch, favorites/resume/settings persistence, folder changes, Steam launch handoff, interface reload, and libmpv music/video playback. The automated desktop harness used --no-sandbox and --disable-gpu because the restricted tool session could not start Chromium's sandbox. The shipped app keeps its renderer sandbox settings.

## Next additions

metadata.rs reads common tags through Lofty, skips embedded cover-art loading, and falls back to filenames for unsupported or damaged metadata. The media record includes tags and optional duration; SQLite stores these alongside the stable media ID. Music groups albums in the renderer using album/album artist and orders their tracks by disc/track number. Native Windows media-folder monitoring, on-demand artwork, single/batch manual tag editing, version/hash stamps, read-only protection, and optional verified reverse patches are implemented. Library-only overrides, relationships between works/versions, Steam-manifest watching, and native monitoring on other platforms remain future additions.

### Album artwork

Normal metadata scans still skip cover bytes. The artwork.embedded command accepts a known music item ID and uses artwork.rs to extract original embedded picture bytes on demand into the data-directory artwork cache. It never writes to the media file. The Electron artwork adapter prefers the largest suitable folder cover, using native image decoding to compare pixel dimensions, and calls this command only as a fallback. Cached original bytes and per-album source stamps survive restarts; a rescan invalidates the selection cache. The renderer receives an opaque mumedia-art URL rather than a filesystem path.
