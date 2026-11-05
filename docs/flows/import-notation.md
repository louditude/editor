---
title: Guitar Pro / MusicXML Import
type: workflow
status: stable
code:
  - src/components/Modals/ImportInstrument.vue
  - src/services/ScoreImportService.js
  - src/services/ScoreService.js
  - src/services/ScoreLoaderService.js
  - src/services/ScoreDataExtractor.js
  - src/utils/mergeNoteGroups.js
  - src/utils/tuning.js
  - src/utils/loudnessAnalysis.js
related:
  - formats/notes-json.md
  - flows/import-psarc.md
  - flows/sync-points.md
  - flows/import-songsterr.md
  - flows/piano-from-guitar.md
  - architecture/project-store.md
  - architecture/sheet-render.md
last_verified: 2026-10-23 @ 3f402f6
---

# Guitar Pro / MusicXML Import

**When:** adding an instrument (arrangement) from a score file: GP (Guitar Pro 7/8 `.gp`, `.gp7`), GP3, GP4, GP5, GPX or MusicXML (`.xml`, `.musicxml`). PSARC import reuses the same back half (`importTrackToProject`).
**Prerequisites:** at least one audio track (the main layout only renders once `audioCount > 0`). If sync points exist, the app asks to reset them first (`App.openImportInstrument` → `clearAllSyncPoints`).

## Steps

1. Lanes → PARTS "Import part" → `ImportInstrument.vue`. If the project already has a score file, the dialog parses it again and opens on its track list. The list is reset when the dialog closes: kept, the next open (another file, another project) listed the previous file's tracks and imported by their index (before 2026-10-23).
2. **Step 1 — file.** `parseTracks` lists tracks:
   - MusicXML: `DOMParser` over `<score-part>`; tuning per part via `Tuning.detect` (`src/utils/tuning.js`).
   - Other formats: `ScoreLoaderService.loadScore(arrayBuffer)` (AlphaTab); tuning from `track.staves[0].tuning`.
3. **Step 2 — track + type.** A percussion track (alphaTab `isPercussion`; MusicXML: a part with `<unpitched>` notes) → Drums (`4`, hits: `formats/notes-json.md`). Otherwise the type list is derived from the tuning length: 6 strings → Guitar (`1`), 4 → Bass (`2`), otherwise Piano (`0`). "Hide dynamics indications" (default on for guitar/bass) strips `<dynamics>` blocks from MusicXML before import.
4. **Import** (`finishImport`): `importTrackToProject({ source: blobURL, trackIndex, instrumentType })`, then `projectStore.setScoreFile(file)` (replaces any previous score file; a different file also clears the older parts' `scoreTracks`, see Pitfalls). A failed import shows "Could not import the part: …" and leaves the score file as it was. Afterwards the Part dialog opens for the new instrument.

## What `importTrackToProject` does (`src/services/ScoreImportService.js`)

1. `scoreService.calculateData(source, trackIndex, type)`:
   - Loads the score into a hidden AlphaTab instance (`ScoreLoaderService`; it also loads the music font the sheet render needs). Importing `ScoreDataExtractor` installs `bendCurve.installRawBendCapture`: every alphaTab note keeps its bend points as the file has them, before `Note.finish()` reduces typed bends to two points.
   - `extractTuning`, `extractNotes` (tick → seconds through AlphaTab's `tickCache`, tempo changes honored), `extractMeasures`, `extractBeats`.
   - `fixMidiNotes` fills `midi` from tuning when AlphaTab gave none; `detectTuning` when the track has no tuning.
   - `renderSheet` (`architecture/sheet-render.md`): renders the track's sheet pages (`sheet{i}_{j}.png`) with the staff display of the part (guitar / bass: tablature only; piano: standard notation only — some sources, e.g. Songsterr, store keyboards as string tracks with a TAB staff — and `applyLowRegisterClef` switches a staff to bass clef when its median pitch is below middle C and the file left every bar on the default treble clef), then builds the sheet layout (`sheetLayout`, saved as `sheet{i}.json`, `formats/sheet-json.md`). Also returns `scoreTracks` (the track index, when the whole score is loaded); `addInstrument` stores both. The groups' own `left` / `top` / `height` stay `0`.
   - **Merged parts.** With `trackIndexes` (2+ tracks, e.g. piano left and right hand as separate tracks) `calculateMergedData` is used instead: the tracks render together as one system, notes are extracted per track, and `mergeNoteGroups` (`src/utils/mergeNoteGroups.js`) joins them into one timeline; groups within 2 ms become one group; the sheet layout comes from the shared render. Needs the score loaded with every track (`useLoadedScore: true`). Used by the Songsterr import; the Import part dialog imports one track at a time.
2. Capo: tuning values are lowered by `capo`.
3. `projectStore.addInstrument(...)` (also resets sync points) and `initializeBeatsIfEmpty(beats)` — the **first** imported instrument defines the project beat grid.
4. `generateInstrumentLoudnessCurve(audioIds, audios)` → `loudnessCurve` (falls back to audio 0 shifted to −14 LUFS when the instrument has no linked audio).

`importTrackToProject` preselects the part's `difficulty` from its notes (`suggestDifficultyLevel`, `reference/difficulty-estimation.md`; the PSARC and Songsterr imports go through the same function). After import, link audio tracks, check the difficulty, tuning/Hz/capo and presets in **the Part dialog** (`EditInstrument.vue`); saving there regenerates the loudness curve if the audio selection changed.

## Verify

- The instrument appears in the sidebar; selecting it shows the sheet with a moving cursor during playback.
- `Debug Timing` (header button, `DebugScoreTiming.vue`) compares extracted timing against AlphaTab.

## Pitfalls

> [!GOTCHA] Several techniques are lost or mis-written on the way to `notes.json` (HOPO on both notes, slide-in swapped and written as a slide out, harmonic / accent type lost, trill / ghost / let ring / whammy dropped; slide starts and bend positions were fixed 2026-09-29). Measured list: `testing/technique-test.md` and the game's `Docs/Reference/NoteImportPipeline.md` § Technique coverage.

> [!GOTCHA] The project keeps one score file. Importing instrument B from another file makes the archive store only B's file; A's notes stay (they are already extracted) but its source score is gone, and `tools/sheet-render` cannot re-render A (its notes are not found in B's score: skipped). Since 2026-10-23 A's `scoreTracks` are cleared when B's file replaces A's, so the tool looks for A's notes instead of re-rendering B's tracks under A's index.

> [!GOTCHA] Tempo and time signature come from the score. If the audio does not follow the score tempo exactly, align with sync points afterwards (`flows/sync-points.md`).

- Beats are generated evenly inside each bar (`timeSignatureNumerator` beats), not from the score's beat positions.
- `hideDynamics` affects MusicXML only; GP files are imported as-is.
