---
title: Guitar Pro / MusicXML Import
type: workflow
status: stable
code:
  - src/components/Modals/ImportInstrument.vue
  - src/utils/scoreTracks.js
  - src/utils/scoreFiles.js
  - src/services/ScoreImportService.js
  - src/services/ScoreService.js
  - src/services/ScoreLoaderService.js
  - src/services/ScoreDataExtractor.js
  - src/utils/mergeNoteGroups.js
  - src/services/chords/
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
  - reference/chord-names.md
last_verified: 2026-11-23 @ e57a38d (+ uncommitted: score file per part, game T-363)
---

# Guitar Pro / MusicXML Import

**When:** adding an instrument (arrangement) from a score file: GP (Guitar Pro 7/8 `.gp`, `.gp7`), GP3, GP4, GP5, GPX or MusicXML (`.xml`, `.musicxml`). PSARC import reuses the same back half (`importTrackToProject`).
**Prerequisites:** at least one audio track (the main layout only renders once `audioCount > 0`). If sync points exist, the app asks to reset them first (`App.openImportInstrument` → `clearAllSyncPoints`).

## Steps

1. Lanes → PARTS "Import part" → `ImportInstrument.vue`. If the song already has a score file, the dialog parses one again and opens on its track list: the selected part's score file, else the newest (since 2026-11-23, game `T-363`). **Back** returns to the file picker for a part from another file (before, an open song offered only its one score file). The list is reset when the dialog closes: kept, the next open (another file, another project) listed the previous file's tracks and imported by their index (before 2026-10-23).
2. **Step 1 — file.** `parseTracks` lists tracks:
   - MusicXML: `DOMParser` over `<score-part>`; tuning per part via `Tuning.detect` (`src/utils/tuning.js`).
   - Other formats: `ScoreLoaderService.loadScore(arrayBuffer)` (AlphaTab); tuning from `track.staves[0].tuning`.
3. **Step 2 — the tracks** (several at once since 2026-11-09, owner, game ADR 0084). One row per score track: a checkbox, its name, its type. The type comes from `scoreTrackRole` (`src/utils/scoreTracks.js`): percussion (alphaTab `isPercussion`; MusicXML: a part with `<unpitched>` notes) → Drums (`4`, hits: `formats/notes-json.md`), then the name, then the MIDI program, then the strings (6 → Guitar, 4 → Bass, otherwise Piano). The name goes first because alphaTab reports a made-up tuning for keyboards (Skyfall's piano hands came out as a guitar and a bass by strings alone). A row's type can be changed, except drums. Ticked at first: tracks with notes that the game can play (not vocals or strings), not already a part of this song (the `scoreTracks` of the parts made from the same score file, found by its bytes: `projectStore.findScoreFile`). A track without notes cannot be ticked. A piano written as two tracks ("Piano (RH)", "Piano (LH)") is one row, "both hands" (`groupHandTracks`). "Hide dynamics" (MusicXML only, default on with a guitar or bass) strips `<dynamics>` blocks before import.
4. **Import** (`finishImport`): the file is loaded with every track and the **chord pass** (`applyImportChords`, `reference/chord-names.md`) names the chosen guitar and keys tracks' chords (names written anywhere in the file, in the part's frame; chords found from the notes elsewhere). Then `importTrackToProject({ source: blobURL, trackIndex, trackIndexes, instrumentType, trackName, useLoadedScore: true })` makes each part from that loaded score (the name: the track's, numbered when it repeats; keyboards get no tuning), so its notes (`chordName`) and sheets carry the names, Before that the file joins the song's score files (`projectStore.addScoreFile`, `formats/sngzip.md` § Score files): a file with the same bytes as one the song has adds the parts to that file, another file is added as `score2.<ext>`, `score3.<ext>`… (the first keeps its own name), and each new part gets that name as its `scoreFile` (`importTrackToProject({ scoreFile })`). The older parts keep their own file. A failed import shows "Could not import the part: …"; parts already made stay with the file, with none made a newly added file is taken out again (`removeScoreFile`). The score file stays the author's file (without our names; **Song info → Find chords** runs the pass again from it). The Part dialog no longer opens afterwards (2026-11-09): the first new part is picked, the song checklist's **Check the parts** opens each part. When chords were found the editor asks whether players see them (`ChordsFound.vue`).

## What `importTrackToProject` does (`src/services/ScoreImportService.js`)

1. `scoreService.calculateData(source, trackIndex, type)`:
   - Loads the score into a hidden AlphaTab instance (`ScoreLoaderService`; it also loads the music font the sheet render needs). Importing `ScoreDataExtractor` installs `bendCurve.installRawBendCapture`: every alphaTab note keeps its bend points as the file has them, before `Note.finish()` reduces typed bends to two points.
   - `extractTuning`, `extractNotes` (tick → seconds through AlphaTab's `tickCache`, tempo changes honored), `extractMeasures`, `extractBeats`, and `capo` (the first staff's capo; `calculateMergedData` takes the first track's).
   - `fixMidiNotes` fills `midi` from tuning when AlphaTab gave none; `detectTuning` when the track has no tuning.
   - `renderSheet` (`architecture/sheet-render.md`): renders the track's sheet pages (`sheet{i}_{j}.png`) with the staff display of the part (guitar / bass: tablature only; piano: standard notation only — some sources, e.g. Songsterr, store keyboards as string tracks with a TAB staff — and `applyLowRegisterClef` switches a staff to bass clef when its median pitch is below middle C and the file left every bar on the default treble clef), then builds the sheet layout (`sheetLayout`, saved as `sheet{i}.json`, `formats/sheet-json.md`). Also returns `scoreTracks` (the track index, when the whole score is loaded); `addInstrument` stores both. The groups' own `left` / `top` / `height` stay `0`.
   - **Merged parts.** With `trackIndexes` (2+ tracks, e.g. piano left and right hand as separate tracks) `calculateMergedData` is used instead: the tracks render together as one system, notes are extracted per track, and `mergeNoteGroups` (`src/utils/mergeNoteGroups.js`) joins them into one timeline; groups within 2 ms become one group; the sheet layout comes from the shared render. Needs the score loaded with every track (`useLoadedScore: true`). Used by the Songsterr import and by the Import parts dialog for a piano's two hands. Keys hands come from the track names, else by pitch (`assignTrackHands`); the Songsterr import passes `trackHands` instead (its Hand column: `"R"` / `"L"` / `null` per track, applied as is by `applyChosenHands`, since 2026-11-12).
2. Capo: the part gets the staff's capo as it is, with the staff's tuning (alphaTab keeps the open strings in the tuning and the capo in the notes' pitches: `midi` = open string + capo + fret, the game's rule). `extraCapo` is a capo the score does not carry (Songsterr: frets relative to the capo, no staff capo): it is added to the part's capo and lowers the tuning values. Before 2026-11-09 the staff's capo was dropped: the PSARC import read a `track.capo` alphaTab does not have and Import parts passed none, so a part with a capo came out with `capo: 0` and notes the game expected that many semitones lower (`sixpkiss_p.psarc`: Lead and Rhythm, capo 3).
3. `projectStore.addInstrument(...)` (also resets sync points) and `initializeBeatsIfEmpty(beats)` — the **first** imported instrument defines the project beat grid.
4. `generateInstrumentLoudnessCurve(audioIds, audios)` → `loudnessCurve` (falls back to audio 0 shifted to −14 LUFS when the instrument has no linked audio).

`importTrackToProject` preselects the part's `difficulty` from its notes (`suggestDifficultyLevel`, `reference/difficulty-estimation.md`; the PSARC and Songsterr imports go through the same function). After import, check the difficulty, tuning/capo and presets in **the Part dialog** (`EditInstrument.vue`, from the checklist or the part's lane), and the audio tracks there or in the checklist's **Parts and their tracks** (`flows/new-song.md`); saving there regenerates the loudness curve if the audio selection changed. A song recorded off A4 = 440 gets its A4 in **Song info** (`flows/export.md`), once for every part.

## Verify

- The instrument appears in the sidebar; selecting it shows the sheet with a moving cursor during playback.
- `Debug Timing` (header button, `DebugScoreTiming.vue`) compares extracted timing against AlphaTab.

## Pitfalls

> [!GOTCHA] Several techniques are lost or mis-written on the way to `notes.json` (HOPO on both notes, slide-in swapped and written as a slide out, harmonic / accent type lost, trill / ghost / let ring / whammy dropped; slide starts and bend positions were fixed 2026-09-29). Measured list: `testing/technique-test.md` and the game's `Docs/Reference/NoteImportPipeline.md` § Technique coverage.

> [!GOTCHA] Packages saved before 2026-11-23 kept one score file. A part imported from another file replaced it: the older parts kept their notes but lost their source score (their `scoreTracks` cleared since 2026-10-23), so `tools/sheet-render` skips them (their notes are not found in the newer file). Since 2026-11-23 (game `T-363`) every part keeps its own score file (`instruments[i].scoreFile`, absent = `scoreFileName`); such old parts get their source back only by importing them again from their file.

> [!GOTCHA] Tempo and time signature come from the score. If the audio does not follow the score tempo exactly, align with sync points afterwards (`flows/sync-points.md`).

- Beats are generated evenly inside each bar (`timeSignatureNumerator` beats), not from the score's beat positions.
- `hideDynamics` affects MusicXML only; GP files are imported as-is.
