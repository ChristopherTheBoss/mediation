# Waveform design bookmark — 2026-11-03

Related issues: μ+010 (waveform playback bar), µ-001 (marble playhead).

The full-track SVG fits the seek bar. Long tracks compress horizontally and short tracks stretch; amplitude remains on the vertical axis.

The planned magnifying bubble follows the playhead. Hovering moves it to the pointer for inspection, scrubbing makes it follow the dragged playhead, and leaving returns it smoothly to playback. Inside the bubble, seconds per pixel stay constant regardless of track length. No particular window duration has been chosen.

Horizontal magnification should fall off smoothly into the full-track overview. The liquid-glass analogy describes the appearance; a filter alone cannot restore detail missing from a coarse waveform. SVG filters operate on rendered buffers, so investigate mapping the underlying path geometry for detailed magnification, with filters optionally supplying the glass surface. Seeking must use the inverse of that same time mapping.

Cache amplitude vectors with enough temporal resolution to derive both overviews and local detail. The first implementation stores 100 normalized RMS amplitude points per second as packed bytes, with combined channel energy so opposite-phase stereo does not cancel. This is an amplitude envelope, not full audio, and is not a unique fingerprint. The bubble, marble styling, and warped seeking remain design work; this stage implements generation and a basic SVG overview.

Candidate libraries: [audio-waveform](https://github.com/s1nn3rv2/audio-waveform) and [audio-waveform-render](https://github.com/s1nn3rv2/audio-waveform-render). Their waveform math and SVG renderer are used with streaming Symphonia decoding to avoid retaining an entire decoded track in RAM.
