---
title: Music Editor Documentation
type: meta
status: stable
last_verified: 2026-12-20 @ 49e2768 (+ uncommitted: the public copy for GitHub); before: 2026-12-19 @ 2fe7b14 (+ uncommitted: the Full host on dl.louditude.com); before: 2026-12-19 @ 928b36d (+ uncommitted: the built-in imports are gone, importers replace them)
---

# Music Editor Documentation

Entry point for humans and AI agents working on the Music Editor (Vue 3 + Electron content tool that produces `.sngzip` song packages for the UE game in the parent folder). Read `CONVENTIONS.md` before editing any page. Code is the source of truth; these pages describe it.

## Start here

1. `overview.md` — what the app does, stack, repo map, glossary.
2. `getting-started.md` — install, dev server, Electron, packaging.
3. `integration/game-contract.md` — what the game reads from the files we write. Read before changing any saved field.

## Page index

| Page | Type | Covers |
|---|---|---|
| `overview.md` | overview | Features, stack, repo map, glossary |
| `getting-started.md` | workflow | npm scripts, editions, packaging |
| `architecture/process-model.md` | system | Light/Full editions, platform adapters, Electron main/preload, IPC |
| `architecture/importers.md` | system | Import plugins: the Import window, package and signature, addresses and updates, sandbox, the API and song draft an importer returns, the packer |
| `architecture/updates.md` | system | Desktop updates: shell + signed app pack from `dl.louditude.com/editor` (game ADR 0146), update window, crash guard; `publish:editor` (pack, Windows, Mac and Linux installers and the download page, Light web editor; `--light-only`), rollback, keys |
| `architecture/stem-engine.md` | system | Stem separation: engine installed on demand, BS-RoFormer SW / Demucs 6s, probe and model choice, background split, IPC |
| `architecture/project-store.md` | system | `projectStore` state/API (no undo since 2026-10-29) |
| `architecture/localization.md` | system | The editor's languages (en, es, de, fr, it, uk, pl, tr, pt, ja, ko, zh-Hans, zh-Hant, ru): vue-i18n messages per namespace, language choice, coded errors from Node-side code, main process and updater texts, `npm run check:i18n` |
| `architecture/ui-theme.md` | system | The game's look (colours, fonts, dark dialogs), header, transport, DAW-style track lanes, song checklist, start page, waveform decode queue |
| `architecture/sheet-render.md` | system | Sheet PNGs + sheet coordinates (v2): alphaTab render (browser / alphaSkia), layout matching, `tools/sheet-render` |
| `open-source.md` | workflow | The public repositories on GitHub: what the export takes, cuts and refuses, how a copy is published |
| `formats/sngzip.md` | reference | `.sngzip` archive + `manifest.json` |
| `formats/notes-json.md` | reference | `notesN.json` groups and notes |
| `formats/sheet-json.md` | reference | `sheetN.json` sheet layout (v2): beats, note heads, bars |
| `formats/lighting.md` | reference | `manifestMeta.lights` |
| `formats/lyrics.md` | reference | `lyrics.json`, lyrics import (importers, GP) and the Lyrics dialog |
| `formats/preset-chain.md` | reference | Instrument presets, chain JSON, `effects.json`, `rocksmith_effects_mapping.json` |
| `flows/import-psarc.md` | workflow | CDLC (PSARC) importer: pipeline, intro cut, stems |
| `flows/import-notation.md` | workflow | GP/MusicXML import via AlphaTab, merged multi-track parts |
| `flows/import-songsterr.md` | workflow | Songsterr importer (Full edition): window, bar merges, presets, lyrics, CLI |
| `flows/new-song.md` | workflow | New song for beginners: what audio (separate tracks / split one file / keep one file), the files with track names, title, artist and the album cover found online; Song info → Find cover; the song checklist in dependency order, parts and their tracks, split after the sync, split again, drafts |
| `flows/piano-from-guitar.md` | workflow | Generate piano part (Part window of a guitar part): two hands from the guitar track, Map / Remove guitar techniques, octave choice |
| `flows/sync-points.md` | workflow | Manual/auto sync points, start-beat shift |
| `flows/trim-end.md` | workflow | Trim end (transport): every audio track cut at a new end, notes, lyrics, preset changes, light cues, bars and sync points after it removed, song length set |
| `flows/lighting-authoring.md` | workflow | LIGHTS lanes: blocks, palette, fades, lights by song sections |
| `flows/preset-lanes.md` | workflow | A part's Presets lane: switches as blocks, by song sections; the song's sections from the score |
| `flows/export.md` | workflow | Save/open `.sngzip`, preview, song length, `fix-mods-previews`, `song-length-refresh` |
| `integration/game-contract.md` | reference | Field-by-field map of what the game consumes |
| `reference/third-party-licences.md` | reference | `third-party-notices.txt` built from the bundle, the licence rule of the build, LGPL and stem models, open licence questions |
| `testing/psarc-verify.md` | workflow | Headless PSARC regression harness |
| `testing/technique-test.md` | workflow | Test song with every technique (`.gp` + game `.sngzip` + survival report) |
| `testing/detection-test.md` | workflow | One song per technique × five synthesized guitar sounds, for the game's detection tests (`DetectTest`) |
| `testing/bend-refresh.md` | workflow | `tools/bend-refresh`: re-derive bend curves of existing packages from their score |
| `testing/hands-refresh.md` | workflow | `tools/hands-refresh`: give keys parts of existing packages their hands from their score (one-hand practice) |
| `testing/preset-tools.md` | workflow | `tools/preset-refresh` (Songsterr template presets), `tools/psarc-tone-refresh` (PSARC tones) and `tools/preset-loudness-refresh` (`presets[].loudness`) on existing packages |
| `testing/psarc-tone-stats.md` | workflow | `tools/psarc-tone-stats`: statistics of every tone of a PSARC library (gear, knobs, descriptors, volume, mapping coverage) |
| `testing/tone-mapping-check.md` | workflow | `tools/tone-mapping-check`: calibrates and checks the Rocksmith tone import by measurement (game DSP batch, descriptor expectations, train / held-out split) |
| `testing/test-scripts.md` | reference | `npm run test:*` inventory and state |
| `reference/formats-ported-code.md` | reference | Ported PSARC/SNG/WEM code, dead code |
| `reference/chord-names.md` | reference | Chord names: written ones from any track in each part's pitch frame (guitar "G (F)", keys concert), chords found from the notes, the question after an import, Song info → Find chords (`src/services/chords/`) |
| `reference/difficulty-estimation.md` | reference | Automatic arrangement difficulty: criteria, model, training data, validation (`src/services/difficulty/`, `tools/difficulty/`) |
| `CHANGELOG.md` | meta | Dated doc/code change log |
| `_Deprecated/INDEX.md` | meta | Old docs → replacement pages |

## Data files in this folder

`effects.json` and `rocksmith_effects_mapping.json` are **not documentation**: `src/utils/effectsRegistry.js` and `src/utils/rocksmithGearToPresetChain.js` import them (`@/../docs/...`). Do not move or rename them without updating those imports. Described in `formats/preset-chain.md`.

## Game-side docs

The game repo (parent folder) documents the consumer side: `Docs/Reference/SngzipFormat.md`, `Docs/Reference/NotesJsonFormat.md`, `Docs/Reference/PresetChainFormat.md`, `Docs/Reference/MusicEditorIntegration.md`, and its conventions in `Docs/CONVENTIONS.md`.
