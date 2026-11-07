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
