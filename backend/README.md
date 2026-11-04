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

Read these in order:

1. src/backend.cjs starts the child process, assigns request IDs, and turns responses into JavaScript promises.
2. backend/src/main.rs reads one JSON request per line and writes a response.
3. backend/src/service.rs matches method names to typed operations.
4. backend/src/models.rs defines the values that cross the boundary.
5. backend/src/scanner.rs walks music/video folders and creates stable IDs.
6. backend/src/store.rs owns SQLite and its transactions.
7. backend/src/steam.rs imports Steam libraries, using the parser in keyvalues.rs.

paths.rs contains lexical path normalization and containment checks. schema.sql defines schema version 3. Store upgrades version 1/2 tables transactionally, adds tag/duration fields, and schedules one metadata scan. lib.rs exposes modules so integration tests can exercise the same code as the executable.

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

## Protocol

The process takes --data-dir <directory>. Only Electron's main process holds its stdin/stdout pipes. stdout contains protocol messages only; startup errors go to stderr.

Example request:

    {"id":1,"method":"favorites.toggle","params":{"id":"steam:42"}}

Successful responses have id, ok:true, and value. Failed operations have id, ok:false, and error. An ordinary operation error rejects that request; it does not crash the backend.

| Method | Parameters | Result |
| --- | --- | --- |
| library.get | none | Snapshot |
| library.scan | none | Scan, persist, then snapshot with warnings |
| folders.add | folders: string[] | Add folders and scan |
| folders.remove | folder: string | Remove a root and scan |
| favorites.toggle | id: string | Updated snapshot |
| playback.save | positions: map, dll: string | saved:true |
| settings.set | key, value: boolean or bounded integer, depending on key | Updated snapshot |
| steam.discover | none | Source path or null |
| steam.import | file: string | Updated snapshot with warnings |
| shutdown | none | closed:true, then exit |

Snapshots have protocolVersion:1, state, items, settings, and hasIndex. The writable boolean settings.set keys are developer_refresh_button and music_pad_track_numbers. music_media_break_ms accepts integer milliseconds from 0 through 120000; Electron defaults to 3000 when absent. Track-number padding defaults to enabled when its setting is absent. Steam source and migration/index markers are managed by the backend itself.

Requests are limited to 16 MiB. The adapter bounds buffered responses and times out a stalled operation after 120 seconds. A crash, malformed response, or timeout rejects pending requests and shows an app notice. It does not silently fall back to a different database implementation. Restart the app after fixing the cause.

On quit, Electron saves the current playback state, waits for shutdown, and then quits. Closing the parent's input also ends the Rust process. Scans and storage operations finish in request order; no renderer holds a database connection.

## Data compatibility

The database remains library.sqlite in the same data directory. Existing schema versions 1 and 2 upgrade transactionally to version 3; a newer version is rejected before schema changes. Old library.json is imported once and left unchanged. Malformed JSON reports an error and can be corrected before retrying.

Media IDs retain the previous 24-character SHA-256 prefix of the absolute path, lowercased on Windows. Steam IDs remain steam:<AppID>. Favorites and resume positions stay attached to those IDs. Files returning to the same path recover their saved state.

Unavailable folders keep cached media. Unreadable Steam libraries/manifests keep cached games marked unavailable. Readable locations drop entries whose files/manifests have disappeared. Removing a media folder changes the active library without deleting files or their saved favorites/resume records.

Playback saves update only positions and the libmpv selection. They cannot overwrite folder edits, favorites, or developer settings that changed while a scan was running. SQLite writes use transactions, foreign keys, a busy timeout, and WAL mode.

To back up the library, close the app and copy library.sqlite. Leave the JSON backup alone until you no longer need it.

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

metadata.rs now reads common tags through Lofty, skips embedded cover-art loading, and falls back to filenames for unsupported or damaged metadata. The media record includes tags and optional duration; SQLite stores these alongside the stable media ID. Music groups albums in the renderer using album/album artist and orders their tracks by disc/track number. Editing tags, relationships between works/versions, artwork, and folder watching remain future additions.

### Album artwork

Normal metadata scans still skip cover bytes. The artwork.embedded command accepts a known music item ID and uses artwork.rs to extract original embedded picture bytes on demand into the data-directory artwork cache. It never writes to the media file. The Electron artwork adapter prefers the largest suitable folder cover, using native image decoding to compare pixel dimensions, and calls this command only as a fallback. Cached original bytes and per-album source stamps survive restarts; a rescan invalidates the selection cache. The renderer receives an opaque mumedia-art URL rather than a filesystem path.
