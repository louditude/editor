---
title: Test Scripts
type: reference
status: in-progress
code:
  - tests/
  - scripts/test-stem-engine.mjs
  - scripts/test-updater.mjs
  - package.json
related:
  - testing/psarc-verify.md
  - getting-started.md
last_verified: 2026-11-11 @ 7a46c7c (+ uncommitted)
---

# Test Scripts

No test framework: every test is a plain Node script using `assert` (or manual logging) and exiting non-zero on failure. Most need local sample files under the git-ignored `examples/` folder.

## Inventory

| Command | Script | Covers | State |
|---|---|---|---|
| `npm run test:project-clear` | `tests/project-store-clear.js` (with `--import ./tests/alias-register.mjs`) | `projectStore.clear()` resets beats, sync points, instruments; `initializeBeatsIfEmpty` works afterwards | Working (no fixtures) |
| `npm run test:lyrics [psarc...]` | `tests/lyrics.js` (with `--import ./tests/alias-register.mjs`) | `LyricsService`: RS vocals markup, line grouping, line editing, typed text and timing by hand, sync scaling/reset/shift, display-line rule, score lyrics via alphaTex + headless tickCache. With PSARC paths: reads their vocals/jvocals via `psarc-lyrics.js` | Working (no fixtures; PSARC args optional) |
| `npm run test:loudness-adjust` | `tests/loudness-adjust.js` (with `--import ./tests/alias-register.mjs`) | `src/utils/loudnessAdjust.js` (defaults, clamping, the target formula) and the store: a new or old part saves no `loudnessAdjust`, an adjusted one round-trips through the manifest, back to neutral drops it | Working (no fixtures) |
| `node tests/pitch-automation.js` | `tests/pitch-automation.js` | `buildPitchAutomation`, `resolveSlideTargetFret`, `prepareNotesForPlayback`, `fretToMidi` in `src/utils/pitch-automation.js` (bends/slides → pitch curve) | No npm script. Run from the repo root: if `notes0.json` exists in the CWD it is also checked (none ships with the repo; extract one from a `.sngzip`) |
| `node --import ./tests/alias-register.mjs tests/songsterr-presets.js` | `tests/songsterr-presets.js` | Songsterr presets: template per GM program, four-string bass rule, template link (hash = code) kept by the project store, manifest `updatedAt` | No npm script, no fixtures (2026-10-02) |
| `node --import ./tests/alias-register.mjs tests/preset-loudness.js` | `tests/preset-loudness.js` | `src/utils/presetLoudness.js` on synthetic 997 Hz sines (0 dBFS = −3.01 LUFS, −20 dBFS = −23.01 LUFS), zones, pooled zones, absolute / relative gate, zones < 0.4 s, source ids (the part's `audioIds`, not a stale `loudnessCurveSource`; no stem → none); the project store keeps / sets / removes `loudness` | No npm script, no fixtures (2026-10-23) |
| `node --import ./tests/alias-register.mjs tests/mp3-delay.js` | `tests/mp3-delay.js` | `pcmToMp3` drops the MP3 encoder delay: a click at 1.000 s, encoded and decoded by the stem engine's ffmpeg, lands within 2 ms at 44.1 and 48 kHz (was +25 ms) | No npm script; needs the stem engine's ffmpeg (2026-10-23) |
| `node --import ./tests/alias-register.mjs tests/preset-trim.js` | `tests/preset-trim.js` | `adjustPresetsForTrim`: the tone playing at the PSARC intro cut starts at 0, earlier changes dropped, no cut = unchanged | No npm script, no fixtures (2026-10-23) |
| `node tests/piano-from-guitar.js [song.sngzip ...]` | `tests/piano-from-guitar.js` | Piano part from a guitar part (`flows/piano-from-guitar.md`): the technique test score in both modes and octaves, GP7 export loads again, hands split at middle C (each note's `hand`), a piano beat at every pitched guitar beat, grace notes only when mapped, dead notes left out, sheet matches every group and note; with songs also their guitar parts | No npm script, no fixtures (2026-11-05) |
| `npm run test:piano-hands` | `tests/piano-hands.js` (with `--import ./tests/alias-register.mjs`) | Piano hands (`formats/notes-json.md`, `hand`): track names as whole words, merged tracks by name and by pitch, staves kept, `finalizeHands` only on keys parts with both hands, swap, split by pitch, counts | Working, no fixtures (2026-11-07) |
| `node tests/song-checklist.js` | `tests/song-checklist.js` | The song checklist's steps per kind and their rules (`src/services/songChecklist.js`), the required steps a draft names, the first guess of a part's tracks (`src/utils/partTracks.js`), what a score track is and a piano's two hands (`src/utils/scoreTracks.js`) | No npm script, no fixtures (2026-11-09) |
| `node tests/new-song-names.js` | `tests/new-song-names.js` | New song's guesses from file names (`src/utils/newSongNames.js`): track names without what the files share, "Track 1" / "Track 2" kept whole, artist and title from "Artist - Title", a leading track number, several files | No npm script, no fixtures (2026-11-09) |
| `node tests/playback-scheduler.js` | `tests/playback-scheduler.js` | `createSongScheduler` on a fake audio clock: each sound at the context time heard with its song time, ahead of the song, late ones played at once (< 50 ms) or skipped, a seek silences the scheduled ones, silent events, playback rate, the latency fallback | No npm script, no fixtures (2026-10-23) |
| `node tests/song-length.js` | `tests/song-length.js` | `src/utils/songLength.js` (game `T-259`): the song length is the longest track (ms precision, none measured → none), `m:ss.t` display, notes at / after the end (a tail past it is fine), the save warnings (unreadable track, tracks more than 1 s apart, notes after the end, no length → no note check) | No npm script, no fixtures (2026-10-28) |
| `node tests/third-party-notices.js` | `tests/third-party-notices.js` | The licence rule of the build (`isAllowed` in `scripts/third-party-notices.cjs`): permissive, LGPL and MPL pass, an `OR` with one allowed side passes, GPL, AGPL, no licence fail | No npm script, no fixtures (2026-10-30) |
| `npm run test:bar-merge` | `tests/songsterr-bar-merge.js` (with `--import ./tests/alias-register.mjs`) | Guitars and basses merged by bars (`flows/import-songsterr.md`): a bar's content, which track plays each bar, conflicts and choices, doubles, suggestions, ties and hammer-ons at a change of track, presets following the bars, the whole way through the converter and the note extractor; piano hands: a resting hand's bar stop takes no notes | No network, no fixtures (2026-11-09) |
| `npm run test:chords` | `tests/chord-names.js` (with `--import ./tests/alias-register.mjs`) | Chord names (`reference/chord-names.md`): Rocksmith spellings (`EbMaj7`, `C/E(no 5)`), `SHAPE_QUALITIES` suffixes parsing back to their intervals, `chordFromPitches` on open chords, inversions, two notes; the timeline's shapes without a name (own name, partial shape goes on, break to the detector, octave, bass) | No fixtures (2026-11-09) |
| `node tests/songsterr-url.js` | `tests/songsterr-url.js` | `parseSongsterrUrl`: the `-s<id>` part of a link, also with a `t<track>` suffix, a query or a hash; a bare id | No npm script, no fixtures (2026-10-23) |
| `node tests/songsterr-tools.js` | `tests/songsterr-tools.js` | `ensureYouTubeTools`, `installYtDlp`: a missing tool is fetched, one already there is not; no connection, an HTTP error, Cancel, a copy that does not start | No npm script. `fetch` is replaced and a copy of Node plays the tool, so the real tools never run; temp home (2026-11-03) |
| `node tests/songsterr-tracks.js` | `tests/songsterr-tracks.js` | `parseTrackName` (hand markers with and without brackets, none on `Rhythm` / `Synth Lead`), `describeTracks` (Feeling Good's `Piano LH` / `Piano RH` become one part, right hand first), `sheetTrackOrder` (the high track on top, a track without notes last, only piano parts) | No npm script, no fixtures (2026-10-30) |
| `node --import ./tests/alias-register.mjs tests/drum-hits.js` | `tests/drum-hits.js` | Drum parts (game `T-217`): a percussion score built on the alphaTab model → `ScoreDataExtractor` hits (pieces, hi-hat states, rim shot, ride bell, before-beat and on-beat flams on the grid, ghost / accent velocity, cowbell dropped, no `hidden`), Guitar Pro 7 track articulations by id / output key, tom lanes, velocity of extended dynamics, sheet matching by pitch, percussion clef, drum stem, drums difficulty (a slow 8th beat rates easy, 16ths with double kick harder) | No npm script, no fixtures (2026-10-09) |
| `node tests/bend-curve.js` | `tests/bend-curve.js` | `src/services/bendCurve.js` (clean, raw points, tied-chain merge: continued release, restated bend, span over unbent tied notes, vibrato stop, jump after an unbent note) and `ScoreDataExtractor` end to end from alphaTex `be` (exact) bends | No npm script, no fixtures |
| `npm run test:stems [audio]` | `scripts/test-stem-engine.mjs` | Stem engine end to end: installs it when missing (≈ 1 GB, ≈ 3.6 GB with CUDA), checks that the engine's own ffmpeg writes MP3 and uses only it, probes, splits with both models, checks six non-empty stems of the input's length. One more split with a move: five stems, `manifest.moves`, a chain of moves refused. Without an argument it synthesizes a 40 s signal. `MUSIC_EDITOR_STEM_ENGINE_DIR` / `MUSIC_EDITOR_STEM_ENGINE_VARIANT` pick the folder / package set | Working on Windows (CUDA and CPU sets) and on both Mac sets (`mac-x64` on mac2019, `mac-arm64` on an M1 Pro), 2026-10-23 |
| `npm run test:guitar-split` | `scripts/test-guitar-split.mjs` | Guitar split end to end through the engine: a synthesized guitar stem (Lead left, Rhythm right, 10 s in unison) → tracks Lead, Rhythm, Lead & Rhythm, each part pointed at its own + the shared one, each on its side, the shared stretch found. Needs the engine installed | Working on Windows CUDA, 2026-10-23 |
| `npm run test:updater` | `scripts/test-updater.mjs` | Desktop updates (`shell/updater-core.cjs`) against a local HTTP server with throwaway keys: signed manifest (either trusted key), update / none / installer decisions, delta install (only changed files downloaded), edited manifest, unknown key, other channel, unsafe paths, tampered blob (no pack, no `.part` left), stalled download, offline, crash guard (two unfinished launches → bad → previous pack), pruning. Run by `publish:editor` | Working, no fixtures, no network (2026-10-23) |
| `npm run test:stem-apply` | `tests/stem-apply.js` | `applyStemsToProject` (mix → six stems, `audioIds` per part type, lyrics → Vocals, active audio, `audioRevision`, dropped when the mix left the project, missing stem; with a guitar split: tracks named after the parts, shared track, a part left out → all guitar tracks, "Guitar other", Other replaced; with moved stems: no track, the parts on the target; the rules of `stemMoves.js`), `guitarTrackBudget`, `guitarPartsForSplit`, `guitarArrangementCount` and the model choice rule of `src/stemEngine/choice.js` | Working, no fixtures (2026-10-23) |
| `node tools/psarc-verify/verify.mjs` | `tools/psarc-verify/` | Full PSARC import regression | Working; see `testing/psarc-verify.md` |
| `node --import ./tests/alias-register.mjs tools/psarc-verify/tones.mjs <folder>` | `tools/psarc-verify/tones.mjs` | PSARC tones → presets: no lost tone change, only registered effects, no unmapped gear | Working (2026-10-02); see `testing/psarc-verify.md` |
| `node tools/songsterr-import/verify.mjs [songIds…] [--json]` | `tools/songsterr-import/verify.mjs` | Songsterr import: every bar lands on its clip point, no lost / negative / backwards note times. Downloads notation and grids from Songsterr (network, no audio) | Ported 2026-09-27, not run since; see `flows/import-songsterr.md` |

The three MusicXML-era scripts (`test:tuning` → `tests/tuning.js`, `test:psarc` → `test-psarc-import.js`, `test:psarc-to-musicxml` → `test-psarc-to-musicxml.js`) were **deleted 2026-09-25**, along with their npm scripts and the `tests/tuning.js` fixture. They predated the GP5/AlphaTab pipeline and imported removed modules (`src/rs2014/index.js`, `src/psarc/psarc-to-musicxml-cli.js`); use `psarc-verify` and `test:project-clear` instead.

Fixtures: `tests/test.json`. The repo holds no third-party songs: the sample exports (`notes0.json`, `test/input.xml`, `test/notes0.json`, `tmp_stem.mp3`) left it on 2026-10-30, see `tools/technique-test/` for an own score.

## Lint

`npm run lint` — `vue-cli-service lint`, ESLint `plugin:vue/vue3-essential` + `eslint:recommended`, with `no-unused-vars`, `no-unreachable`, `vue/no-unused-components`, `vue/multi-word-component-names` off. `electron/` and `src/libs/` are ignored (`.eslintignore`).

## Pitfalls

> [!PLANNED] Candidates: add `test:psarc-verify` and `test:pitch-automation` npm scripts.
