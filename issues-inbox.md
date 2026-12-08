# Mediation issue inbox

Record new issues and ideas here until the project has a stable tracker. Append each entry under a short heading and include enough detail to pick it up later. Add tags, status, priority, and ease when known.

Older entries are in the [migration snapshot](issues.md) and [local Gitea tracker](http://127.0.0.1:3300/chris/mediation/issues).

## Open issues

### UI disappeared during window resize

Reported November 24, 2026. The UI disappeared while the main window was being resized. Restarting restored it, and resizing again did not reproduce it.

The whole player appeared invisible, but moving the pointer over its location still triggered the desktop blur. The blur helper uses Windows hit testing to identify the main window under the pointer. A later read-only window check found a visible, responsive, non-minimized, uncloaked window measuring 1179 × 874 pixels. Whether the player was invisible at the exact moment of that check is unconfirmed.

Status: Renderer recovery verified. Original exit trigger still under investigation. Tags: `#window`, `#resize`.

Minimizing and restoring the window did not bring the picture back.

The user confirmed the disappearance happened at a different time from the 8:10 PM Pacific Windows display-engine reports. The cause remains unknown.

Reported again November 28. At 1:47 AM Pacific, before any diagnostic restart or window manipulation, Windows reported the Mediation window responsive, visible, non-minimized and uncloaked, at (20, 494) with dimensions 1697 × 880. These flags describe the native window and do not establish whether its contents were being painted. The triggering gesture for this occurrence is unknown.

The screenshot shows the blurred chat behind the usual player location, with no visible player border or controls. A subsequent live stacking-order check caught the desktop blur helper both visible and hidden. Whenever both windows were visible in those samples, Windows placed the player above the helper. The screenshot and the samples were taken separately. A renderer capture during a recurrence would help distinguish a blank application frame from a frame lost during desktop composition.

Process inspection of the affected instance found its main process, GPU, network service, library backend and blur helper still running, with no renderer child. Mediation now reloads the library after renderer loss, suspends the blur until the new page loads, and writes Electron's exit reason and code to `renderer-exits.log` in the active data directory. Two automatic retries per minute bound crash loops.

An isolated Windows run deliberately crashed the renderer and verified the replacement PID, player DOM and painted pixels in the same window. Both the previous nested-subgrid layout and the revised fixed-track rows completed 150 interrupted column changes across 72 tiles. The spontaneous exit did not reproduce in that comparison.

### Add UI sound effects

Explore short sounds that give feedback on interface actions. Decide which interactions benefit from audible feedback while music is playing.

Tags: `#ui`, `#audio`.

### Dither gradients to reduce color banding

Use subtle dithering where gradients show visible steps. Compare the same gradient with and without dithering at its actual display size, especially in dark fades and shadows.

Tags: `#ui`, `#graphics`.

### Help people notice elapsed time

Explore an optional way to notice how much time has passed during a session. A quiet elapsed-time indicator or a reminder at a user-chosen interval could help someone absorbed in an activity decide when to pause.

Tags: `#ux`, `#time-management`.

### Call and response, broadcast and echo

Listening references: “I Started a Joke” and “When the Sun Hits.”

### Improve the border scrollbars

- Click and hold the scrollbar track to keep scrolling toward the pointer.
- Use gradients to simulate shadows.
- On hover, highlight the region controlled by that scrollbar.

Tags: `#ui`, `#ux`.

### Adaptive subdivision for gradients, squircles, and animation curves

Tags: `#design`, `#graphics`, `#animation`, `#audio`, `#tooling`, `#upstream`.

#### Motivation

When tuning the window's top gradient, we had to decide how many intermediate stops to write and where to put them. Four looked surprisingly good. Even spacing wasted some of that precision. We should be able to describe the transition mathematically and let the software decide how much detail it needs.

The useful question is how far the rendered approximation strays from the intended result. A steep straight line needs only its endpoints. A gentle bend can need several intermediate points. For a squircle, spend the available detail where the outline bends away from its chords. For a gradient, spend it where the browser's interpolation departs from the intended colors.

#### First application — a gradient helper

```js
gradient({
    from: 'var(--color-top)',
    to: 'transparent',
    curve: t => 1 - (1 - t) ** 2
})

gradient({
    stops: [
        [0,    '#073e42'],
        [0.42, '#237238'],
        [0.78, '#f5d94c'],
        [1,    '#ff3026']
    ],
    curve: t => t ** 2,
    space: 'oklab'
})
```

The stops define a palette. The curve controls how we travel through it. At physical position x, sample the palette at curve(x). With quadratic easing, a palette stop at 0.5 appears at approximately 70.71% of the gradient. Keep the easing continuous across the entire palette. Restarting it at each stop should require an explicit choice.

- Default to adaptive resolution. Allow an explicit resolution for experiments, reproducibility, or deliberately coarse effects. Define whether it counts intervals or samples.
- Preserve authored stops exactly wherever the curve reaches them. A nonmonotonic curve can visit a stop several times. Preserve intentional hard edges and document how overshoot, plateaus, and repeated stops behave.
- Support transparency, premultiplied alpha, hue interpolation, and the output color space. Check fades over both light and dark backgrounds. Keep theme variables live where possible. CSS color-mix can express intermediate colors when the endpoints are unresolved.
- Generate ordinary CSS stops reusable in linear, radial, and conic gradients. Explore SVG stops and masks as additional outputs. Check the seam on cyclic gradients.

#### Shared algorithm

Start with a small pure sampler. Supply a function to evaluate, a way to approximate the interval using its endpoints, and a way to measure the error. Return ordered samples with their original positions. Keep the error metric specific to the caller.

1. Seed endpoints, required stops, known extrema, and discontinuities.
2. Compare the true result with the approximation at several interior positions. A midpoint alone can completely miss a symmetric S-curve or an oscillation.
3. Subdivide intervals that exceed tolerance. Reuse evaluations. If working within a budget, refine the worst visible error first.
4. Stop at the requested accuracy, the smallest meaningful interval, or a safety limit on depth and sample count. Report when the budget prevents reaching tolerance.
5. Verify against a denser independent reference. Finite sampling cannot guarantee detection of arbitrary hidden detail.

Keep continuity and approximation accuracy separate. More samples can reproduce a smooth curve closely, but cannot repair an unwanted kink in the original function. Continuous easing also cannot guarantee a continuous color derivative when the palette changes direction sharply.

#### Where resolution comes from

Consider rendered size, device scale, zoom, contrast, opacity, output precision, and the cost of extra samples. A 100px volume slider and a fullscreen backdrop may warrant different approximations of the same curve.

- With unknown dimensions, use a sensible normalized tolerance. Allow callers to supply dimensions when known. Avoid requiring DOM measurements for every use.
- For responsive effects, consider ResizeObserver, cached size ranges, and hysteresis so tiny resizes don't continually regenerate output.
- Bake static results at build time. Recalculate dynamic results only when relevant inputs change. Keep full precision until serialization.
- Treat dithering separately. Extra stops cannot eliminate banding caused by final color quantization.
- Upstream idea — native CSS easing for gradients. The rendering engine knows the final geometry and can choose its own approximation or evaluate the function directly per pixel.

#### Other applications

- Squircles and SVG outlines — use screen-space deviation from the intended outline. Preserve tangents where pieces join. Prefer native corner-shape when it already draws the desired curve. Compare circular corners and squircles at icon and window sizes.
- Animation — generate keyframes for custom easing, including overshoot and settling. Preserve exact timing and extrema. Avoid applying easing a second time during playback.
- Audio — investigate gain envelopes, speed ramps, and crossfades. Choose tolerances in meaningful units such as decibels or cents. Prepare control points outside the audio callback and leave sample timing to the audio engine.
- Waveforms — explore the time magnification around the playhead and compression toward the edges. Preserve narrow peaks that ordinary point sampling could miss.

#### First milestone and acceptance checks

- [ ] Prototype the top gradient alongside the existing hand-tuned version. Keep the current appearance available for comparison.
- [ ] In Animation Designer, show the target curve, approximation, actual sample positions, stop count, and measured error. Compare uniform and adaptive sampling at equal budgets. Allow changes to size, easing, tolerance, and background.
- [ ] Test linear, quadratic, S-shaped, oscillating, transparent, and multi-stop examples. Verify the 70.71% example, hard edges, endpoint accuracy, and bounded work.
- [ ] Compare output at normal viewing size and under magnification. Measure generation time, CSS size, and repaint cost before adopting it broadly.
- [ ] Try a squircle as the second implementation to establish which parts of the sampler genuinely generalize.

Open design question — should authors also be able to pin a stop to a physical position while easing through the remaining palette? Keep that distinction explicit in the API.

### Consider using the Mediation logo as a status indicator

Give the logo a practical reason to occupy space in the sidebar. Explore subtle changes to its ink or glow that communicate playback engine readiness or a need for attention. Consider how this reads in both signature colors and on the collapsed 愛 mark. Keep the explicit libmpv status in Developer settings.

Tags: `#consideration`, `#ui`.

### Show time remaining on temporary notifications

Give temporary notifications consistent sizing. Start with a complete border and gradually untrace it around the perimeter. The fraction of the border still drawn should match the fraction of time remaining before the notification disappears. If dismissal pauses or resets, keep the border in sync.

Tags: `#ui`.

### Make scrolling consistent across panels

The library scrolls well, but other panels still feel wrong. Compare wheel routing, easing, and repeated input over content and rails, starting with lyrics and the queue.

Consider passing an explicit reference element to the scrollbar constructor for positioning and sizing the rail, independently of which nested element scrolls.

Check how the library briefly suppresses hover interactions after scrolling. Share that behavior where appropriate so items passing under a stationary pointer don't trigger hover effects. Keep this delay independent of the 30-second manual scroll lock.

Tags: `#ui`.
