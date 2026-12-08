# Upstream software issues

Limitations and proposed fixes in software µmedia depends on. Track local application work in [issues.md](issues.md) and development-tool concerns in [tooling-issues.md](tooling-issues.md). An entry here does not mean an external report has been filed.

## U001 — Event-driven hover and cursor styling in native draggable regions

- **Recorded:** 2026-11-05
- **Upstream:** Electron / Chromium, particularly native draggable regions on Windows.
- **Status:** Needs investigation; no upstream report filed. Application implementation is deferred under [μ+028](issues.md).
- **Limitation:** [Electron documents that draggable regions ignore pointer events](https://www.electronjs.org/docs/latest/tutorial/custom-window-interactions#custom-draggable-regions). The existing CSS `cursor: grab` also did not take effect over µmedia's native drag strip on Windows.
- **Desired support:** Hover enter/leave notifications and CSS cursor styling over `app-region: drag`, while retaining native window dragging, snapping, and resize hit testing. Hover effects should be event-driven without repeated cursor-position or native hit-test polling.
- **Application use case:** After 666 ms over `.window-drag`, show an open-hand grab cursor and animate `--color-top` toward the resting window-border color using `color-mix()` over 250 ms. Restore on leaving; brief crossings should cancel the delayed activation.
- **Rejected workaround:** The local experiment used 50 ms native hit-test polling, IPC, native cursor-message hooks, and a bundled grab cursor. Removed at the user's request because the machinery was disproportionate to the interaction. Do not reintroduce polling for this feature.
- **Next steps:** Prepare a minimal frameless Electron reproduction with pointer enter/leave logging and `cursor: grab`; compare drag and no-drag regions. Verify which behaviors are intentional limitations versus defects, check existing Electron/Chromium reports, and open or contribute to the appropriate upstream issue or feature request.

## U002 — Optional delay between mpv A–B loop passes

- **Recorded** 2026-11-08
- **Upstream** mpv / libmpv
- **Status** Local feature proposal. See [mpv issue #11654](https://github.com/mpv-player/mpv/issues/11654) for a related request about listening to subtitle lines.
- **Current behavior** When playback reaches B, mpv seeks back to A. The native controls set the endpoints and repeat count. [mpv manual](https://mpv.io/manual/stable/#options-ab-loop-a)
- **Desired behavior** Let callers set an optional wall-clock delay after B before the next pass starts. A zero delay gives the immediate repeat. Define how pause, seek, endpoint edits, and track changes interact with a pending repeat.
- **Use case** A brief silence gives listeners time to process or repeat a line while transcribing lyrics or practicing with subtitles.

## U003 — Support multiple `#` delimiters in URIs

- **Recorded** 2026-11-08
- **Upstream** URI and web URL standards
- **Status** Local proposal for investigation.
- **Current behavior** RFC 3986 defines a single fragment introduced by `#`. The WHATWG URL parser can retain later `#` characters inside that fragment. [RFC 3986 §3.5](https://www.rfc-editor.org/rfc/rfc3986#section-3.5) · [WHATWG URL fragment parsing](https://url.spec.whatwg.org/#fragment-state)
- **Desired support** Explore a standard way to give multiple `#` delimiters meaning in a URI, such as `resource#section#subsection`. Decide whether the parts should describe nested targets or separate selectors, and how to preserve existing links that use a later `#` as fragment text.
- **Use case** A deep link could name the UI components that should be active when it opens. For example, `track#lyrics#transcribe` could open the Lyrics panel with transcription mode active.

## U004 — Audible forward and reverse scrubbing in libmpv

- **Recorded** 2026-11-08
- **Upstream** mpv / libmpv
- **Status** Local feature proposal for investigation.
- **Use case** In lyric transcription, the playhead stays centered as the listener drags the waveform underneath it. Moving backward through three seconds of the song in one second should play the actual audio backward at 3× speed, with the pitch rising as it would on tape.
- **Current behavior** mpv exposes playback speed and direction separately. Changing direction triggers a precise seek, and reverse playback performance depends on the media format. [mpv manual](https://mpv.io/manual/stable/#options-play-direction)
- **Desired support** Explore a low-latency scrub mode that follows a changing position and direction, lets pitch follow speed, goes quiet when the drag stops, and hands playback back at the final timestamp. Evaluate responsiveness and audio continuity when the drag changes direction quickly.

## U005 — Support more than two colors in CSS `color-mix()`

- **Recorded** 2026-11-09
- **Upstream** Chromium / Blink, inherited by Electron.
- **Current behavior** Blink's parser expects the function to end after the second color. A third color invalidates the whole `background` declaration when the mix is used inside one layer of a layered gradient. [Blink parser](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/core/css/properties/css_parsing_utils.cc#L2064)
- **Desired support** Implement the multi-color syntax in the CSS Color 5 draft. In Mediation, an equal mix of the sidebar, library, and player colors can supply the center of a radial gradient over a conic gradient. Nested two-color mixes can supply the same weighting in the meantime. [CSS Color 5 draft](https://www.w3.org/TR/css-color-5/#color-mix)
- **Performance question** Repeatedly mixing many changing colors could add cost. Profile static and animated inputs separately, comparing a precomputed color, nested two-color mixes, and a native multi-color mix when available. Measure style recalculation and paint separately. The cost in Mediation and the reason for Blink's current limit are unverified.

## U006 — Subscribe to Windows copy jobs by destination folder

- **Recorded** 2026-12-03
- **Upstream** Microsoft Windows Shell
- **Status** Local API proposal. See [tooling issue T009](tooling-issues.md#t009--monitor-explorer-imports-by-destination).
- **Current behavior** Subscribing to Shell copy progress requires access to the operation object. A directory watcher can see arriving files but cannot tell when Explorer has finished the batch. [IFileOperationProgressSink](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nn-shobjidl_core-ifileoperationprogresssink)
- **Desired support** Let apps subscribe to active and future copy jobs targeting a directory or its descendants, including jobs initiated by Explorer. Provide a stable job ID, progress totals when known, per-file completion, pauses, failures, cancellation and final completion. Limit notifications to destinations the subscriber can access.
