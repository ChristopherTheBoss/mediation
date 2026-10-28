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

## Visual feedback

- Favor a dark, restrained interface with an accent color for selection and interaction.
- Keep sidebar icons muted at rest, more saturated when the sidebar is hovered, and strongest when selected or directly hovered.
- Use transitions to make state changes readable without delaying interaction.
- Preserve visible keyboard focus on interactive controls.

## Music and metadata

- Group the Music view by album title and album artist, with track artist as a fallback. Keep untagged folders separate by full path.
- Order album tracks by disc and track numbers, with a natural title sort when numbers are missing. Show track artists for compilations.
- Make album and track playback use the displayed album order. Keep favorites attached to individual files.
- Search embedded metadata as well as filenames and folders. Render metadata as text.
- Keep unsupported or damaged tags from preventing a file from appearing in the library. Filename fallback must remain available.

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
- Keep routine browsing uncluttered by setup and development actions.
- Keep playback status visible in the sidebar.
- Settings should support keyboard navigation, close with Escape, and return focus to its opening button.
- Show feedback and errors inside Settings when it is open.

## Accurate status and continuity

- Distinguish a detected playback library from an active playback session. Automatic loading should not be presented as missing setup.
- Preserve playback while reloading the library interface for HTML, CSS, or renderer-script edits.
- Keep fullscreen transitions and their cancellation from leaving an overlay behind or changing the intended playback state.


## Design notes

- This needs more rainbows.
