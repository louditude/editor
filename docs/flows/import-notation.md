---
title: Guitar Pro / MusicXML Import
type: workflow
status: stable
code:
  - src/components/Modals/ImportInstrument.vue
  - src/utils/scoreTracks.js
  - src/services/ScoreImportService.js
  - src/services/ScoreService.js
  - src/services/ScoreLoaderService.js
  - src/services/ScoreDataExtractor.js
  - src/services/scoreRepeats.js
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
last_verified: 2026-12-21 @ c9c3da0 (+ uncommitted: slurs and an importer's lyrics and preset changes on every pass); before: 2026-12-20 @ c9c3da0 (+ uncommitted: the fixes of the bug hunt); before: 2026-12-16 @ 2da6049 (+ uncommitted: manifestMeta.author, Song info source files, keys / drums without loudness curve); before: 2026-12-11 @ 16f0e8f (+ uncommitted game T-418: extended range imports, settings and package checks); before: 2026-12-01 @ 16f0e8f
---

# Guitar Pro / MusicXML Import

**When:** adding an instrument (arrangement) from a score file: GP (Guitar Pro 7/8 `.gp`, `.gp7`), GP3, GP4, GP5, GPX or MusicXML (`.xml`, `.musicxml`). PSARC import reuses the same back half (`importTrackToProject`).
**Prerequisites:** at least one audio track (the main layout only renders once `audioCount > 0`). If sync points exist, the app asks to reset them first (`App.openImportInstrument` → `clearAllSyncPoints`).

## Steps

1. Lanes → PARTS "Import part" → `ImportInstrument.vue`. If the project already has a score file, the dialog parses it again and opens on its track list. The list is reset when the dialog closes: kept, the next open (another file, another project) listed the previous file's tracks and imported by their index (before 2026-10-23). A file still being read when the dialog closes, or when another file is picked, changes nothing (`parseRun`, since 2026-12-20).
2. **Step 1 — file.** `parseTracks` lists tracks:
   - MusicXML: `DOMParser` over `<score-part>`; tuning per part via `Tuning.detect` (`src/utils/tuning.js`).
   - Other formats: `ScoreLoaderService.loadScore(arrayBuffer)` (AlphaTab); tuning from `track.staves[0].tuning`.
3. **Step 2 — the tracks** (several at once since 2026-11-09, owner, game ADR 0084). One row per score track: a checkbox, its name, its type. The type comes from `scoreTrackRole` (`src/utils/scoreTracks.js`): percussion (alphaTab `isPercussion` or MusicXML unpitched notes), names for keys or vocals, and then the program and the open strings for guitar and bass. Labels show the extra string count. A row's type can be changed, except drums. Ticked at first: tracks with notes that the game can play (not vocals or strings), not already a part of this song. A track without notes cannot be ticked. A piano written as two tracks ("Piano (RH)", "Piano (LH)") is one row, "both hands" (`groupHandTracks`). "Hide dynamics" (MusicXML only, default on with a guitar or bass) strips `<dynamics>` blocks before import.
4. **Import** (`finishImport`): the file is loaded with every track and the **chord pass** (`applyImportChords`, `reference/chord-names.md`) names the chosen guitar and keys tracks' chords (names written anywhere in the file, in the part's frame; chords found from the notes elsewhere). Then `importTrackToProject({ source: blobURL, trackIndex, trackIndexes, instrumentType, trackName, useLoadedScore: true })` makes each part from that loaded score (the name: the track's, numbered when it repeats; keyboards get no tuning), so its notes (`chordName`) and sheets carry the names, and `projectStore.setScoreFile(file)` (replaces any previous score file; a different file also clears the older parts' `scoreTracks`, see Pitfalls). A failed import shows "Could not import the part: …"; parts already made stay and the score file is kept for them, with none made it stays as it was. The score file stays the author's file, or the written-out score when it has repeats (below), in both cases without our names (**Song info → Find chords** runs the pass again from it). The Part dialog no longer opens afterwards (2026-11-09): the first new part is picked, the song checklist's **Check the parts** opens each part. When chords were found the editor asks whether players see them (`ChordsFound.vue`).

## Extended tunings

`isBassTuning` is shared by notation, Guitar Pro conversion and Songsterr. A bass GM program wins for a string track. Without a program or with a guitar program, four and five strings count as bass and six strings count as bass when the lowest is at most MIDI 28 and the highest is at most 48. Seven and eight strings use the guitar family. A standard Bass VI (MIDI 28 to 52) requires a bass GM program to import as bass.

MusicXML reads the open pitches by tab line from the thickest string. For each supported count it compares the first open pitch to that family's standard one octave up. In the notation import, the detected written octave is removed from matching AlphaTab staff tunings before pitch extraction. The manifest writes the effective tuning thinnest first. Keep the MusicXML MIDI program for a written-octave six-string bass so its tuning can be identified as bass before lowering it.

## Repeats are written out

The game and the editor count a song's bars as they are played: bar N of the notes is bar N of `_beats`, of the sheet layout and of the bar numbers, and every bar has one start time. So an import writes the score out first (`loadScore(…, { repeatsWrittenOut: true })` → `writeOutRepeats`, `src/services/scoreRepeats.js`, since 2026-12-20): one bar of the score per bar played, in alphaTab's own playing order (repeats, alternate endings, D.C. / D.S. / Coda / Fine), simile marks replaced by the bars they stand for, the repeat signs gone. `|: 1 2 3 :| 4 5` gives 8 bars. A note tied over a jump is struck again when nothing of its pitch sounds there. Slurs of a MusicXML file go to every pass that plays their bars one after the other (`copySlurs`; a slur over a repeat's end only on the last pass). Before 2026-12-21 they were lost, and the end note of one kept its mark without a start, which stopped the drawing of the staff (alphaTab reads the start's id).

- The song then keeps the **written-out score** as `score.gp` instead of the author's file: everything that reads the score later (Find chords, a part added from it, `tools/sheet-render`, the game's own sheet render) has to count the same bars. A score without repeats stays the author's file.
- A part added from the song's own score, while the song has parts, is never written out: songs imported before 2026-12-20 keep a score with repeats and parts charted once, and the new part has to match them. To chart the repeats of such a song, delete its parts and import the author's file again.
- An importer's song goes the same way; its `barStarts` per written bar are filled up for the later passes (`playedBarStarts`, `architecture/importers.md`), and its lyrics and preset changes, timed on the written bars, go on every pass of their bar (`draftTimesOnEveryPass`, since 2026-12-21; before, the later passes had no words and no sound switches).
- Lyrics read from a score (`loadScoreLyrics`) are always taken from the written-out one: they are kept by time.
- Before: the later passes were missing (an empty gap in the notes), and the bars after a repeat stood at the wrong index.

## What `importTrackToProject` does (`src/services/ScoreImportService.js`)

1. `scoreService.calculateData(source, trackIndex, type)`:
   - Loads the score into a hidden AlphaTab instance (`ScoreLoaderService`; it also loads the music font the sheet render needs). Importing `ScoreDataExtractor` installs `bendCurve.installRawBendCapture`: every alphaTab note keeps its bend points as the file has them, before `Note.finish()` reduces typed bends to two points.
   - `extractTuning`, `extractNotes` (tick → seconds through AlphaTab's `tickCache`; `ticksToSeconds` adds up the stretches between the tempo changes, wherever in a bar they stand, since 2026-12-20: a change inside a bar was applied from the bar's start before, so the bar's beats ran backwards), `extractMeasures`, `extractBeats`, and `capo` (the first staff's capo; `calculateMergedData` takes the first track's).
   - `fixMidiNotes` fills `midi` from tuning when AlphaTab gave none; `detectTuning` when the track has no tuning.
   - `renderSheet` (`architecture/sheet-render.md`): renders the track's sheet pages (`sheet{i}_{j}.png`) with the staff display of the part (guitar / bass: tablature only; piano: standard notation only — some sources, e.g. Songsterr, store keyboards as string tracks with a TAB staff — and `applyLowRegisterClef` switches a staff to bass clef when its median pitch is below middle C and the file left every bar on the default treble clef), then builds the sheet layout (`sheetLayout`, saved as `sheet{i}.json`, `formats/sheet-json.md`). Also returns `scoreTracks` (the track index, when the whole score is loaded); `addInstrument` stores both. Option `sheetLyrics` draws the song's lyrics on the sheet (only the Songsterr import passes it; a score file's own lyrics stay on its vocal track, `architecture/sheet-render.md`). The groups' own `left` / `top` / `height` stay `0`.
   - **Merged parts.** With `trackIndexes` (2+ tracks, e.g. piano left and right hand as separate tracks) `calculateMergedData` is used instead: the tracks render together as one system, notes are extracted per track, and `mergeNoteGroups` (`src/utils/mergeNoteGroups.js`) joins them into one timeline; groups within 2 ms become one group; the sheet layout comes from the shared render. Needs the score loaded with every track (`useLoadedScore: true`). Used by the Songsterr import and by the Import parts dialog for a piano's two hands. Keys hands come from the track names, else by pitch (`assignTrackHands`); the Songsterr import passes `trackHands` instead (its Hand column: `"R"` / `"L"` / `null` per track, applied as is by `applyChosenHands`, since 2026-11-12).
2. Capo: the part gets the staff's capo as it is, with the staff's tuning (alphaTab keeps the open strings in the tuning and the capo in the notes' pitches: `midi` = open string + capo + fret, the game's rule). `extraCapo` is a capo the score does not carry (Songsterr: frets relative to the capo, no staff capo): it is added to the part's capo and lowers the tuning values. Before 2026-11-09 the staff's capo was dropped: the PSARC import read a `track.capo` alphaTab does not have and Import parts passed none, so a part with a capo came out with `capo: 0` and notes the game expected that many semitones lower (`sixpkiss_p.psarc`: Lead and Rhythm, capo 3).
3. `projectStore.addInstrument(...)` and `initializeBeatsIfEmpty(beats)`: the **first** part defines the project's beat grid. A grid left behind by parts that were all deleted is dropped first (since 2026-12-20): it belongs to the score they came from, and another tab got its bars and tempo.
4. Guitar and bass only (`isLeveledInstrumentType`; since 2026-12-16 keys and drums get none, the game never levels them): `generateInstrumentLoudnessCurve(audioIds, audios)` → `loudnessCurve` (falls back to audio 0 shifted to −14 LUFS when the instrument has no linked audio).

`importTrackToProject` preselects the part's `difficulty` from its notes (`suggestDifficultyLevel`, `reference/difficulty-estimation.md`; the PSARC and Songsterr imports go through the same function). After import, check the difficulty, tuning/capo and presets in **the Part dialog** (`EditInstrument.vue`, from the checklist or the part's lane), and the audio tracks there or in the checklist's **Parts and their tracks** (`flows/new-song.md`); saving there regenerates the loudness curve of a guitar or bass part if the audio selection changed (keys and drums show no curve). A song recorded off A4 = 440 gets its A4 in **Song info** (`flows/export.md`), once for every part.

## Verify

- The instrument appears in the sidebar; selecting it shows the sheet with a moving cursor during playback.
- `Debug Timing` (header button, `DebugScoreTiming.vue`) compares extracted timing against AlphaTab.

## Pitfalls

> [!GOTCHA] Several techniques are lost or mis-written on the way to `notes.json` (HOPO on both notes, slide-in swapped and written as a slide out, harmonic / accent type lost, trill / ghost / let ring / whammy dropped; slide starts and bend positions were fixed 2026-09-29). Measured list: `testing/technique-test.md` and the game's `Docs/Reference/NoteImportPipeline.md` § Technique coverage.

> [!GOTCHA] The project keeps one score file. Importing instrument B from another file makes the archive store only B's file; A's notes stay (they are already extracted) but its source score is gone, and `tools/sheet-render` cannot re-render A (its notes are not found in B's score: skipped). Since 2026-10-23 A's `scoreTracks` are cleared when B's file replaces A's, so the tool looks for A's notes instead of re-rendering B's tracks under A's index.

> [!GOTCHA] Tempo and time signature come from the score. If the audio does not follow the score tempo exactly, align with sync points afterwards (`flows/sync-points.md`).

- Beats are generated evenly in score time inside each bar (`timeSignatureNumerator` beats), not from the score's beat positions; a tempo change inside the bar changes their distance.
- `hideDynamics` affects MusicXML only; GP files are imported as-is.
