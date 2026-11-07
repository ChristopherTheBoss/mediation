# Metadata engine v0.2

Version 0.2 supports single-file and batch manual editing, version tracking, and read-only protection. It changes embedded tags through Lofty and then reconciles the library database, including album grouping. Online lookups, automatic claims, and library-only overrides remain future work in µ-012.

## Version tracking and protection

After a successful save, µmedia stores a processing stamp in SQLite's `tag_processing` table: engine version (`0.2.0`), monotonic engine revision (`2`), SHA-256 of the resulting file, processing time, byte length, and modification time as an exact nanosecond string. These are local database records. No app-specific fields are embedded in the music file; portable stamps can be reconsidered with MKA or another container offering better custom-tag support.

The resulting file is set **read-only**. µmedia can edit or undo its own protected files when the complete current hash matches its saved processing stamp. It clears protection only around replacement, re-locks the result, and updates the stamp. Failed replacement restores the previous read-only flag. Independently read-only files, or protected files that no longer match their stamp, remain protected; unlock those outside µmedia before editing. The filesystem flag discourages accidental writes; it is not an immutable-file guarantee.

Approving an unchanged file stamps and protects it without rewriting its bytes or modification time. Restoration also produces a current-version stamp for the restored bytes and leaves the file read-only. Undo patches restore file contents, not former read-only attributes or processing history.

Library snapshots classify music as `untracked`, `outdated`, `changed`, `unprotected`, `current`, `unavailable`, or `newer`. Snapshot checks use file length, exact modification time, engine revision, and the read-only flag. They do not hash the whole music library on every refresh. Opening the editor and saving/undoing verify the actual file hash; deliberate same-size changes with a preserved modification time may therefore be detected only when opening/editing the file. Missing/offline files are excluded from automatic review until available.

## Batch review

Untracked files and files stamped by an older engine automatically open the review workflow when the library loads or updates. Changed/unprotected files also qualify. This opens a form; **no files change until Save selected and protect is pressed**. It waits while another dialog is open or a text field is focused. Dismissing a candidate suppresses another automatic prompt for that candidate during this page session, while newly discovered candidates can still open review. Relaunch/reload allows review again.

**Settings → Music → Review pending tags** reopens pending files; **Batch edit music** includes all indexed music. A collapsible directory hierarchy groups the batch by actual paths. Click a folder name to browse its files, or its checkbox to select/deselect all batch candidates in that folder and its subfolders. Parent checkboxes show partial selections and selected/total counts. **Select only this folder** clears selections elsewhere and selects the browsed subtree; **All folders** returns to the complete list. Browsing preserves selections, but loading a different folder resets every field to Keep. Adding new targets, replacing the selected group, or clearing the selection also resets edits, including Set/Clear choices and old validation errors. Collapsing folders and paging through the same batch preserve edits. Removing individual targets preserves edits for the remaining files. Completed batches reset the fields; failures/stopped batches retain edits for retrying remaining targets. Displayed Keep values refresh after saves and library updates, while saving always reads actual tags from each source file. Saving applies to all checked files, including those outside the currently browsed folder. Directory groups include only files already offered to this batch, so automatic review does not silently add current-version tracks. Windows path matching ignores casing and normalizes separators, while keeping distinct drives, UNC shares, and similarly named directories separate.

Select any subset using folder or file checkboxes. Each folder's list paginates at 100 files without limiting its selection or batch size. Each editable field offers:

- **Keep each file’s value** (default): preserve the value read from that specific file.
- **Set for selected files**: write the supplied value to every selected file.
- **Clear for selected files**: remove the corresponding value.

Title and track-number fields stay unique unless explicitly changed. With every field on Keep, saving is a review/approval operation. The batch reads current tags and hashes per file, uses the normal verified save path, and can create a separate undo patch per changed file. Files process sequentially; errors remain visible per file and do not cancel the rest. Successful files become deselected; failures remain selected for retry. **Stop after current file** leaves remaining files untouched. A batch is not an all-files transaction.

## Using the editor

1. Right-click a track in an album track list, or a music tile in Everything/Favorites. The held context menu also offers **Edit tags…**. Right-clicking an album cover still opens its track list.
2. Edit title, artist, album, album artist, genre, year, track number/total, disc number/total, or vinyl side (A–Z with a track number).
3. Optionally enable **Save an undo patch**, then **Save tags**. The checkbox starts with the preference from **Settings → Music → Save undo patches by default**, initially disabled.
4. To undo, reopen the editor, select a matching patch, and choose **Restore original bytes**. For multiple edits, undo the newest edit first.

Saving writes to the media file. Blank text values remove the corresponding tags; disc and side values can still inherit from explicit folder names. If the format cannot represent a requested change, saving fails before replacing the source. Unsupported or independently read-only files cannot be saved. Files in use may be held against replacement by libmpv or another program; the editor reports that error without stopping playback.

Opening the editor reads current tags and hashes the actual file. Saving refuses a file changed since opening. Unchanged logical fields are left alone in the tag object, including precise dates and artwork. This is still a container/tag rewrite by Lofty: unrelated binary layout and unsupported metadata are not promised unchanged. No audio re-encoding is requested. A completely unchanged form changes no media bytes and creates no patch; it still records approval and enables read-only protection.

## Embedded artwork inspection

Both tag editors include an **Embedded album art** section. A single selected track loads its original embedded pictures automatically, with resolution and encoded image size. With multiple tracks selected, **Analyze** compares all extracted embedded image bytes on demand. Byte-identical artwork is displayed once with the size of one image and the sum of all occurrences in parentheses, for example `600 × 600 · 125 KiB (1.46 MiB combined)`. Tracks without embedded images are counted separately. Images that look alike but have different encoded bytes are not declared duplicates. Multiple differing artworks show a TBD message; their presentation and handling remain undecided.

Folder covers never substitute for embedded pictures here. Changing selection, closing an editor, or starting another inspection cancels remaining analysis work and discards late results. An individual in-flight backend read may finish before cancellation takes effect. Analysis does not edit media, remove pictures, set read-only flags, or create undo patches. Oversized/empty images, more than 16 pictures in a file, unreadable tags, and unsupported image formats produce an inspection error rather than a false all-identical result. Original embedded images are limited to 32 MiB each and use the existing local artwork cache/protocol.

## Byte-exact undo

Given original bytes A and edited bytes B, the stored patch reconstructs **B → A**. It does not attempt to reverse tag operations or recreate A from logical metadata.

Before replacing the original, the backend:

1. Copies A into a temporary file beside it and writes the requested tags there.
2. Re-reads the staged tags to verify deliberately changed fields.
3. If undo is enabled, generates the reverse delta, applies it to staged B, and compares the reconstructed result against **every byte of A**, including its length.
4. Saves the verified patch, rechecks the source SHA-256, and replaces the source with staged B.
5. Verifies the installed file's SHA-256 before deleting the temporary original recovery copy.

On Windows, read handles deny concurrent writes/deletes during hashing and mapping. File replacement uses [ReplaceFileW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew) with a recovery filename. A partial replacement error retains recovery files and reports their paths. Replacement is a path-based operation; these checks are not a transaction against an adversarial process racing filesystem renames.

Restoration requires the exact expected B length and SHA-256, validates the delta payload's SHA-256, reconstructs into another temporary file, and checks A's recorded length and SHA-256 before replacement. Wrong file versions, damaged payloads, unsupported patch versions, and stale editor hashes are rejected. Hash verification is practical integrity protection; the byte comparison at creation is the direct proof that this generated patch reproduced A.

The underlying [fast_rsync delta API](https://docs.rs/fast_rsync/0.2.0/fast_rsync/fn.diff.html) uses MD4 for block matching. Its weak checksum is **not** trusted as an integrity check. Independent byte comparison and SHA-256 validation are required by this implementation. Patch headers are not signed: these are local undo records, not authenticated files from a trusted publisher.

An edit chain A → B → C produces patches B → A and C → B. Only patches whose base hash matches the current file appear in the editor. Restore C → B first, then B → A. Patches are retained after restoration, so undo history is not automatically pruned. Without a saved patch, restoring old tag values cannot guarantee A's original binary layout.

## Storage and limits

Patches live in **tag-patches/** beside library.sqlite, outside the media folders. **Open patch folder** opens this directory. Back it up together with the corresponding edited files; patches are not self-contained backups and cannot recover a missing base file. Restoring retains the current filename and does not restore original filesystem timestamps or promise byte-exact filesystem metadata.

Small tag edits normally reuse audio blocks, but patch size is not guaranteed small. A poor match can approach the original file size. Creation also needs a full staged edit and a full verification reconstruction beside the source, plus temporary patch storage. Windows maps locked files rather than loading their entire contents into a heap buffer. The current undo engine caps each mapped file at 32 GiB; non-Windows uses a safe in-memory fallback capped at 512 MiB. A size/allocation/storage failure aborts the staged operation.

If saving a patch fails, the original is not replaced. A patch successfully saved before a failed replacement may remain in the patch directory; it becomes applicable only to matching edited bytes. Regular successful edits without undo retain no lasting original backup. Recovery files from an exceptional replacement failure are deliberately retained for manual recovery.

## Patch container v1

Files are named `<edited-sha256>-<original-sha256>.mupatch`, with lowercase 64-character hashes. The backend validates IDs and constructs paths inside its own patch directory.

| Bytes | Meaning |
| --- | --- |
| 0–7 | ASCII magic `MUREV001` |
| 8–11 | Little-endian u32 JSON header length, at most 65,536 bytes |
| Next header-length bytes | UTF-8 JSON header |
| Remainder | Binary librsync reverse delta |

The header has `version: 1`, `algorithm: "librsync-md4-v1"`, `originalSha256`, `editedSha256`, `payloadSha256`, `originalBytes`, `editedBytes`, `payloadBytes`, `originalName` (display basename), and `createdAt` (Unix milliseconds). It contains no absolute source path. Unexpected header fields/versions, inconsistent sizes, and filename/header mismatches are rejected. The librsync signature uses 16,384-byte blocks and 16-byte MD4 block checksums; the container's integrity checks remain SHA-256.

## Code and checks

- `backend/src/tag_editor.rs`: validation, staged Lofty writes, logical-field verification, and restoration.
- `backend/src/reverse_patch.rs`: reverse deltas, container validation, byte comparison, and patch matching.
- `backend/src/file_edit.rs`: locked reading, streaming hashes, temporary files, and replacement/recovery.
- `src/tag-editor.js`: form state, error display, saving, and undo controls.
- `backend/src/tag_tracking.rs`: engine version/revision, exact file stamps, and review states.
- `src/batch-tag-editor.js`: partial batch edits, file selection, progress/errors, and automatic review scheduling.

Disposable MP3, FLAC, M4A, and Opus fixtures cover actual edits, exact restoration, repeated edits, stale source hashes, corrupted/truncated patches, and patch-free/no-op saves. Additional tests cover field clearing, retained dates/artwork/unrelated tags, shifted binary data, Windows sharing violations, UI state, and real JSON-process editing while folder monitoring is active. These checks do not modify the user's media. Dependency notices are in [licenses](licenses/tag-editor-dependencies.md).
