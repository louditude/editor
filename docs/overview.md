---
title: Song Editor Overview
type: overview
status: stable
code:
  - src/
  - electron/
  - package.json
related:
  - getting-started.md
  - architecture/process-model.md
  - formats/sngzip.md
  - integration/game-contract.md
last_verified: 2026-12-25 @ d41d0f6 (+ uncommitted: FeedPak Import); before: 2026-12-24 @ d41d0f6 (+ uncommitted: CON Import); before: 2026-12-24 @ d41d0f6 (+ uncommitted: sync points by the line, removed one by one, undone); before: 2026-12-24 @ d41d0f6 (+ uncommitted: the importer finds the downbeat); before: 2026-12-22 @ d359bda (+ uncommitted: playback on one clock); before: 2026-12-21 @ d359bda (+ uncommitted: Import parts with merges); before: 2026-12-20 @ 3d76227 (+ uncommitted: the name Song Editor); before: 2026-12-19 @ 81f054d (+ uncommitted: the built-in imports are gone, importers replace them; Electron 45, shell 3)
---

# Song Editor Overview

Louditude Song Editor is the content tool for the UE rhythm/instrument game in the parent folder. It builds one song package — the **`.sngzip`** — from audio and notation: notes timed to the audio, sheet images, a 30 s preview, cover, per-arrangement effect presets, loudness targets, and stage-lighting blocks. The game loads these files from its `Mods/` folder. Separate git repo, nested inside the game checkout (`music-editor/`).

Guitar and bass parts can use extended tunings. The notation import preserves 7/8-string guitars and 5/6-string basses in packages.

## Features

| Feature | Where | Page |
|---|---|---|
| New song: what audio, the files, title and cover; then the checklist in dependency order | `NewSong.vue`, `SongChecklist.vue`, `PartTracks.vue` | `flows/new-song.md` |
| Audio tracks (MP3), duration detection | `ImportAudio.vue`, `EditAudio.vue` | `formats/sngzip.md` |
| Instrument import from GP3/4/5, GPX, MusicXML via AlphaTab (notes, measures, beats, tuning, sheet PNGs); several tracks as one part (guitars by bars, keys and drums by notes), hands, copies, presets per track | `ImportInstrument.vue`, `src/services/Score*`, `src/services/partMerge/` | `flows/import-notation.md` |
| Songs of other programs and services: importers (signed packages in a sandbox, installed by the player), both editions | `ImportHub.vue`, `src/importers/`, `importers/` | `architecture/importers.md` |
| CON importer: keys, drums, real guitar and bass, stems, lyrics, cover (not published) | `importers/conpack/` | `flows/import-con.md` |
| FeedPak importer: all parts, stems, sounds by kind, lyrics, cover (not published) | `importers/feedpak/` | `flows/import-feedpak.md` |
| CDLC importer: audio, preview, cover, metadata, all arrangements, tone → presets, auto-sync, intro cut, the downbeat found by itself | `importers/cdlc/`, `src/import/`, `src/import/`, `src/import/` | |
| online tab importer (Full edition only): tracks → parts (split piano hands merged, a hand per piano track, any pitched track as piano), YouTube audio, per-bar sync, album / cover lookup; plus a CLI | `importers/online-tab/`, `src/tones/`, `tools/online-tab-import/` | |
| Stem separation into six stems with BS-RoFormer SW or Demucs `htdemucs_6s`, engine installed on first use, runs in the background after an import (Full edition); Split on any audio track, into stems or by the parts' notes (Full); Merge tracks, Merge into and Move a fragment with Ctrl+Z (both editions) | `src/stemEngine/`, `demucs-sidecar/`, `electron/stem-engine-ipc.cjs`, `StemSplit.vue`, `AudioTrackEditService.js`, `SplitStems.vue`, `MergeTracks.vue`, `src/utils/fragmentMove.js` | `architecture/stem-engine.md` |
| Waveform + sheet + note cursor playback, metronome, the part's preview (string, piano and drum voices with slides, bends, hammer-ons) | `AppContent.vue`, `src/composables/`, `src/playback/` (the song's samples and the voices), `src/utils/playbackScheduler.js` (clicks and notes on the song's clock) | `flows/sync-points.md` |
| Manual sync points (drag a beat or a point onto its hit; remove one, undo) | `src/components/lanes/SyncPointLayer.vue`, `src/services/SyncPointService.js`, `src/utils/timeScaling.js` | `flows/sync-points.md` |
| Instrument settings: audio links, difficulty, tuning/capo, presets with activation times, loudness curve | `EditInstrument.vue`, `PresetChainEditor.vue` | `formats/preset-chain.md` |
| Lighting: blocks per channel (primary / secondary / accent) on the LIGHTS lanes, drawn as the game lights them; palette from the cover | `LaneLights.vue`, `LightBlockPanel.vue`, `src/utils/lights.js`, `colorExtractor.js` | `flows/lighting-authoring.md` |
| Project info, the song's A4 (Hz, every part), cover, 30 s preview generation (from project audio, a mix of all tracks, or an upload) | `EditProject.vue`, `previewAudio.js` | `flows/export.md` |
| Save/open `.sngzip` | `EditorService.js` | `flows/export.md` |
| Debug panels (score timing, color extraction) | `DebugScoreTiming.vue`, `DebugColorExtractor.vue` | — |

There is no undo / redo (removed 2026-10-29; it was never switched on, `architecture/project-store.md`).

## Tech stack

- Vue 3 (Options API, SFCs) + Vuetify 3, Vue CLI 5 / webpack, Babel, ESLint.
- `@coderline/alphatab` — score parsing, tick timing, rendering (+ `@coderline/alphatab-webpack`).
- `peaks.js` / `waveform-data` + `konva` — waveform and points.
- `jszip` — `.sngzip` I/O. `@breezystack/lamejs` — MP3 encoding. `colorthief` — cover palette. `html2canvas`, `dom-to-image` — sheet PNG capture. Only in the CDLC importer: `pako`, `node-forge` (CDLC/note format), `parse-dds` / `decode-dxt` (cover DDS), `fast-xml-parser` (RS2014 XML). Only in the CON importer: `@wasm-audio-decoders/*` (Vorbis), `decode-dxt`. Only in the FeedPak importer: `yaml`.
- Electron 45 + electron-builder 25 (Full edition; on a Mac it needs macOS 13 or newer). Stem engine: uv + Python 3.12 + PyTorch + demucs, downloaded on first use (not bundled).

## Repository map

| Path | Content |
|---|---|
| `src/main.js`, `src/App.vue` | Bootstrap, root layout, modal orchestration |
| `src/components/` | `AppHeader`, `AppContent` (transport, track lanes, sheet), `lanes/*`, `SongChecklist`, `PresetChainEditor`, `GuitarTuningSelector`, debug panels, `Modals/*` (10 dialogs) |
| `src/store/project.js` | The reactive project store |
| `src/EditorService.js` | Save / open |
| `src/services/` | Score (AlphaTab) services, sync points, lyrics, chords, start-beat shift |
| `src/importers/` | The Import window's side: packages, sandbox, the song draft → project |
| `importers/` | Our importers: CDLC, CON (`conpack`), FeedPak, the tab site, what they share (`shared`), the ABC example, the catalogue page |
| `src/import/`, `src/import/`, `src/import/`, `src/tones/` | The importers' code (the source format / Wwise decoders, the the tab site client), also used by `tools/`; never in an app build |
| `src/tones/` | Tone templates and keys presets, generated by the game repo |
| `src/utils/` | Audio analysis (loudness, volume, preview), playback scheduling, time scaling, pitch automation, tuning, color extraction, DDS, effect registry, gear mapper |
| `src/platform/` | Light/Full edition adapters |
| `src/types/project.d.ts` | Types of the saved project |
| `electron/` | Main process + preload |
| `demucs-sidecar/` | Python side of the stem engine (`demucs_sidecar/`) and its package locks (`locks/`) |
| `src/stemEngine/` | Stem engine install and run (Node only), model choice rule |
| `scripts/` | Stem engine smoke test (`test-stem-engine.mjs`) |
| `tools/` | `cdlc-verify/` regression harness, `downbeat/` training of the CDLC importer's downbeat model, `fix-mods-previews.mjs` |
| `tests/`, `test/`, `test-*.js` | Node test scripts and fixtures |
| `docs/` | This documentation; `docs/effects.json` + the tone mapping data are **code data** imported by `src/utils/` |
| `public/` | AlphaTab worker/core, Bravura font, keys previews |
| `examples/` | Local sample PSARCs (git-ignored) |

## Glossary

| Term | Meaning |
|---|---|
| Arrangement / instrument | One playable part (Lead, Rhythm, Bass, Piano); one `instruments[]` entry + one `notesN.json` |
| Note group | All notes starting at the same time (`notes[]` element, notes in `g`) |
| Beat grid | `_beats`: per-bar beat times; `data[0]` = downbeat |
| Sync point | Anchor that stretches the timeline between neighbors |
| Edition | `light` (browser) or `full` (Electron + stem engine) build |
| CDLC / note format / encoded audio / BNK | the source format archive / binary arrangement / Wwise audio / Wwise sound bank |
| Preset chain | JSON effect chain for the game's DSP (`code` of a preset) |
