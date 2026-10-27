# µmedia

A first Windows x64 desktop version of a music and video library. The interface and application logic are JavaScript; playback calls libmpv directly through Koffi. No Lua scripts.

Interface decisions are documented in [UI guidelines](UI_GUIDELINES.md).

## Open it

Double-click **Start µmedia.cmd**. Node.js 22.12 or later is required. JavaScript dependencies, Electron, and a libmpv DLL have already been downloaded in this working folder.

For a fresh source checkout:

1. Run `npm run setup` to install dependencies and the Electron runtime.
2. Put a Windows x64 libmpv DLL in native/, or choose it using **Settings → Developer → Choose libmpv**.
3. Run `npm start`, or double-click **Start µmedia.cmd**.

The launcher saves your media index, folder list, favorites, resume positions, and libmpv selection in **data/library.sqlite** beside the app, using Electron's built-in SQLite support. Running npm start directly uses Electron's standard application-data location, unless REEL_DATA_DIR is set.

On the first launch after this update, µmedia imports data/library.json automatically and leaves that file unchanged as a backup. The import runs only once. After the first scan, startup loads the saved index directly; use **Rescan** after files change. A temporarily unavailable drive or folder retains its cached entries, favorites, and resume positions. Removing a folder removes its entries from the active library without deleting files. To back up the current library, close µmedia and copy library.sqlite.

## First use

- Click **Add folders** and choose one or more folders. Subfolders are scanned.
- Browse Everything, Music, Videos, or Favorites. Search by filename, folder, or format.
- Click a tile to play. The current filtered collection becomes the queue.
- Clicking a video starts fullscreen playback through the vignette transition. Music plays with the playback window hidden.
- The bottom bar provides pause, previous/next, seeking, volume, subtitle/audio track cycling, fullscreen, and a queue.
- Closing the video window hides it and pauses playback. Reopen it with the playback-window button.
- Rescan after files change on disk. Removing a folder from the library keeps the files on disk.

Library-window shortcuts: Space for play/pause, left/right arrows to seek ten seconds, and F11 for video fullscreen. Shortcuts are ignored while typing or focusing a control. Native video-window keyboard routing can vary; the main-window fullscreen button remains available.

Indexed extensions: MP3, FLAC, M4A, AAC, OGG, OPUS, WAV, WMA, AIFF, ALAC, MP4, MKV, WEBM, AVI, MOV, M4V, WMV, TS, MTS, MPEG, MPG. Codec support depends on libmpv.

## Games and Steam import

The **Games** category reads your installed Steam applications from Steam’s libraryfolders.vdf and the appmanifest_*.acf files inside each listed library’s steamapps folder. On Windows it detects Steam through its registry path or the standard installation folders. Startup imports automatically; **Import Steam** and **Rescan** refresh the records. **Choose Steam…** selects a different libraryfolders.vdf for a custom or portable Steam installation.

Games appear in Everything, Games, and Favorites, with search, installation status, and reported disk size. Click an available game to launch it through Steam. Games are excluded from the music/video queue. Stable Steam AppIDs merge duplicate copies across drives, preferring an available installation. The importer reads Steam metadata without changing it and caches results in SQLite. Unreadable libraries or malformed manifests retain their cached entries, marked unavailable until a successful rescan. Readable libraries drop entries whose manifests have been removed.

This imports locally recorded Steam installations, including any tools or software represented by appmanifests. It does not fetch your account’s uninstalled games, artwork, or store metadata.

## Settings

Open **Settings** at the bottom of the sidebar. Under **Library**, **Add folders** connects media folders and **Rescan library** refreshes the index. Under **Developer**, **Choose libmpv** selects a custom DLL and **Developer canvas** opens the transparent drawing window, and **Open developer tools** opens the library’s Chromium developer tools in a separate window; the bundled library is detected automatically. Playback status is shown in both Settings and the sidebar. Close Settings with its close button or Escape.



Enable **Settings → Developer → Show refresh button** to display **Refresh app** in the library header. It reloads HTML, CSS, and renderer JavaScript from disk without using the cache. Playback continues and the toggle is saved across restarts. Changes to the main process or preload still require restarting the app.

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

### Games

- Mod support and automatic installation of mod lists.
- Minecraft and custom game launching / modding...including lichess by default
- rank showcase and gamerscore

## Social
- Synchonized video and music playback
- hmm maybe steam for parties

## Current scope

This version uses filenames and folder names as library information. Artwork is a visual placeholder. Album/artist tags, thumbnails, editable saved playlists, automatic folder watching, installer packaging, and video embedded in the library window are future work. The queue is session-only; favorites and resume positions persist.

## Validation

Run `npm test` and `npm run check`. Thirty-five automated tests cover persistence, migration, indexing, Steam import, interface behavior, fullscreen transitions, and scaling. SQLite checks include one-time JSON import, unchanged backups, reopening saved data, offline folders, returning files, transaction rollback, and schema-version protection. A two-launch Electron check verified migration and cached media startup without scanning. A separate two-launch Electron check imported 55 real Steam entries, rendered the Games view, preserved favorites, verified the Steam launch URL without launching a game, rejected game IDs from the libmpv queue, and deduplicated rescans.

Desktop integration checks cover folder import, search, audio/video playback, pause, seek, volume, previous/next, resume positions, and automatic queue advance. Video was visually verified in the actual playback window after the black-screen fix, including after resize, fullscreen, hide, and reopen. The desktop verification used normal Electron sandbox settings. Test media were generated WAV and MP4 files.

The black-screen fix gives libmpv a dedicated native Windows child surface, keeps that surface above Electron's content, resizes it with the playback window, and shows its parent before loading video. Audio-only files do not initialize a hidden video output.

If you had the previous version open, quit µmedia using its main library window and restart it to load the updated player.

## Source layout

- src/main.cjs: desktop windows, library operations, persistence, and queue
- src/mpv.cjs: libmpv C API bindings
- src/video-surface.cjs: native Windows video surface and resize handling
- src/library.cjs: folder scanning and media identification
- src/database.cjs: SQLite schema, cached media and games, saved state, and one-time JSON migration
- src/steam.cjs: KeyValues parsing, Steam detection, library and appmanifest import
- src/preload.cjs: interface-to-desktop bridge
- src/index.html, src/style.css, src/renderer.js: interface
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
