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
  - src/services/partMerge/
  - src/tones/soundPresets.js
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
last_verified: 2026-12-21 @ d359bda (+ uncommitted: parts of several tracks, merged by bars, hands, copies, presets); before: 2026-12-21 @ 3d76227 (+ uncommitted: slurs and an importer's lyrics and preset changes on every pass); before: 2026-12-20 @ 3d76227 (+ uncommitted: the fixes of the bug hunt); before: 2026-12-16 @ b8a7db6 (+ uncommitted: manifestMeta.author, Song info source files, keys / drums without loudness curve); before: 2026-12-11 @ f2d17e0 (+ uncommitted game T-418: extended range imports, settings and package checks); before: 2026-12-01 @ f2d17e0
---

# Guitar Pro / MusicXML Import

**When:** adding an instrument (arrangement) from a score file: GP (Guitar Pro 7/8 `.gp`, `.gp7`), GP3, GP4, GP5, GPX or MusicXML (`.xml`, `.musicxml`). PSARC import reuses the same back half (`importTrackToProject`).
**Prerequisites:** at least one audio track (the main layout only renders once `audioCount > 0`). If sync points exist, the app asks to reset them first (`App.openImportInstrument` → `clearAllSyncPoints`).

## Steps

1. Lanes → PARTS "Import part" → `ImportInstrument.vue`. If the project already has a score file, the dialog parses it again and opens on its track list. The list is reset when the dialog closes: kept, the next open (another file, another project) listed the previous file's tracks and imported by their index (before 2026-10-23). A file still being read when the dialog closes, or when another file is picked, changes nothing (`parseRun`, since 2026-12-20).
2. **Step 1 — file.** `parseTracks` lists tracks:
   - MusicXML: `DOMParser` over `<score-part>`; tuning per part via `Tuning.detect` (`src/utils/tuning.js`).
   - Other formats: `ScoreLoaderService.loadScore(arrayBuffer)` (AlphaTab); tuning from `track.staves[0].tuning`.
3. **Step 2 — the tracks** (several at once since 2026-11-09, owner, game ADR 0084; a table with parts since 2026-12-21, owner: "everything the Songsterr import has: hands, merging and the merge conflicts"). Step 1 reads the file twice: its tracks (MusicXML: `DOMParser` over `<score-part>`, the tuning by `Tuning.detect`; GP: alphaTab's model, headless) and the score as the import will count its bars (`comparableScore`: alphaTab's `ScoreLoader` without a page, the MusicXML octave fix, the repeats written out when the import writes them out), so the bars compared here are the bars the parts are made of. One row per track: a checkbox, `#N` and its name, a note, **Type**, **Hand**, **Part** (a number). The type comes from `scoreTrackRole` (`src/utils/scoreTracks.js`): percussion (alphaTab `isPercussion` or MusicXML unpitched notes), names for keys or vocals, and then the program and the open strings for guitar and bass. Labels show the extra string count. A row's type can be changed, except drums. Ticked at first: tracks with notes that the game can play (guitar, bass, piano, drums: not vocals or other instruments, which can still be ticked as piano), not already a part of this song and not a copy (below). A track without notes cannot be ticked. **Tracks with one part number become one part** (`src/services/partMerge/scoreParts.js`, § Parts of several tracks). "Hide dynamics" (MusicXML only, default on with a guitar or bass) strips `<dynamics>` blocks before import. **Import N parts** stays off while a part mixes instruments or tracks that cannot be one part (the reason is shown).
4. **Import** (`finishImport`): the file is loaded with every track; the guitars and basses of one part become one new track of the score (`withMergedTracks`, planned again on the loaded score with the author's choices); the **chord pass** (`applyImportChords`, `reference/chord-names.md`) names the chosen guitar and keys tracks' chords (names written anywhere in the file, in the part's frame; chords found from the notes elsewhere). Then `importTrackToProject({ source: blobURL, trackIndex, trackIndexes, trackHands, instrumentType, trackName, presets, useLoadedScore: true })` makes each part from that loaded score (the name: the part's, numbered when it repeats; keyboards get no tuning; `trackIndexes` and `trackHands` for keys and drums of several tracks, merged note by note), so its notes (`chordName`) and sheets carry the names, and `projectStore.setScoreFile(file)` (replaces any previous score file; a different file also clears the older parts' `scoreTracks`, see Pitfalls). Every part gets **presets** from its tracks' sounds (§ Presets). A failed import shows "Could not import the part: …"; parts already made stay and the score file is kept for them, with none made it stays as it was. The score file stays the author's file, or the written score when the import changed it (repeats written out, below, or merged tracks added), in both cases without our names (**Song info → Find chords** runs the pass again from it). The Part dialog no longer opens afterwards (2026-11-09): the first new part is picked, the song checklist's **Check the parts** opens each part. When chords were found the editor asks whether players see them (`ChordsFound.vue`).

## Parts of several tracks

Since 2026-12-21 (owner; the rules of the Songsterr importer's window, `flows/import-songsterr.md` § Tracks merged by bars, game ADR 0086 and 0153). A score file often spreads one player's job over several tracks (the riff on one, the solo on another), writes a piano as two tracks, or keeps copies of a track for printing.

- **Part numbers.** Each track starts with its own number. A piano written as two tracks named for their hands ("Piano (RH)", "Piano (LH)", `trackHand`) starts as one part, right hand first (`initialRows`; the earlier "both hands" row is gone). The parts are listed under the table (`partsOf`): "1. Name · Type · track #3", "merged by bars #5 + #1" or "merged #2 + #3". The part's name is its first track's: by bars the track that plays most, for keys the right hand, without the hand marker when the part has both hands ("Piano (RH)" on two staves is "Piano").
- **Guitars and basses of one number: bar by bar** (`src/services/partMerge/barPlan.js`, shared with the Songsterr importer, `scoreBars.js` for an alphaTab score). Each bar comes whole from one track. Per bar: `played` (a note is struck), `held` (only a note tied in), `key` (the struck pitches at their places, so a double played alike is no conflict). A bar several tracks play differently is a **conflict**: the part's first track wins unless the author picks another in the list under the part (one row per range of bars with the same tracks, cut at section names). Under the part: how many bars of each track stay, "they never play different things in the same bar", or a warning with the bar count, and "separate parts may be better" when a track loses more than half of its bars. Different tunings, string counts or capos cannot be one part (frets mean other notes): the dialog says so and Import stays off. A part mixing instruments (a guitar and keys) is refused too.
- **The merged track** is added to the score after the file's own tracks (`withMergedTracks`, through alphaTab's JSON like the written-out repeats): the head track's staves, sound and look, each bar from the planned track, a rest bar where nobody plays. At a change of track, a note tied in from a bar not taken (and a tie on from it) is dropped, and a hammer-on or a shift / legato slide on the last beat loses its lead. The file's tracks stay as they are (bend points as the file has them are copied over: alphaTab's JSON does not carry them). The part's `scoreTracks` is the new track, and the song keeps this score as `score.gp`, so a re-render or a later part counts the same tracks.
- **Keys and drums of one number: note by note** (`calculateMergedData`, `mergeNoteGroups`), as before for a piano's two hands. **Hand** (keys rows of a part with other tracks): No hand, Right hand, Left hand, and for a track on two staves **Both hands (staves)** (the default there: staff 0 right, staff 1 left, `ScoreDataExtractor`). A track named for its hand starts with it. The choice goes to `trackHands` as is (`applyChosenHands`); one hand only gives the part no hands and the list says so. A single track needs no hand: its staves give its hands.
- **Suggestions.** "Tracks that fit together": guitars or basses with one tuning and capo that never play different things in one bar, each adding bars of its own (`suggestBarMerges`); they are merged at once (owner 2026-12-21: "include everything we can obviously play"), unticking one gives the tracks their own numbers back. "Tracks that almost fit": groups where the bars to choose are at most a tenth of the bars they play (`NEAR_FIT_CONFLICT_SHARE`, owner 2026-12-21: "show them"), with the count; never applied by themselves. Copies, tracks already a part and tracks with no notes are left out.
- **Copies** (`trackCopies`). A track whose every staff with notes is, note for note, a staff of another track of the same type, moved by whole octaves at most (one shift for the staff), is "copy of #N" and starts unticked. Found on a real file (Bohemian Rhapsody, 2026-12-21): "Piano (LH)" is the lower staff of "Piano (RH)", which holds both hands, and two "Print" tracks repeat them an octave lower. Before, "Piano (RH)" + "Piano (LH)" were grouped by their names and the left hand came out twice.
- **A part of the song already.** On the song's own score: a track whose part keeps its `scoreTracks`, or a guitar or bass with at least half of its played bars equal to such a track's (a track a merged part was made of).

## Presets

Since 2026-12-21 (owner: a preset per track by its name, switching where another track plays): `partPresets` gives every part the template chain of its tracks' sounds, the GM program and the track name (`presetsFromSchedule` and `templateKeyForSound` in `src/tones/soundPresets.js`, the rules of the Songsterr import: `flows/import-songsterr.md` § Presets; for example program 30 is Distortion, 30 named "Lead" or "Solo" the Lead, 29 Drive, a bass with pick program Bass (pick), keys by program and name, a Grand Piano part none). A part merged by bars switches at the start of the rests before each run of another track (`sourceRuns`, `runsSoundSchedule`; a switch to the same template is dropped); any other part has its first track's sound from 0:00. Drums get none. The times are score seconds (`extractMeasures`): sync points move them with the notes. Before, a part from a score file had no presets.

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
   - **Merged parts.** With `trackIndexes` (2+ tracks, e.g. piano left and right hand as separate tracks) `calculateMergedData` is used instead: the tracks render together as one system, notes are extracted per track, and `mergeNoteGroups` (`src/utils/mergeNoteGroups.js`) joins them into one timeline; groups within 2 ms become one group; the sheet layout comes from the shared render. Needs the score loaded with every track (`useLoadedScore: true`). Used by the Songsterr import and by the Import parts dialog for keys and drums of several tracks (guitars and basses get a merged track instead, § Parts of several tracks). Keys hands come from the track names, else by pitch (`assignTrackHands`); both imports pass `trackHands` instead (their Hand column: `"R"` / `"L"` / `null` per track, applied as is by `applyChosenHands`, since 2026-11-12, Import parts since 2026-12-21).
2. Capo: the part gets the staff's capo as it is, with the staff's tuning (alphaTab keeps the open strings in the tuning and the capo in the notes' pitches: `midi` = open string + capo + fret, the game's rule). `extraCapo` is a capo the score does not carry (Songsterr: frets relative to the capo, no staff capo): it is added to the part's capo and lowers the tuning values. Before 2026-11-09 the staff's capo was dropped: the PSARC import read a `track.capo` alphaTab does not have and Import parts passed none, so a part with a capo came out with `capo: 0` and notes the game expected that many semitones lower (`sixpkiss_p.psarc`: Lead and Rhythm, capo 3).
3. `projectStore.addInstrument(...)` and `initializeBeatsIfEmpty(beats)`: the **first** part defines the project's beat grid. A grid left behind by parts that were all deleted is dropped first (since 2026-12-20): it belongs to the score they came from, and another tab got its bars and tempo.
4. Guitar and bass only (`isLeveledInstrumentType`; since 2026-12-16 keys and drums get none, the game never levels them): `generateInstrumentLoudnessCurve(audioIds, audios)` → `loudnessCurve` (falls back to audio 0 shifted to −14 LUFS when the instrument has no linked audio).

`importTrackToProject` preselects the part's `difficulty` from its notes (`suggestDifficultyLevel`, `reference/difficulty-estimation.md`; the PSARC and Songsterr imports go through the same function). After import, check the difficulty, tuning/capo and presets in **the Part dialog** (`EditInstrument.vue`, from the checklist or the part's lane), and the audio tracks there or in the checklist's **Parts and their tracks** (`flows/new-song.md`); saving there regenerates the loudness curve of a guitar or bass part if the audio selection changed (keys and drums show no curve). A song recorded off A4 = 440 gets its A4 in **Song info** (`flows/export.md`), once for every part.

## Verify

- The instrument appears in the sidebar; selecting it shows the sheet with a moving cursor during playback.
- `npm run test:part-merge` (`tests/part-merge.js`): bars, conflicts and choices, ties and hammer-ons at a change of track, the merged track written as GP7 and read back, almost-fit suggestions, copies (also an octave apart, not a part that moves by octaves), the table's parts, hands and refusals, the presets of a merged part.
- Checked 2026-12-21 in headless Chrome on the dev server (Light) with a real file, `Queen - Bohemian Rhapsody (3).gp` (13 tracks) into an open song: the copies unticked, "Gtr 3 + Gtr 1" offered as almost fitting (4 bars, 124–127), applied with Gtr 1 picked for them; seven parts made with no page error: the merged guitar on its new score track 13, the piano with both hands from its staves, presets Bright Piano, Drive, Distortion, Bass (pick), none for drums; `score.gp` with the merged track. A made-up MusicXML with two guitars: merged at once. Not run: the dialog clicked by hand, a merged part in the game.
- `Debug Timing` (header button, `DebugScoreTiming.vue`) compares extracted timing against AlphaTab.

## Pitfalls

> [!GOTCHA] Several techniques are lost or mis-written on the way to `notes.json` (HOPO on both notes, slide-in swapped and written as a slide out, harmonic / accent type lost, trill / ghost / let ring / whammy dropped; slide starts and bend positions were fixed 2026-09-29). Measured list: `testing/technique-test.md` and the game's `Docs/Reference/NoteImportPipeline.md` § Technique coverage.

> [!GOTCHA] The project keeps one score file. Importing instrument B from another file makes the archive store only B's file; A's notes stay (they are already extracted) but its source score is gone, and `tools/sheet-render` cannot re-render A (its notes are not found in B's score: skipped). Since 2026-10-23 A's `scoreTracks` are cleared when B's file replaces A's, so the tool looks for A's notes instead of re-rendering B's tracks under A's index.

> [!GOTCHA] The bars of the comparison are the bars of the import only when both count repeats the same way: `comparableScore` writes them out exactly when `finishImport` does (`writesOutRepeats`), and `finishImport` plans the merge again on the score it loaded. A conflict choice is kept by its range's first bar.

> [!GOTCHA] A merged track exists only in the song's `score.gp`, after the file's tracks. Importing a part from the author's file again (step 1 with the file) does not know it; adding a part from the song's own score lists it as a part already.

> [!GOTCHA] Tempo and time signature come from the score. If the audio does not follow the score tempo exactly, align with sync points afterwards (`flows/sync-points.md`).

- Beats are generated evenly in score time inside each bar (`timeSignatureNumerator` beats), not from the score's beat positions; a tempo change inside the bar changes their distance.
- `hideDynamics` affects MusicXML only; GP files are imported as-is.
