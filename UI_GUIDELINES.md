# µmedia UI guidelines

These guidelines record the interface decisions established during development. Update them as the design evolves.

## Scrollbars and scrolling feedback

- Keep scrollbar tracks transparent and thumbs slim, rounded, and subtle at rest.
- Hovering a thumb or scrolling its content must give the thumb the **same highlighted appearance**. Mouse-wheel and trackpad users should receive visible feedback without pointing at the scrollbar.
- Keep the highlight active throughout scrolling. Return to the resting appearance **500 ms after the last scroll event**.
- Fade scrolling feedback in and out over **250 ms**. The 500 ms idle delay comes before the fade back to the resting appearance.
- Track activity independently for each scrolling region. Scrolling the library should not highlight the queue or Settings scrollbar.
- Use actual scroll events so keyboard scrolling and other ways of moving content receive the same feedback.
- Make the thumb brighter while it is being dragged.

Current styling uses the accent color with these opacity levels:

| State | Opacity |
| --- | --- |
| Resting | 16% |
| Hovering or scrolling | 48% |
| Dragging | 70% |

The current scrollbar width is 10 px, with a transparent 2 px border around the thumb.

## Layout and navigation

- Keep the main content independently scrollable while the sidebar, top search, and playback controls remain available.
- Constrain the app grid to the viewport. Allow the content row and column to shrink instead of pushing content outside the window.
- Center the search field at the top. Keep it interactive and outside Electron's window-drag regions.
- Leave empty space around the search field transparent to pointer input so window controls remain accessible.
- Show collection totals beside their corresponding sidebar categories, rather than in a separate statistics bar.
- Use consistent icon dimensions and alignment. Keep sidebar category labels lowercase.
- Hold column count during active resizing until the width crosses a fit boundary by 15% of the column-plus-gap pitch. After 150 ms without a width change, settle to the best-fitting column count. Account for gaps and avoid oscillation around boundaries. Keep album covers fixed at 150 px wide through resizing and reflow; distribute available horizontal space between columns instead of stretching the artwork. Use a stable preferred 22 px gap to calculate column-fit thresholds, and drop columns before covers would overlap. Other media cards retain fluid sizing. Follow ordinary spacing changes immediately, reserving reflow animation for column-count changes.
- Animate grid reflow during window resizing with FLIP through element.animate(), keeping CSS Grid responsible for layout. Use a 400 ms base duration and retarget from the current visible position and size during continuous resizing. During right-to-left/downward or left-to-right/upward row crossings, fade all departing covers out together at their old positions and relocate them while fully invisible. Stagger their reveals from top to bottom by destination row, regardless of travel direction: covers in the same row reveal together, with a 60 ms delay per affected row and overlapping approximately 196 ms fade-ins. Lower rows extend beyond the 400 ms base duration by their stagger delay. Do not add a shrink effect or show a diagonal traversal between rows. Keep opacity on a separate clock so ordinary resizing cannot restart a fade or postpone its arrival; only a genuinely new row crossing after its reveal begins may start another fade. Keep cover-hover transforms independent, preserve artwork nodes, and apply layout immediately for reduced-motion preferences. Avoid resize animation in the album track-list view and on initial rendering or navigation.

- Keep reflow position effects anchored to the opacity animation's absolute clock when retargeting. A new animation's default start time can slip by a rendering frame and make an intended invisible snap visible. Snap between rows only while fully transparent, including during interrupted resizing.

## Visual feedback

- Use bundled Inter as the default interface font, with Segoe UI and sans-serif fallbacks. Keep intentional serif accents. Load fonts locally for offline use and distribute their copyright and SIL Open Font License notices with the app.
- Favor a dark, restrained interface with an accent color for selection and interaction.
- Show the seek outline for Tab or controller navigation. Mouse clicks and dragging may focus the seek control without showing its outline.
- Keep sidebar icons muted at rest, more saturated when the sidebar is hovered, and strongest when selected or directly hovered.
- Use transitions to make state changes readable without delaying interaction.
- Tween search focus and blur from the currently displayed state. Keep gradient, text, and border changes coordinated; rapid focus changes must not restart from an endpoint. Keep the hue and breathing clocks continuous, and return to a plain background once unfocused and settled. A full transition takes 500 ms, with interrupted legs scaled by remaining distance; reduced motion applies the destination immediately. Tune SEARCH_STATE_MOTION in src/search-transition.js.
- Preserve visible keyboard focus on interactive controls.
- Show button focus outlines after Tab or Shift+Tab navigation, retaining them until pointer input resumes. Space alone must not reveal an outline on a mouse-focused button. Keep input-field focus feedback and current-album selection outlines independent of this button navigation mode.
- Plain Space toggles playback throughout the app, including when a button or Settings has focus. Leave inputs, textareas, selects, code sections, and contenteditable fields to their own keyboard behavior. Ignore repeat, modified, already-handled, and composition key events. Apply the same rule in developer windows and the designer preview; tool-window requests route through the library's existing play action.

- Keep the seek control usable as an empty media-seek element. Supply default track, progress, and playhead visuals internally; optional seek-track, seek-progress, and seek-playhead children replace their corresponding default appearance. Expose permanent ::part(track), ::part(progress), and ::part(playhead) containers for styling both default and custom presentations. Preserve native keyboard and accessibility support, prioritize scrubbing over playback updates, and cancel uncommitted drags on capture loss, focus loss, disconnection, or a media change.

## Media initiation

- Treat album-cover interaction as the initial template for all representations of media, rather than an album-specific exception.
- Left-click initiates the represented media when nothing is actively playing. In the current playback implementation, paused or idle playback permits initiation; active playback is left uninterrupted.
- While media is actively playing, double-click a different media representation to switch to it. A single click must not replace playback. Double-clicking the current item (or its current album) must not restart it. Apply this playback pattern to album covers, individual tracks, and music/video cards.
- Save the outgoing playback position when switching media. Song resume bookmarks expire 24 hours after their last position update; an unchanged paused bookmark must not have its expiry extended by periodic saves. Video bookmarks retain their existing lifetime.
- Playback context determines the start position: a song reached automatically after the previous item ends starts from the beginning; explicit selection may use its unexpired bookmark. An explicit start position, such as a future sequencer cue, takes precedence.
- A quick right-click opens the representation's contents or details on release, without initiating playback. An album opens its track list. A song title opens that song's lyrics.
- Hold the right mouse button for 340 ms to open a context menu instead, with an 1,200 ms fade-in (instant with reduced motion). After the menu opens, allow moving onto an enabled action and releasing that same right click to activate it once. Releasing outside an enabled item leaves the menu available for ordinary selection, without also opening the contents. Cancel a pending hold on pointer cancellation, movement beyond 8 px before the menu opens, scrolling, loss of focus, or a view change. Closing/replacing the menu cancels release activation. Provide keyboard access with Shift+F10 or the Context Menu key, and allow Escape to dismiss the menu.
- Keep inspection separate from initiation, and preserve the browsing position when returning from inspection.
- Album covers are the first implementation. Apply the pattern consistently as other media representations are developed; media-specific initiation and inspection actions still need definition where they differ from playback and track lists.

## Music and metadata

- The volume meter is a cone widening toward a curved right cap. Its circular handle grows with the volume value, with no size change on hover. Keep the full-height native input hit area and live volume updates; the filled shape must exactly cover the whole track at 100%, with no unfilled endpoint tail.

- Browse music as album covers. Left-click plays the album only when nothing is actively playing; right-click opens its track list. Return to the previous browsing position when closing the list.
- Keep the current Music view a regular album-cover grid with native scrolling. Highlight the current album without moving or enlarging its cover.
- The centered two-column cover and resistance/acceleration experiment is parked in commented-out code while the grid and artwork loading are refined.
- Group the Music view by album title and album artist, with track artist as a fallback. Keep untagged folders separate by full path.
- Order album tracks by disc and track numbers, with a natural title sort when numbers are missing. Show track artists for compilations.
- Make album and track playback use the displayed album order. Keep favorites attached to individual files.
- Search embedded metadata as well as filenames and folders. Render metadata as text.
- Keep unsupported or damaged tags from preventing a file from appearing in the library. Filename fallback must remain available.
- Tag editors show embedded album art independently of folder covers. Single-track previews load automatically; multiple selections use Analyze. For byte-identical pictures, display one preview, its resolution and size, and the combined bytes of all copies in parentheses. Count tracks lacking artwork separately. Dissimilar-artwork presentation remains TBD; inspection must not modify media. Invalidate results when selection changes.
- Batch tag fields default to Keep, preserving each file's own value. Set and Clear must be explicit; mixed titles or track numbers must never be replaced by the first file's values implicitly.
- Offer Edit album tags in the album action menu, opening a batch scoped to the full album across discs, including tracks hidden by search. Preserve other albums and distinct album-artist groups; opening the editor must not start or interrupt playback.
- Loading another folder, adding new batch targets, or replacing/clearing the selected group resets every field to Keep and clears old validation state. Completed batches also reset. Preserve edits while paging/collapsing the same group or retrying failures, and refresh Keep previews from current metadata. A previous album's artist/genre overrides must never carry into newly loaded files.
- Group batch candidates by their directory hierarchy. Folder checkboxes include subfolders and reflect partial selections; browsing preserves global selections. Offer Select only this folder, show selection counts, and make clear that saving affects checked files across folders. Never add files outside the current batch implicitly.
- Automatically initiate review for untracked/outdated music without modifying files until the user saves. Defer behind other dialogs or active text input, and avoid repeatedly reopening dismissed candidates during the same page session.
- Successful saves record the engine version and resulting file hash in SQLite and make the file read-only. µmedia may temporarily unlock its own hash-matched files; do not clear independently applied read-only flags.
- Keep batch progress and individual failures visible. Allow stopping between files; preserve failed selections for retry and keep undo patches separate per changed file.

## Playback icon animation

- Use upper and lower touching SVG paths for play, with duplicate corners initially on the left edge. Overlap tip retreat with those corners opening into the bar, keeping the filled area steady as the shape translates right. Keep the retreating nose pointed while the contour becomes a bar; begin separating the overlapping paths during the end of redistribution.
- Use 222.5 ms for each phase, with 25 ms of overlap: redistribution runs from 0 to 222.5 ms, and separation from 197.5 to 420 ms. Add their independent vertex displacements so both continue throughout the overlap. Keep durations, overlap, and easings tunable, and reverse from the current shape when interrupted.
- Scale each pause bar/eye to 88% about its own center; keep center spacing and held translations independent of its size.
- Follow confirmed playback state; progress events must not restart the animation. Keep the button hit area fixed and update its accessible Play/Pause label immediately.
- While playing, right-click and hold the transport button to round the pause bars, lift them slightly, and spread them farther apart. Fade the held face background to yellow (#ffd84d), returning to the normal accent on release. Grow seven shallow, concentric ROYGBIV smile arcs from their centers outward with the held pose, and retract them on release. Use a relaxed curve and thin, closely packed bands, ordered red outside to violet inside. Hide the app cursor during the hold and restore it when the hold ends. Animate the held pose independently and return from its current appearance on release. Handle release outside the button, pointer cancellation, capture loss, focus loss, hidden pages, and playback stopping; keep the button hit area fixed.
- Honor reduced-motion preferences by showing the destination icon directly.

## Window control animation

- Keep the three button hit areas fixed while animating their icons. Decorative layers must not receive pointer input.
- Keep the controls on a stable composited surface. Animate highlight opacity on a separate, static background layer instead of transitioning the button background color.
- Retain the small highlight and icon layers across transitions; scope layer hints to these controls rather than the whole interface.
- Name transition properties explicitly. Preserve smooth reversals, keyboard focus, accessible labels, and the maximize/restore state.

## Window border feedback

- Use the muted startup accent for the normal window border.
- Highlight the border with the original accent only after **150 ms of continuous hover** over a native resize edge or corner. Brief crossings must not flash the border.
- Leave clearance above the draggable strip so it does not compete with the top resize edge.
- Animate border color changes over **250 ms**, reversing from the currently displayed color if the target changes mid-animation.
- Once Windows confirms an active resize, keep the border highlighted for the entire operation, even if the pointer drifts away from the edge. Actual resizing bypasses the hover-intent delay.
- When resizing ends or is canceled, resume normal hover detection. Restore the normal border when the pointer leaves outside an active resize, the window loses focus, or it is hidden, maximized, or made fullscreen.
- Follow Windows’ native resize hit-test results at the pointer position, including the top edge. Do not rely solely on mouse messages forwarded by Chromium.
- Sample only while the window is visible, focused, and resizable; stop sampling in fullscreen, while maximized, or when closed. Preserve native resizing and the video player’s cursor handling.

## Settings organization

- Put folder management and rescanning under **Settings → Library**.
- Put track-number padding preferences under **Settings → Music**. Apply changes immediately and persist them across restarts.
- Put custom libmpv selection, developer canvas, developer tools, and the Developer mode toggle under **Settings → Developer**. Developer mode shows Refresh app and enables F12 to open or focus the existing DevTools. Keep F12 working in text fields and Settings; pressing it in DevTools must keep them open.
- Put Force sRGB under Settings → Developer, enabled by default. Persist it in display-settings.json beside the library so Chromium can read it before startup. Show the current output mode and when a restart is required; toggling the preference must not restart the app or interrupt playback. Turning it off restores automatic display color management on the next launch.
- Put the 🪄 action selector under Settings → Developer. Its initial action unloads/loads the current signature for animation tuning, without rerolling the signature or interrupting playback. Persist the action choice; start new pages with the signature loaded.
- Keep routine browsing uncluttered by setup and development actions.
- Keep playback status visible in the sidebar.
- Settings should support keyboard navigation, close with Escape, and return focus to its opening button.
- Show feedback and errors inside Settings when it is open.

## Accurate status and continuity

- Distinguish a detected playback library from an active playback session. Automatic loading should not be presented as missing setup.
- Preserve playback while reloading the library interface for HTML, CSS, or renderer-script edits.
- Keep fullscreen transitions and their cancellation from leaving an overlay behind or changing the intended playback state.


## Decisions involving taste

- Consider round-robin comparison when choosing between aesthetic options: try every candidate against every other candidate in the intended context. Judging two options together can reveal preferences that evaluating each in isolation misses.
- Ask which option better serves the particular purpose. For cover-derived highlights, compare candidates in the context of the whole cover and any colors already selected; allow contrast, character, and relationships between colors to influence each matchup.
- Keep the pairwise outcomes and their reasons useful for understanding the decision. A cycle such as A beating B, B beating C, and C beating A can reveal competing preferences worth examining rather than an error to discard automatically.
- Use the comparisons to discover and refine the decision rule. If every matchup uses the same fixed score for each candidate, round robin gives the same ranking as sorting; its value comes from richer contextual judgments and exposing tradeoffs that a single score can conceal.

## Design notes

- This needs more rainbows.
