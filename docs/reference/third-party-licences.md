---
title: Third-Party Licences
type: reference
status: in-progress
code:
  - scripts/third-party-notices.cjs
  - third-party/
  - third-party/ffmpeg/build-ffmpeg.sh
  - third-party/ffmpeg/build-ffmpeg-linux.sh
  - tests/bundled-ffmpeg.js
  - tests/third-party-notices.js
  - vue.config.cjs
  - src/components/Modals/IntroModal.vue
related:
  - reference/formats-ported-code.md
  - architecture/stem-engine.md
  - architecture/updates.md
last_verified: 2026-12-20 @ 49e2768 (+ uncommitted: the public copy for GitHub); before: 2026-12-19 @ 928b36d (+ uncommitted: the built-in imports are gone, importers replace them)
---

# Third-Party Licences

The editor's own code is MIT. Everything else it ships keeps its licence, and every production build says so in `third-party-notices.txt`. The file is created by a webpack plugin, so it cannot go stale and needs no manual step.

## How it works

- `scripts/third-party-notices.cjs` (`ThirdPartyNoticesPlugin`, added in `vue.config.cjs` for `build` only) walks the modules that are really in a chunk, takes their npm packages, and writes name, version, licence, source link and the package's own licence files.
- `STATIC` in the same file lists what does not come through npm: LAME and libvorbis inside `wasm-media-encoders`, the FFmpeg of the installers, the fonts. Code that only an importer carries (the RocksmithToTab port, ww2ogg, the vendored Songsterr converter) is named in that importer's own notices: its `build.mjs` gives the plugin those entries as `others` (`architecture/importers.md` § Publishing one).
- `third-party/` holds verbatim texts that no package carries: `GPL-3.0.txt` (the LGPL-3.0 builds on it and must come with it). `importers/cdlc/third-party/` holds `RocksmithToTab-LICENSE.md` and `ww2ogg-COPYING`.
- `isAllowed` fails the build for a bundled package with no licence, or one outside `ALLOWED`. An SPDX expression passes when one side of an `OR` works. Test: `node tests/third-party-notices.js`.
- The start page links to the file (`IntroModal.vue`, `intro.licences`). In Electron the link opens a plain window from the app pack's `dist/`.

## LGPL and MPL

`peaks.js`, `waveform-data` and `@breezystack/lamejs` are LGPL-3.0, `@coderline/alphatab` is MPL-2.0. They are minified into the bundle. The LGPL's right to run the app with a modified library is met by the public source and its build commands, so **the notices are only complete once `github.com/louditude/editor` holds the code** (`open-source.md`). The header of the file names that address since 2026-12-20 (next release); 1.0.0 still names the private GitLab repository.

## FFmpeg in the installers

The Full installers carry FFmpeg as a separate program in `resources/ffmpeg/`, so nobody has to install it. It is our own audio-only build of FFmpeg 7.1.2 with LAME 3.100, made by `third-party/ffmpeg/build-ffmpeg.sh`: no `--enable-gpl`, `--enable-version3` or `--enable-nonfree`, no video, LAME the only outside library. That makes it LGPL-2.1-or-later and small.

- **Why not the `imageio-ffmpeg` binary:** the wheel's BSD-2-Clause covers its Python wrapper only. The binaries are GPL builds with x264 and x265 (49 to 88 MB), and the macOS x64 one is built with `--enable-nonfree`, which FFmpeg calls unredistributable. Measured 2026-10-30 from the three pinned wheels. Users may still download that copy from PyPI (audio from a link, the stem engine), but it must never go into an installer.
- **What ships:** `third-party/ffmpeg/source/` holds the exact source archives, `COPYING.LGPLv2.1` and `LAME-COPYING` the licences; `third-party-notices.txt` lists both. The binaries are `third-party/ffmpeg/darwin-universal/ffmpeg`, `third-party/ffmpeg/win32-x64/ffmpeg.exe` and `third-party/ffmpeg/linux-x64/ffmpeg` (2026-11-23, game ADR 0119: `build-ffmpeg-linux.sh`, the same sources and feature list read from `build-ffmpeg.sh`, built with gcc in the PC's `lt-build` WSL distro by the game repo's `tools/linux-build/build.sh ffmpeg`, linked fully static so no glibc version has to match; 5 MB).
- **Build:** run the script on a Mac with Xcode, about 10 minutes. It compiles three targets and needs no installs: Windows comes from the portable llvm-mingw. Sources and tools are pinned by SHA-256.
- **Guard:** `npm run test:ffmpeg` fails on a binary with a GPL or nonfree flag, or without `libmp3lame`, or with the path of a home folder inside (FFmpeg keeps its build folder's name; rebuilt on 2026-12-20 in `/tmp/ffmpeg-build`, the same configuration and the same output). `scripts/pack-mac.mjs` and `scripts/publish-editor.mjs` stop when the binary is missing.

- **macOS quarantine:** a browser marks every file of a downloaded DMG, and running a marked program opens Gatekeeper's "Apple could not verify" dialog in that program's name. `withoutQuarantine` in `src/audioTools/audioTools.js` clears the mark on our own tools (the bundled FFmpeg, the engine's copy, the downloaded FFmpeg and yt-dlp) before their first run, never on a tool from the user's `PATH`. On a read-only app a clean copy in the tools cache runs instead; when that fails too, the tool is skipped and the usual "FFmpeg is not installed" error shows. Whether an approved app may run a marked file without the dialog was not measured: the mark is gone before it matters.

> [!GOTCHA] Never run a marked binary on a Mac to test this, not even over SSH. The dialog opens on the screen of whoever sits there and the command hangs until they answer (2026-10-30: a test copy `/private/tmp/q-ffmpeg` did that for 7.5 minutes, and the owner took it for a problem with the app). `tests/bundled-ffmpeg.js` checks the marks without running anything.

> [!GOTCHA] The format list in the script is what the editor needs today: a new `ffmpeg` command must be checked against it, because anything left out fails at run time. The first build missed the `fd` protocol, and the stem engine's `-i -` died with "Protocol not found" while every other command worked. The Apple silicon slice has not been run yet: macm1 was unreachable.

## Stem models

The Full edition downloads the stem models on first use, so they are not in this repo, not in a build and not under MIT: `demucs-sidecar/THIRD_PARTY_NOTICES.md`.

## Where the format code came from

`old_code/js-converter`, named in many file headers, is the owner's own code (owner, 2026-10-30), written with RocksmithToTab at hand. RocksmithToTab is C#, one BSD-2-Clause licence for the whole repo. A port of BSD code must keep its notice: `importers/cdlc/third-party/RocksmithToTab-LICENSE.md`, the importer's notices and the headers of the four core files below do that.

Measured 2026-10-30 against the upstream sources: identifiers lowercased; comments, strings, language keywords and receiver names (`reader`, `r`) dropped; then the share of our tokens inside a run of 6 or more found upstream.

| File | Compared with | Tokens in shared runs |
|---|---|---|
| `src/psarc/core/rhythm-detector.js` | RocksmithToTab `RhythmDetector.cs` | 84 % |
| `src/psarc/core/score-to-gp5.js` | `GP5File.cs` | 23 % |
| `src/psarc/core/score-model.js` | `Score.cs` | 14 % |
| `src/psarc/core/rs-to-score.js` | `Converter.cs` | 13 % |
| `src/psarc/psarc-to-gp5.js` | `Converter.cs`, `PSARCBrowser.cs` | 2 % |
| `src/psarc/psarc.js`, `manifest-utils.js` | `PSARC.cs`, `PSARCBrowser.cs` | 0 % |
| `src/sng/sng-reader.js` | Toolkit `Sng2014HSL.cs` | 20 % |
| `src/sng/sng-to-song.js` | Toolkit `Song2014.cs` | 0 % |
| `src/sng/song-to-rocksmith-xml.js` | Toolkit `Song2014.cs` | 0 % |

> [!GOTCHA] `rscustom/rocksmith-custom-song-toolkit` publishes no licence, so copying its code would need permission. The only overlap in `src/sng/` is the list of fields in `sng-reader.js`: their names and order (time, measure, beat...), which is the binary layout a reader has to follow; upstream `Sng2014HSL.cs` is itself generated from a format description. The headers of `sng-reader.js` and `sng-to-song.js` still say "based on" and "minimal port", while the logic measures as unrelated. Decision 2026-10-30: no rewrite. Do not paste code from that repo: a format fact is fine, its C# is not. This is a measurement, not a legal opinion.
