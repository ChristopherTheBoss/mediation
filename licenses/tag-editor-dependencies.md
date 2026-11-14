# Tag editor and reverse-patch dependencies

- [fast_rsync](https://github.com/dropbox/fast_rsync), 0.2.0 — Apache 2.0; see `fast-rsync-APACHE.txt`. Copyright (c) 2019 Dropbox, Inc. Copyright (c) 2016 bacher09, Artyom Pavlov (RustCrypto/hashes/MD4). Used unmodified for binary deltas.
- [arrayref](https://github.com/droundy/arrayref), 0.3.9 — BSD 2-Clause; see `arrayref-LICENSE.txt`. Used by fast_rsync.
- [memmap2](https://github.com/RazrFalcon/memmap2-rs), 0.9.12 — MIT or Apache 2.0; see `memmap2-MIT.txt` and `memmap2-APACHE.txt`. Used on Windows for locked read-only file mapping.
- [tempfile](https://github.com/Stebalien/tempfile), 3.27.0 — MIT or Apache 2.0; see `tempfile-MIT.txt` and `tempfile-APACHE.txt`. Previously test-only; now also used for staged edits and recovery copies.
- `xmltree` 0.11.0 and `xml-rs` 0.8.29 parse and serialize MKVToolNix tag XML. Their MIT notices are in `xmltree-MIT.txt` and `xml-rs-MIT.txt`.

Lofty, SHA-256, and Windows bindings were already backend dependencies. Exact resolved versions of all dependencies are recorded in `backend/Cargo.lock`; the tag editor invokes no external patch executable. The MD4 block matching inside fast_rsync is supplemented with independent byte comparison and SHA-256 verification; see [metadata-engine.md](../metadata-engine.md).
