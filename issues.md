# µmedia issues

Outstanding work, decisions, rough edges, and ideas to revisit—not just bugs.

Keep entries in the order they were recorded and append new ideas as they arise. Do not regroup or reorder them by tags, priority, or ease. Keep IDs stable, and mark completed items **Done** in place so their position in the sequence is preserved.

The first 18 issues were imported together from earlier project notes; their precise historical idea dates were not recorded. Their existing recorded order is retained. New issues count upward from **μ+001**; **±000** marks release work.

- **Tags:** overlapping areas an issue belongs to, replacing category sections.
- **Status:** Open, Needs decision, Needs verification, Deferred, or Done.
- **Priority:** P1 high, P2 medium, P3 low, or Unrated. Priorities are currently unrated.
- **Ease:** 1 very hard, 2 hard, 3 moderate, 4 easy, 5 very easy, or Unrated. These are provisional implementation estimates, not commitments; revise them as scope and dependencies become clearer.

Recording an idea does not mean implementation has started. For reported problems, distinguish “change implemented” from “fix verified.”

The deferred animation ideas **µ-004 through µ-001** have a reminder for **November 2, 2026 at 9:00 AM Pacific**. That reminder is only to revisit them, not authorization to start researching or building them.

| ID | Issue | Tags | Status | Priority | Ease | What needs addressing |
| --- | --- | --- | --- | --- | --- | --- |
| µ-018 | Window-control hover flicker | #interface, #electron, #upstream | Needs verification | Unrated | 2/5 | A fix was implemented for an old control briefly flashing after moving between buttons. Confirm with physical mouse use, including long hovers after another button was hovered. Automated checks did not reliably reproduce the original intermittent behavior. Investigate an upstream Chromium/Chrome or Electron fix; at minimum, prepare a minimal reproduction and open an issue with the relevant upstream project. |
| µ-017 | Theme settings | #interface, #theme | Open | Unrated | 4/5 | The Theme submenu exists but has no controls yet. Decide which colors and appearance preferences it should expose. Keep the “more rainbows” design note in mind. |
| µ-016 | Saved queues and editable playlists | #library, #playback, #playlists | Open | Unrated | 3/5 | The current queue is session-only. Decide how queues should resume across restarts and how saved playlists should be created, edited, and ordered. |
| µ-015 | Video inside the library window | #interface, #video, #playback | Open | Unrated | 2/5 | Playback currently uses a separate native video window. Design an embedded library-player mode while retaining the existing fullscreen transitions. |
| µ-014 | Works, recordings, and versions | #library, #metadata, #versions | Needs decision | Unrated | 2/5 | Model remasters, mixes, and alternate releases as related versions instead of treating every title variation as an unrelated song. Decide how version metadata appears in browsing and search. |
| µ-013 | Connections across media | #library, #relationships | Needs decision | Unrated | 2/5 | Design references, inspiration, and other relationships between music, video, games, and other media. Work out the data model and navigation. |
| µ-012 | Tag editing | #library, #metadata | Open | Unrated | 3/5 | Embedded tags are read-only today. Add editing with clear rules for file metadata versus library-only metadata. |
| µ-011 | Artwork and thumbnails | #library, #artwork | Open | Unrated | 3/5 | Replace placeholders with embedded album artwork and suitable media thumbnails. Decide how extraction, caching, and missing artwork should work. |
| µ-010 | Automatic folder watching | #library, #filesystem | Open | Unrated | 3/5 | Files currently require a manual rescan after changes. Add incremental updates while preserving offline-folder behavior, stable IDs, favorites, and resume positions. |
| µ-009 | Mods and automatic mod-list installation | #games, #mods | Open | Unrated | 1/5 | Add game mod support and automatic installation of mod lists. Supported games, tools, and installation workflows still need definition. |
| µ-008 | Minecraft and custom game launching/modding | #games, #launching, #mods | Needs decision | Unrated | 2/5 | Expand beyond the current Steam launch handoff. The existing project goals also mention including lichess by default; decide what that integration means. |
| µ-007 | Rank showcase and gamerscore | #games, #integrations | Needs decision | Unrated | Unrated | Define which platforms, ranks, and scores to show and where the data comes from. |
| µ-006 | Synchronized playback and parties | #social, #playback, #synchronization | Needs decision | Unrated | 1/5 | Explore synchronized video/music playback and the “Steam for parties” idea recorded in the project goals. Define the experience before implementation. |
| µ-005 | Distribution and installation | #release, #distribution | Open | Unrated | 2/5 | Prepare installer packaging and decide how native dependencies are delivered and updated. Address native build licensing and source obligations before distributing releases. |
| µ-004 | SVG design and animation app/tool | #tools, #svg, #animation, #reminder | Deferred | Unrated | Unrated | Revisit an app for designing and animating SVGs with Anime.js. Whether to use an existing tool or build one is undecided. |
| µ-003 | Vanishing, cursor-pointing play button | #interface, #animation, #reminder | Deferred | Unrated | 4/5 | Original note: “vanishing play button, points at cursor (mode depending?)”. Reference sketch is saved with the reminder. |
| µ-002 | Play-button visualizer | #audio, #visualizer, #animation, #reminder | Deferred | Unrated | 2/5 | Explore a visualizer associated with the play button. The colorful circular visualizer reference is saved with the reminder. |
| µ-001 | Marble playhead | #interface, #playback, #animation, #reminder | Deferred | Unrated | 4/5 | Original note: “maybe a marble for the playhead”. |
| ±000 | Work on the release | #release, #promotion, #social | Open | Unrated | Unrated | Plan and prepare the release, including launch messaging, community/social presence, and promotion. Coordinate technical release readiness and distribution with µ-005. |
| μ+001 | Intuitive, useful volume control | #audio, #interface, #playback | Open | Unrated | 4/5 | Make adjustments useful across the slider’s full range. Reported experience: only the top ~33% is usable, while the bottom ~66% is too quiet; the user notices the same problem in Spotify. Investigate the slider-to-gain mapping and tune perceived loudness changes through listening tests, rather than assuming the current curve is appropriate. Additional context: the user has heard that “digital compression is bad” and wonders whether volume is better controlled at the speakers, but is unsure. Convenient per-app digital volume is still needed to balance music with game audio while gaming. Investigate the audio-quality concern and distinguish digital attenuation from dynamic-range compression when evaluating it. |
| μ+002 | Bandcamp and other music-service integration | #music, #integrations, #purchases | Open | Unrated | Unrated | Integrate with Bandcamp and other music services to verify purchases and connect purchased music with the library. Investigate which purchase/ownership information each service makes available and how integration can keep µmedia useful and relevant alongside the services people buy music from. |
| μ+003 | DJ-style track-mixing sequencer | #music, #mixing, #sequencer | Open | Unrated | 1/5 | Add a sequencer for arranging and mixing tracks like a DJ. Define track placement, timing, overlaps, and transitions, and how this mode relates to the normal queue and player. |
| μ+004 | Time-synced lyrics, translations, and multiple interpretations | #music, #lyrics, #translations | Open | Unrated | 2/5 | Add lyrics and translations synchronized to playback, allowing multiple possible interpretations to coexist rather than forcing a single definitive reading—“kinda like superpositions.” Explore how original lyrics, translations, and alternate readings are represented and displayed at the same timestamp. |
| μ+005 | Matrix integration for app-wide commentary and community | #social, #matrix, #commentary | Needs decision | Unrated | Unrated | Explore Matrix as a possible foundation for meta commentary attached to content and contexts anywhere in the app, plus a forum/Discord-like community environment. The implementation approach and suitability are undecided. Investigate how discussions would relate to library items and other app contexts, and how forum-style and live conversations should coexist. |
| μ+006 | Incognito / audience “pull up” switch | #audience, #interface, #incognito | Needs decision | Unrated | Unrated | Add an incognito switch for quickly recovering when the audience could catch a bad vibe—like a jet warning “altitude altitude, pull up pull up”. Define what the switch changes and how it helps recover the situation; the exact behavior is still undecided. |
| μ+007 | Optimized scanning      | #library | Needs decision | Unrated | Unrated | Triggered by ReadDirectoryChangesW|

| μ+008 | Improve upstream FFmpeg speed ramping | #upstream, #ffmpeg, #audio, #video, #playback | Open | Unrated | Unrated | Investigate and improve upstream FFmpeg support for smooth, precisely timed playback-speed ramps with pitch correction disabled. Address buffering latency, continuity during rapid speed changes, and reaching a target media timestamp predictably. First isolate which limitations belong to FFmpeg resampling, mpv scheduling, or audio output; prepare a minimal reproduction and pursue an upstream issue or patch with the appropriate project. |

## Related notes

- [Project goals and current scope](README.md#project-goals)
- [UI guidelines](UI_GUIDELINES.md)
- [Rust backend and next additions](backend/README.md#next-additions)
