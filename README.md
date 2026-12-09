# µmediatopm

gl getting this to work it's in its AI slop phase still.
also transparent window is the main branch but I haven't merged them because idk something is still flawed. fullscreening the application is bjorked for reasons i forget. works good tho trust
please star this repo
like comment subscribe
recommended: avoid reading the below text or have an agent summarize it for you

ok I didn't want this to be public yet but the deadline is rapidly approaching and I am out of tokens and need to play GTA 6 fix also too lazy to share pix / ss / Ls

I asked chat for unlimited tokens bc suicidal maybe I should stream development so ppl can whiteness the creative process #000

debotated ham
          e

new project goal just dropped
mod connectivity into games. I was always disappointed that spotify isn't integrated into games better. Rocket League did a decent job I guess. but yeah it would be cool if music played through a music applicaiton so i could change the context like maybe I hear a song ingame and flow / have a greate xperience then I can export those vibes into reality.

mediation: meditation, media nation, medication, immediate gratification, immediation. A first Windows x64 desktop version of a music and video library. The interface and playback controls use JavaScript; the library backend uses Rust and SQLite. Playback calls libmpv directly through Koffi. No Lua scripts.

Interface decisions are documented in [UI guidelines](UI_GUIDELINES.md). Outstanding work and decisions are tracked in [issues.md](issues.md).

The library grid uses CSS Grid for layout and FLIP through element.animate() for resize transitions. Same-row movement takes 400 ms and retargets during continuous resizing. Covers crossing between rows fade out together in place, relocate while fully invisible, then fade back in by destination row from top to bottom. Each row starts its reveal 60 ms after the preceding affected row; the approximately 196 ms reveals overlap, and covers in the same row appear together. The first row completes at 400 ms, with lower rows taking the additional stagger time. Ordinary resize updates preserve each cover's opacity timeline rather than restarting its fade or postponing its arrival. Reduced-motion preferences apply layout immediately. Tune duration, rowStagger, and easing in src/grid-reflow.js; opening album track lists and navigating between views do not trigger resize animations. Further layout and timing work remains tracked in μ+017.

## Open it

Double-click **Start µmedia.cmd**. Node.js 22.12 or later is required. JavaScript dependencies, Electron, a libmpv DLL, and the compiled Rust backend are already available in this working folder.

For a fresh source checkout:

1. Install Rust 1.89 or newer and its C/C++ build tools (on Windows MSVC, the Visual Studio Build Tools C++ workload and Windows SDK). Run `npm run setup` to install JavaScript dependencies, Electron, and build the Rust backend.
2. Put a Windows x64 libmpv DLL in native/, or choose it using **Settings → Developer → Choose libmpv**.
3. Run `npm start`, or double-click **Start µmedia.cmd**.

The launcher saves your media index, folder list, favorites, resume positions, and libmpv selection in **data/library.sqlite** beside the app, using the Rust backend’s bundled SQLite. Running npm start directly uses Electron's standard application-data location, unless REEL_DATA_DIR is set.

The Rust backend opens existing SQLite libraries directly. On the first launch with an older JSON library, µmedia imports data/library.json automatically and leaves that file unchanged as a backup. The import runs only once. After the first scan, startup loads the saved index directly; use **Rescan** after files change. A temporarily unavailable drive or folder retains its cached entries, favorites, and resume positions. Removing a folder removes its entries from the active library without deleting files. To back up the current library, close µmedia and copy library.sqlite.

## Taskbar shortcut

Use **µmedia.lnk** in the project folder. Right-click it, choose **Show more options** if needed, then **Pin to taskbar**. It targets Electron directly, uses the same data/ library as Start µmedia.cmd, checks the Rust backend before opening, and starts without a command window. Startup failures point to data/startup.log.

Run **npm run icon** to render `src/assets/logo.html` into a transparent PNG and a multi-size Windows icon. Run **npm run shortcut** to export the icons and recreate the shortcut after moving the checkout. The shortcut uses the same application identity as the running windows, contains machine-specific absolute paths, and is ignored by Git.

## Rust backend

The library now runs in a separate Rust process. Electron keeps the interface, windows, playback queue, and libmpv bindings. Scanning, Steam import, favorites, settings, and SQLite storage belong to Rust. Existing data paths and media IDs are preserved.

Run `npm run build:backend` after editing Rust; `npm start` also rebuilds a missing or stale executable. Read the [backend guide](backend/README.md) for setup, a code-reading path, Rust concepts, the command protocol, and data compatibility.

## First use

- Click **Add folders** and choose one or more folders. Subfolders are scanned.
- Browse Everything, Music, Videos, or Favorites. Search by filename, folder, or format.
- Album covers prefer suitable cover/front/folder images in the album directory (and an album parent for disc folders), choosing the largest pixel dimensions. Embedded front covers are the fallback. Original bytes are cached once per album under data/artwork and reused across tracks and restarts; Rescan checks for changed artwork. Album headers load artwork near the visible area, and the current track reuses the same cover.
- Click a tile to play. The current filtered collection becomes the queue.
- **Settings → Theme → Current cover palettes** previews Auto Palette's Default, Light and Dark selections for the current album cover, including selectable CSS OKLCH values (four decimals for lightness/chroma, two for hue). Rust extracts them on a dedicated background thread and caches results per cover across album tracks and restarts. The preview helps evaluate future control colors without changing the application theme. See the [palette implementation notes](backend/README.md#cover-palettes).
- Clicking a video starts fullscreen playback through the vignette transition. Music plays with the playback window hidden.
- Pause captures the shared audio/video timestamp and slows playback linearly to 0.25× over 220 ms while fading audio out, then pauses and seeks back to that point. Resume rewinds by the area under the acceleration curve (137.5 ms at normal speed), then ramps from 0.25× to normal speed with a volume fade-in over 220 ms. Volume envelopes run natively through a temporary labeled FFmpeg afade filter in libmpv, with a cubic curve: fast attenuation on Pause and a late rise on Resume. The graph uses fix-pts=yes to keep its sample clock relative while preserving media timestamps; its duration is the integrated media distance of the speed ramp. JavaScript coordinates speed, seeking, and filter cleanup rather than writing the volume property on a timer. Pitch correction is disabled so pitch follows speed. Rewind timing is approximate because decoder frames and output buffers do not follow speed changes instantaneously. Audio buffering is reduced to 20 ms and resampler output chunks to 5 ms for responsiveness; device buffering can be larger. Near the beginning, the lead-in is clamped to the available audio/video. The volume slider stays at your chosen level. Pressing Play during fade-out cancels the pending pause; pressing Pause during fade-in fades out from the current gain. Nonseekable streams fade without rewinding.
- The full-width playhead interpolates actual engine updates on animation frames without 0.1-second rounding. Pause, track changes, and seeks update immediately; scrubbing takes priority over playback updates.
- Switching media saves the outgoing playback position. A song reached automatically because the previous item ended starts from the beginning, ignoring its bookmark; explicit selection can resume it, and an explicitly supplied cue position takes precedence. Song bookmarks have a 24-hour lifetime; repeated saves of an unchanged paused position do not extend it.
- The bottom bar provides pause, previous/next, seeking, volume, subtitle/audio track cycling, fullscreen, and a queue.
- Closing the video window hides it and pauses playback. Reopen it with the playback-window button.
- Rescan after files change on disk. Removing a folder from the library keeps the files on disk.

Library-window shortcuts: Space for play/pause, left/right arrows to seek ten seconds, and F11 for video fullscreen. Shortcuts are ignored while typing or focusing a control. Native video-window keyboard routing can vary; the main-window fullscreen button remains available.

Indexed extensions: MP3, FLAC, M4A, AAC, OGG, OPUS, WAV, WMA, AIFF, ALAC, MP4, MKV, WEBM, AVI, MOV, M4V, WMV, TS, MTS, MPEG, MPG. Codec support depends on libmpv.

## Automatic library updates

On Windows, saved music/video folders are monitored recursively through Win32 `ReadDirectoryChangesW` in the Rust backend. New files, removals, renames, tag edits, and album-art changes update the library automatically. Changes settle for 500 ms, with a 2-second maximum batching delay; ordinary updates reconcile the affected paths instead of walking the whole library. Playback, favorites, and resume positions are preserved.

Parent watches catch library-root removal/recreation. Offline folders retain cached entries and are retried every 5 seconds until monitoring can resume. Temporarily locked files retain their metadata and receive up to three retries. Startup catches changes made while the app was closed; notification overflow forces a full reconciliation. App data/cache writes are excluded to prevent update loops. **Settings → Library → Rescan library** remains available for a forced rescan. This currently monitors media folders, not Steam manifests.

## Play/pause animation

The main transport icon uses two touching SVG paths and a local Anime.js timeline: triangle → overlapping bar → separated pause bars. The nose retreats as the left-edge corners open outward, redistributing the triangle’s area into the bar while the contour translates right. Pausing reverses the sequence. Actual playback changes the icon; repeated progress updates do not restart it. Toggling again mid-animation reverses from the displayed shape. Reduced-motion preferences switch directly to the destination icon.

Tune the base durations and easings in PLAY_PAUSE_MOTION at the top of src/play-pause.js (222.5 ms redistribution, 222.5 ms separation, with 25 ms of overlap: 420 ms total). Separation starts at 197.5 ms, before redistribution finishes at 222.5 ms. The two progress values contribute independent vertex displacements so neither phase cuts the other off. Tip retreat, bar growth, and rightward translation share progress so redistribution preserves the filled area; separation adds its own movement during the overlap. The button is at its normal 36 px size. Each bar/eye is scaled to 88% in width and height around its own center, preserving center spacing; tune PLAY_PAUSE_EYE_SCALE in src/play-pause.js. Both inspection multipliers default to 1. To inspect the motion, set PLAY_PAUSE_TIME_SCALE to 10 for a 4.2-second transition and --play-pause-inspection-scale in src/style.css to 6 for a 216 px button. Geometry is defined in the same file. The duplicate corners begin on the left edge, then open while the tip moves inward. The intermediate silhouette keeps a pointed nose until it joins the growing bar. Anime.js is loaded from the installed local dependency; the interface works offline and keeps its existing content policy. Its MIT license is in licenses/animejs-LICENSE.txt. Refresh the interface to load these changes while playback continues.

While a track is playing, hold the right mouse button on the transport button to round the pause bars, lift them slightly, and spread them farther apart. The held face background fades to sunny yellow (#ffd84d) and returns to the normal accent on release. The cursor is hidden within the app while holding and restored on release. Release to return smoothly. Release outside the button, loss of focus, cancellation, or paused/ended playback clears the held pose. Seven shallow, concentric rainbow smile arcs grow from their centers while held and retract on release. Red is outermost, followed by orange, yellow, green, blue, indigo, and violet. The arcs use a relaxed 88-degree span, 0.4-unit strokes at 0.41-unit radial spacing, and normalized dash patterns to reveal all seven evenly. This decoration uses a separate 255 ms reversible animation and honors reduced motion. Tune PLAY_PAUSE_HOLD in src/play-pause.js.

## Volume control

The volume control uses an SVG cone with a rounded right end and a circular handle that grows with volume. The handle's size stays the same on and off hover. A transparent native range input retains live dragging and keyboard control. The fill uses the complete cone path at 100%, independent of the handle's size. Geometry lives in `renderVolumeMeter()` in src/renderer.js; colors and focus styling live in src/style.css.

## Seek element

Music now generates a compact SVG waveform on demand using a separate Rust worker. Amplitude data and SVGs are cached under the application's `waveforms` folder; playback ticks and pause/play toggles reuse the same geometry. Missing or unsupported audio retains the simple seek bar. The planned fixed-time-scale magnifying bubble is recorded in [waveform-design.md](waveform-design.md); it is not part of this first generation pass. See [the backend notes](backend/README.md) for extraction details and standalone SVG export.

The player uses an empty `<media-seek id="seek" min="0" max="1" step="any" value="0" aria-label="Playback position"></media-seek>`. Its open Shadow DOM supplies default track, progress, and playhead visuals. Style their permanent containers using `media-seek::part(track)`, `media-seek::part(progress)`, and `media-seek::part(playhead)`. Default appearance and hover motion live in src/media-seek.css; the player placement stays in src/style.css under #seek.

Optional direct children `<seek-track>`, `<seek-progress>`, and `<seek-playhead>` automatically enter the matching slots and replace only that default appearance. The part containers remain available to the same selectors. Supplied children can also be styled with ordinary page CSS. Removing a child restores its default. Use `display: none` on a part to omit that visual. Custom content inherits `--seek-fraction` (0–1), `--seek-position` (percentage), and `--seek-offset` (pixels) from its container.

The component provides value/valueAsNumber, min, max, step, disabled, focus(), blur(), and cancel(). Programmatic value changes are quiet. Pointer and native keyboard input emit input/change events from the host; canceled drags emit seekcancel and restore the starting value. A transparent native range supplies keyboard controls and accessibility while the visible parts use ordinary CSS. The renderer keeps its existing engine-timestamp interpolation, gives scrubbing priority, and cancels a drag when the current media changes. Production markup intentionally contains no explicit visual children.

## Music tags and albums

Rust reads embedded title, artist, album, album artist, genre, year, track/disc numbers and totals, and available audio duration. MP3/ID3, FLAC, M4A/MP4, and Ogg/Opus are supported through Lofty, with best-effort reads for other supported containers. MP4 video tags are also read. Unsupported, missing, or damaged metadata falls back to filenames. Scanning never modifies media files; the manual tag editor writes only when you save.

Open **Music** to browse an album-cover grid. Left-click a cover to play its album when nothing is playing (including when playback is paused). A single click leaves active playback uninterrupted; double-click a different album or media item to switch to it. Quickly right-click a cover to open its tracks; hold right-click for 340 ms to open an actions menu with an 1,200 ms fade-in (also accessible with Shift+F10 or the Context Menu key). **All albums** returns to your browsing position. The currently playing album is outlined in the grid. Scrolling and scrollbar feedback stay native. The centered-cover and scroll-displacement experiment is commented out while we refine the regular grid; its controller remains in src/album-anchor.js for later work.

Album title plus album artist (falling back to track artist) identifies a tagged album. Disc and track numbers control playback order. Untagged music is grouped by its full folder path, so unrelated folders with the same name stay separate. Album-cover playback queues the visible tracks in that group; initiating a track queues that album from the selected track (single-click when idle or paused, double-click to switch during active playback). Search includes artist, album, genre, year, and path. Favorites remain attached to individual tracks. Everything, Videos, and Games keep the existing tile layout. Tune grid and cover styling in src/style.css.

Schema version 3 adds cached tags and durations. Existing libraries upgrade automatically and run one scan to fill metadata, preserving file IDs, favorites, settings, and resume positions. Later launches load the tagged index directly. Windows folder monitoring picks up changes from other tag editors; **Rescan library** remains available. **Settings → Music → Pad track numbers with zeros** switches leading-zero padding on or off immediately. It is enabled by default and saved across restarts.

### Manual tag editing and exact undo

Right-click a track in an album's track list, or a music tile in Everything/Favorites, to edit its embedded tags. The held right-click menu also offers **Edit tags…**. Editable fields include title, artist, album, album artist, genre, year, track/disc numbers and totals, and vinyl side. Saving updates album grouping immediately. These are changes to the audio file, not library-only overrides; unsupported or independently read-only files cannot be saved. A file held open by a player may need to be released before replacement can succeed.

Hold right-click on an album → **Edit album tags** to open its tracks together in the batch editor. This includes the full album even when search hides some tracks, with every field starting on Keep. The action is also available through Shift+F10 or the Context Menu key on the album cover.

After opening an action menu with a right-button hold, keep holding, move onto an enabled item, and release to activate it. Releasing outside an enabled item leaves the menu open for ordinary clicking or keyboard selection.

The tag editors display **Embedded album art** independently of folder covers. One track loads its embedded pictures automatically. For multiple selected tracks, click **Analyze**: identical image bytes produce one preview with resolution, one image's size, and the combined size in parentheses. Differing artwork is marked TBD. Inspection never changes the media files. Restart the app to load the new inspection commands.

Version **0.2.0** records the engine version, processing time, and resulting file SHA-256 in SQLite and makes successfully saved files read-only. µmedia can edit its own protected files after checking their complete hash, then re-locks them. Approving unchanged tags records the stamp and protection without rewriting the file bytes. No app-specific stamp is embedded in the audio; that can change with a future MKA/custom-container design.

Untracked files and files using an older engine automatically open the batch review workflow. Files changed externally or missing read-only protection also qualify. **Settings → Music → Review pending tags** reopens review; **Batch edit music** opens all music for selection. Select files, then choose **Keep**, **Set**, or **Clear** for each field. Keep preserves each track's own value. Press **Save selected and protect** to apply; opening or dismissing the workflow never modifies files. Batches report individual failures, retain failed selections for retry, and support stopping after the current file. Dismissed candidates do not repeatedly reopen during the same page session.

Enable **Save an undo patch** before saving to retain a binary reverse delta. The editor reconstructs and compares every original byte before committing the edit. **Settings → Music → Save undo patches by default** remembers your preference; it starts disabled. Reopen the editor and choose **Restore original bytes** to undo a matching edit. Multiple edits are undone newest first. Changed files and corrupted patches are refused. Without a saved patch, changing tags back does not promise the original binary layout.

Patches are stored in **tag-patches/** beside library.sqlite; **Open patch folder** reveals them. Keep this folder when backing up undo history. Patches require the exact edited file, may be large, and are not independent file backups. See [metadata-engine.md](metadata-engine.md) for verification, storage, and format details. Restart the app to load the new backend/preload commands; a renderer refresh alone is insufficient.

Music playback waits **3 seconds** when the queue naturally advances to another side or disc of the same album. Change the duration in **Settings → Music → Pause between sides or discs** (0 disables it; up to 60 seconds). Press Play during the wait to continue immediately. Selecting a track, using Next/Previous, or stopping cancels the pending wait. Ordinary tracks on the same side/disc and changes to unrelated albums receive no extra delay. Disc boundaries use disc-number tags, falling back to explicitly named CD/Disc/Disk folders; vinyl sides use explicit A1/B1-style track-number tags or folders named Side A/Side B. Rescan existing music to read those labels. Tracks are ordered by disc, side, then track number, with side headings in the album track list. No side boundaries are inferred from track counts or durations. This feature changes main-process and Rust code, so restart the app to load it.

## Games and Steam import

The **Games** category reads your installed Steam applications from Steam’s libraryfolders.vdf and the appmanifest_*.acf files inside each listed library’s steamapps folder. On Windows it detects Steam through its registry path or the standard installation folders. Startup imports automatically; **Import Steam** and **Rescan** refresh the records. **Choose Steam…** selects a different libraryfolders.vdf for a custom or portable Steam installation.

Games appear in Everything, Games, and Favorites, with search, installation status, and reported disk size. Click an available game to launch it through Steam. Games are excluded from the music/video queue. Stable Steam AppIDs merge duplicate copies across drives, preferring an available installation. The importer reads Steam metadata without changing it and caches results in SQLite. Unreadable libraries or malformed manifests retain their cached entries, marked unavailable until a successful rescan. Readable libraries drop entries whose manifests have been removed.

This imports locally recorded Steam installations, including any tools or software represented by appmanifests. It does not fetch your account’s uninstalled games, artwork, or store metadata.

## Settings

Open **Settings** at the bottom of the sidebar. The **Donation** submenu has a project-support page, ready for donation options to be added. Under **Library**, **Add folders** connects media folders and **Rescan library** refreshes the index. Under **Developer**, **Choose libmpv** selects a custom DLL and **Developer canvas** opens the transparent drawing window, and **Open developer tools** opens the library’s Chromium developer tools in a separate window; the bundled library is detected automatically. Playback status is shown in both Settings and the sidebar. Close Settings with its close button or Escape.



Enable **Settings → Developer → Developer mode** to display **Refresh app** in the library header and enable **F12** to open or focus the existing detached DevTools. F12 works while typing or using Settings and keeps DevTools open when pressed in their frontend. This reuses the existing saved refresh-button preference. It reloads HTML, CSS, and renderer JavaScript from disk without using the cache. Playback continues and the toggle is saved across restarts. **Ctrl + right-click Refresh** saves playback positions, closes the backend workers, and restarts the entire app to load main-process/preload changes. The development launcher also prepares updated Rust binaries before reopening the library.

**Settings → Developer → Force sRGB** controls Chromium's display-color override. It defaults to enabled to preserve the current appearance; disabling it restores automatic display color management on the next app launch. The UI shows the active mode and whether a restart is pending. Toggling this setting does not interrupt playback or restart the app. It is saved in display-settings.json beside the library because the switch must be applied before Chromium startup, before the Rust settings are available. Reloading the interface alone cannot apply the new output mode.

## Interface color output

On Windows, Chromium’s interface output is explicitly set to sRGB to address app-wide differences between CSS colors and desktop color-picker readings. This is an app-only display-profile override; native libmpv playback has its own rendering path. A full quit and restart is required after changing this startup option. Renderer refresh only reloads the interface files. Confirm the result with the desktop color picker on the affected monitor.

## Window border accent

At startup, Windows’ default border/system accent is captured in defaultAccentColor. A separate borderAccentColor is calculated with 65% of the original HSV saturation and 70% of its brightness, then applied to the library and video-player borders. The original sampled color remains unchanged for the session. Tune BORDER_SATURATION and BORDER_BRIGHTNESS in src/window-accent.cjs. The sample is refreshed on every launch; it does not change Windows personalization or the app’s CSS accent. Hovering a native resize edge or corner continuously for 150 ms temporarily restores the original accent; leaving it restores the muted border unless a resize is active. Windows’ sizing lifecycle holds the highlight throughout an actual resize, even if the pointer drifts off the edge; release or cancellation returns to normal hover behavior. Border color changes animate over 250 ms and reverse smoothly from the current displayed color. This applies to the library and video player, is suppressed while maximized or fullscreen, and queries Windows’ actual hit-test result at the pointer position rather than a guessed pixel margin or forwarded mouse messages. The pointer is checked every 50 ms while the window is visible, focused, and resizable; native window ownership checks prevent highlights through another window. If the system color cannot be read, the existing native border is retained.

## Windows

The library and video player use frameless windows with no native titlebar. Drag the library by the empty strip along its top edge. Minimize, maximize/restore, and close buttons are in the upper-right corner. The video player retains F11/Escape fullscreen controls and the library’s playback controls; Alt+F4 hides and pauses the playback window. Fullscreen scaling still restores its saved window size and position.

Validation: all 26 automated tests pass. Live Electron/libmpv checks verified the integrated window controls, removal of both native titlebars, initial fullscreen playback, live scaling in both directions, window-position restoration, and preserved pause state.

## Developer canvas

Open **Settings → Developer → Developer canvas** to open an HTML canvas in a transparent, borderless window covering the library's monitor. On Windows this uses the full display bounds rather than native fullscreen/maximize, preserving transparency.

The canvas is initially empty and transparent. Drag to draw, adjust brush opacity, choose **Clear canvas**, and press **Escape** or **Close** to return to the library. Repeated activation reuses the open canvas. Drawing is temporary and is discarded when the canvas closes. While open, the canvas receives pointer input; close it to interact with windows underneath.

The canvas backing buffer scales with the display's pixel ratio. Edit src/canvas.js for drawing behavior, src/canvas.css for the transparent page and toolbar, and src/developer-canvas.cjs for window behavior.

Verified on the desktop: full-monitor bounds, visible desktop transparency, partially transparent drawing, clearing to alpha zero, repeated activation, Escape, reopening, and Close.

## Fullscreen transition

Clicking a video in the library starts fullscreen playback automatically. µmedia runs the vignette to black, shows and loads the paused video under the cover, enters fullscreen, and runs a separate reveal animation. Clicking another library video repeats the transition even if the playback window is already fullscreen. Music retains background-audio playback.

The fullscreen control and F11 scale an already-playing video between windowed and fullscreen without replaying the vignette or pausing playback. Escape scales back to windowed mode.

Playback starts 500 ms into the reveal. The first part of the reveal shows the held video frame. Both gradient colors finish fully transparent; the window is removed after the reveal animation and playback cue complete.

The dim and reveal are independently defined in src/vignette.js. animateVignette() retains the current cover: a 750 ms inner-color/radius fade after a 250 ms delay, plus a 1000 ms outer-color fade. animateVignetteReveal() opens the center over 500 ms with ease-out and clears the edges over 1000 ms with ease-in-out. Edit each reveal track’s keyframes, delay, duration, and easing directly. The playback cue is in src/fullscreen-transition.js.

The cursor stays hidden over fullscreen video and is visible again in windowed playback. µmedia handles native host cursor messages because embedded mpv disables input on its child video window. The cursor is refreshed when the transition overlay is destroyed, including for a stationary mouse. This uses per-window cursor handling rather than a global cursor-hide counter. Windows GetCursorInfo checks verified hidden fullscreen, visible windowed mode, and hidden fullscreen again; the overlay window was confirmed destroyed after the animations.

F11 toggles fullscreen with a centered scale animation. Escape cancels initial vignette entry or scales back to windowed playback. Repeated entry requests share the transition. Closing/hiding video or quitting removes the overlay. Cancellation before playback starts restores the previous pause state when the same video remains visible.

The transition uses its own temporary window and shares animateVignette() with the developer preview. CSS in src/canvas.css retains the registered properties and gradient appearance. The reveal uses its own forward Web Animations tracks instead of reversing the cover or fading a flat black layer.

Validation: eleven automated tests pass. Live tile-click checks cover automatic fullscreen, preparing video only under black, playback around 500 ms into reveal, music without an overlay, video after music, and returning to windowed mode. Live Electron/libmpv checks verified the held frame, an independently timed center that clears while the edges still fade, transparent final gradient, playback around 500 ms into reveal, and cancellation with no late playback cue.

## Scaling during playback

Initial playback uses the vignette and delayed playback cue. Fullscreen changes during an existing video use a separate 360 ms ease-in-out scale of the live native video surface. The surface's center moves smoothly toward the display center while growing; exiting reverses this movement and restores the saved window size and position.

Playback and its pause state continue unchanged. These toggles create no overlay window. The black fullscreen background surrounds the video while it scales, and the desktop/window frame returns after the shrink finishes.

Tune SCALE_DURATION_MS and easeInOut in src/video-scale-transition.cjs. The native viewport is maintained by src/video-surface.cjs, which converts the animation coordinates to physical pixels for the current window.

Validation: fourteen automated tests pass. Live libmpv checks verified the initial vignette, no additional vignette during fullscreen toggles, intermediate native viewport sizes, movement from an off-center window toward the display center, exact saved-window restoration, uninterrupted playback, and preserved pause state.

## Project goals

Listener autonomy is a core motivation for µmedia. The founder is frustrated by the difficulty of finding supported streaming APIs that let paying subscribers listen through a player of their choice. That restriction can make listeners feel treated as passive consumers rather than people with agency over their own listening experience. µmedia should respect that agency through control over the library, interface, metadata, and playback, alongside convenient ways to support creators. This records a personal experience and product principle; availability of subscriber playback APIs needs checking service by service.

### Games

- Mod support and automatic installation of mod lists.
- Minecraft and custom game launching / modding...including lichess by default
- rank showcase and gamerscore

## Social
- Synchonized video and music playback
- hmm maybe steam for parties

## Current scope

Embedded metadata supplies track and album information, with filename/folder fallbacks. Artwork is a visual placeholder. Tag editing, embedded artwork, thumbnails, editable saved playlists, automatic folder watching, installer packaging, and video embedded in the library window are future work. The queue is session-only; favorites and resume positions persist. Song resume positions expire 24 hours after the position was last updated; an expired song starts from the beginning. Older song bookmarks without a save time also start fresh. Video resume positions do not expire.

## Validation

Run `npm test` and `npm run check`. Eighteen Rust tests and eighty-six JavaScript tests cover persistence, migration, indexing, Steam import, process communication, interface behavior, fullscreen transitions, and scaling. SQLite checks include one-time JSON import, unchanged backups, reopening saved data, offline folders, returning files, transaction rollback, and schema-version protection. A two-launch Electron check verified migration and cached media startup without scanning. A separate two-launch Electron check imported 55 real Steam entries, rendered the Games view, preserved favorites, verified the Steam launch URL without launching a game, rejected game IDs from the libmpv queue, and deduplicated rescans.

Desktop integration checks cover folder import, search, audio/video playback, pause, seek, volume, previous/next, resume positions, and automatic queue advance. Video was visually verified in the actual playback window after the black-screen fix, including after resize, fullscreen, hide, and reopen. The desktop verification used normal Electron sandbox settings. Test media were generated WAV and MP4 files.

The black-screen fix gives libmpv a dedicated native Windows child surface, keeps that surface above Electron's content, resizes it with the playback window, and shows its parent before loading video. Audio-only files do not initialize a hidden video output.

If you had the previous version open, quit µmedia using its main library window and restart it to load the updated player.

## Source layout

- src/main.cjs: desktop windows, library command routing, and playback queue
- src/backend.cjs: private process connection to the Rust library backend
- src/mpv.cjs: libmpv C API bindings
- src/video-surface.cjs: native Windows video surface and resize handling
- backend/src/scanner.rs: folder scanning and stable media identification
- backend/src/metadata.rs: embedded-tag and audio-duration reading through Lofty
- backend/src/tag_editor.rs, reverse_patch.rs, file_edit.rs: staged tag writes, verified binary undo, and file replacement
- src/tag-editor.js: manual tag editor and undo controls
- backend/src/store.rs and schema.sql: SQLite storage and one-time JSON migration
- backend/src/steam.rs and keyvalues.rs: Steam detection, library and appmanifest import
- backend/src/service.rs and main.rs: typed commands and JSON process protocol
- scripts/: Rust build and test helpers
- src/preload.cjs: interface-to-desktop bridge
- src/index.html, src/style.css, src/renderer.js: interface
- src/play-pause.js: staged SVG transport animation and timing
- src/developer-tools.cjs: developer-mode F12 handling and DevTools focus
- src/designer.html, src/designer.css, src/designer.js, src/designer.cjs: local Animation Designer workspace. The HTML, CSS, and JavaScript editors combine into a complete document in the right-column iframe, updating 150 ms after the last edit. Preview scripts run in a sandbox without access to the designer page. Open it from Settings → Developer → Animation Designer; an existing window is restored and focused. F5 or Ctrl+R reloads the designer, and F12 opens its developer tools.
- src/windows-shortcut.cjs and scripts/create-shortcut.cjs: Windows launcher, taskbar identity, icon export, and shortcut creation
- test/: automated checks

The renderer has Node integration disabled, context isolation and sandboxing enabled, a local-only content policy, and a fixed set of desktop operations. Playback paths are restricted to indexed items. Existing mpv configuration and scripts are disabled.

## Native build provenance

The local DLL is from the x86_64 development archive in [shinchiro's 20261021 release](https://github.com/shinchiro/mpv-winbuild-cmake/releases/tag/20261021), linked by [mpv's installation page](https://mpv.io/installation/).

Archive: mpv-dev-x86_64-20261021-git-e471496c56.7z

DLL SHA-256: 04E4D27DC385DC18DDD93FBE69C75E635B864F3C6EC53A9122DF54C2F7842F4A

Build recipes: https://github.com/shinchiro/mpv-winbuild-cmake/tree/1f8d2e7
mpv source: https://github.com/mpv-player/mpv/tree/e471496c56

This is a development project. Native build licensing and source obligations must be handled when preparing a redistributable release.

## Icon attribution

The Library navigation icon is Google’s [Material Symbols Rounded Grid View](https://fonts.google.com/icons?selected=Material+Symbols+Rounded:grid_view), with fill off, weight 300, grade 0, and optical size 24. The SVG is bundled inline and inherits the navigation color. Source: https://fonts.gstatic.com/s/i/short-term/release/materialsymbolsrounded/grid_view/wght300/24px.svg. Licensed under Apache 2.0; see licenses/material-symbols-LICENSE.txt.

## Interface fonts

Inter 4.1 is bundled locally in normal and italic variable WOFF2 files and is the default interface font. Settings → Developer → Interface font switches immediately between Inter and locally installed SF Pro, with Segoe UI/sans-serif fallback when SF Pro is unavailable. This developer preference is saved locally in the Electron profile and restored across interface refreshes and app launches. Font loading works offline and does not install fonts system-wide. Intentional Georgia/serif accents are retained. The fonts are unmodified from the official Inter release; provenance and hashes are in src/assets/fonts/README.md. The release's complete copyright notice and SIL Open Font License 1.1 are included in licenses/Inter-OFL.txt and must accompany distribution.

## Signature branding

Each interface refresh chooses one random SVG signature from the approved files in src/assets/signatures (42 of the 43 current assets; the Solami signature is excluded as illegible at interface size) and uses it in the sidebar. The previous selection is excluded when session storage is available. Original SVG assets remain unchanged; the display imports only path geometry, omits the white backdrop, uses the interface text color, and crops to the lettering bounds. The renderer asset list is in src/signatures.js; update BRAND_SIGNATURE_FILES when adding or removing signatures, and BRAND_SIGNATURE_EXCLUDED to reject a style without deleting its asset. Playback and library updates do not reroll the signature. Clicking the signature toggles normal (default) and rainbow coloring. The fixed-size button holds the cropped SVG mask. A separate ink layer inside the button expands once from 2 px to full height over 400 ms when the signature first appears, revealing the selected paint. At the same time, its unmasked frame focuses from 5 px blur to sharp, using the same duration, easing, and start time. SIGNATURE_ENTRANCE in src/signatures.js controls both animations. The ink has a white/text-color base with an OKLCH rainbow layer above it (currently lightness 0.8, chroma 0.14, longer hue path from 0 to 333 degrees). Later clicks only crossfade rainbow opacity over 400 ms; they never resize, retract, or restart the ink reveal. The gradient is defined before signature selection, and reduced motion skips both animations. A surrounding unmasked frame preserves keyboard focus visibility. The color preference is saved in local storage across page loads independently of the randomly chosen signature. The signature button also works with the keyboard.

The 🪄 app-control button defaults to toggling the current signature unloaded/loaded, replaying its entrance animation without rerolling or refetching it. Normal/rainbow selection is preserved. Settings → Developer → Magic wand action selects that behavior or No action; the choice persists in the local app profile. Signatures start loaded on a new page.
