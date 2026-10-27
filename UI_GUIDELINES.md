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
- Put custom libmpv selection, developer canvas, developer tools, and the refresh-button toggle under **Settings → Developer**.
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
