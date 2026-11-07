# Cover palette dependencies

Cover extraction uses the Rust [auto-palette](https://github.com/t28hub/auto-palette) library, not its separate TypeScript implementation. No JavaScript palette package is installed.

| Crate | Version | Included license notice |
| --- | --- | --- |
| auto-palette | 0.9.2 | [MIT](auto-palette-LICENSE.txt) |
| image | 0.25.10 | [MIT](image-0.25.10-LICENSE.txt) |
| moxcms | 0.8.1 | [BSD-3-Clause](moxcms-0.8.1-LICENSE.txt) |
| image-webp | 0.2.4 | [MIT](image-webp-0.2.4-LICENSE.txt) |
| png | 0.18.1 | [MIT](png-0.18.1-LICENSE.txt) |
| zune-jpeg | 0.5.15 | [MIT](zune-jpeg-0.5.15-LICENSE.txt) |
| zune-core | 0.5.3 | [MIT](zune-core-0.5.3-LICENSE.txt) |
| pxfm | 0.1.30 | [BSD-3-Clause](pxfm-0.1.30-LICENSE.txt) |
| fdeflate | 0.3.7 | [MIT](fdeflate-0.3.7-LICENSE.txt) |
| byteorder-lite | 0.1.0 | [MIT](byteorder-lite-0.1.0-LICENSE.txt) |
| rustc-hash | 2.1.3 | [MIT](rustc-hash-2.1.3-LICENSE.txt) |
| quick-error | 2.0.1 | [MIT](quick-error-2.0.1-LICENSE.txt) |
| miniz_oxide | 0.8.9 | [MIT](miniz_oxide-0.8.9-LICENSE.txt) |
| thiserror / thiserror-impl | 2.0.21 | [MIT](thiserror-2.0.21-LICENSE.txt), [MIT](thiserror-impl-2.0.21-LICENSE.txt) |

These notices supplement existing dependency notices; Cargo.lock records the complete resolved dependency graph. Where a crate offers alternative licenses, the listed option is reproduced here.
