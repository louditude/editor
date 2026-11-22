---
title: Piano Part from a Guitar Part
type: workflow
status: stable
code:
  - src/services/pianoPart/guitarToPiano.js
  - src/services/pianoPart/PianoPartService.js
  - src/services/chords/ProjectChordService.js
  - src/components/Modals/GeneratePianoPart.vue
  - src/components/Modals/EditInstrument.vue
  - src/App.vue
  - src/locales/en/pianoPart.json
  - tests/piano-from-guitar.js
related:
  - flows/import-notation.md
  - flows/sync-points.md
  - architecture/sheet-render.md
  - architecture/project-store.md
  - formats/notes-json.md
  - reference/chord-names.md
last_verified: 2026-11-23 @ e57a38d (+ uncommitted: score file per part, game T-363)
---

# Piano Part from a Guitar Part

**When:** a song has a guitar part and the author wants a piano part with the same music (owner, 2026-11-05). Both editions (the code runs in the renderer).
**Prerequisites:** a guitar part (`type` 1) and its own score file (`projectStore.getPartScore`: the part's `scoreFile`, else the song's first; game `T-363`) holding that part's track: the part's `scoreTracks`, or found by its notes (`detectScoreTracks`, at least 60 % of them, as in `tools/sheet-render`).

## Steps

1. Part window of a guitar part (`EditInstrument.vue`) → **Generate piano part** (under the tuning). Unsaved changes in the Part window are dropped; the dialog says so.
2. `GeneratePianoPart.vue` reads the part (`inspectGuitarPart`: loads the guitar part's score file, `countGuitarTechniques` on the guitar track) and asks:
   - **Octave:** one octave up (default: as guitar music is written, `octaveShift` 12) or as the guitar sounds (0). Owner's idea: ask the author rather than fix it.
   - **Techniques**, only when the part has some: chips with the count of each, then **Map to piano** (default) or **Remove**. The question is asked only for the techniques the answer changes (bend, harmonic, palm mute, tremolo picking); with only slides, hammer-ons and the like the chips are shown and no question. Dead notes are always left out (they have no pitch).
3. **Generate** (`generatePianoPart`, about 3 s for a 4-minute song):
   1. `appendPianoTrack` (`guitarToPiano.js`) appends a two-staff piano track to the loaded alphaTab score: the guitar's staff 0 beat for beat (duration, dots, tuplets, grace type, dynamics, every voice), each note at its sounding pitch (`realValueWithoutHarmonic`) + the capo the score lacks (`pitchOffset`, `extraCapoFromProject` over the parts of that score file: a Songsterr part keeps its capo on the part, not in the score) + `octaveShift`, folded by octaves into A0..C8. Before 2026-11-06 a piano made from a Songsterr guitar with a capo came out lower by the capo. A note goes to the right hand (treble clef) from middle C (MIDI 60) up, otherwise to the left hand (bass clef); the other hand gets a rest of the same length. Ties stay ties when both notes land in the same hand and voice.
   2. The **chord pass** (`applyImportChords`, `reference/chord-names.md`) names the new track's chords: the guitar's written names moved to concert pitch, chords found from the notes elsewhere. The score is exported as Guitar Pro 7 (`exportScoreGp7`) and loaded again, then `ScoreService.calculateData(…, PIANO, { useLoadedScore: true })` makes the notes, sheet pages and `sheet{i}.json` like any piano import.
   3. `addInstrument` adds **Piano (*guitar part name*)** after the other parts with the guitar's `audioIds` and `measures`, no presets (the game's default piano), a suggested difficulty and a loudness curve. `addInstrument` clears sync points; they are put back, and the notes are moved onto the project timing by the guitar part's own groups (`timeMapFromGroups`: `originalTime` → `time`, linear between groups), so the piano plays exactly where the guitar does. `notesOriginal` keeps score time.
   4. The guitar's score file is replaced by the export (`replaceScoreFile`) and the piano part gets the same `scoreFile`. A Guitar Pro 7 export of a file with another format gets a `.gp` name (`score.gp5` → `score.gp`, `score2.gp5` → `score2.gp`, or the next free `score{N}.gp`) and the parts of that file follow it. The new track is appended, so every part of that file keeps its track number; the song's other score files stay as they are. Before 2026-11-23 the song's one score file became `score.gp`.
4. The Part window of the new part opens (`EditInstrument` emits `open-part`, `App.openGeneratedPart`). When chords were found, the editor asks whether players see them (`ChordsFound.vue`).

## Techniques

| Guitar | Map to piano | Remove |
|---|---|---|
| Bend (rising) | Grace note (before the beat) at the pitch it starts from, main note at the highest bent pitch | Fretted pitch |
| Pre-bend, release | Main note at the highest bent pitch, no grace note | Fretted pitch |
| Natural / artificial harmonic | The pitch it sounds (alphaTab `realValue`) | Fretted pitch |
| Pinch / tap / semi / feedback harmonic | Fretted pitch | Fretted pitch |
| Palm mute | Staccato | Plain note |
| Tremolo picking | Tremolo | Plain note |
| Slide, vibrato, hammer-on / pull-off, tapping, slap / pop, let ring | Plain notes (a slide's landing note is already a note of its own) | Plain notes |
| Dead note | Left out | Left out |

Staccato, ghost notes and accents written on the guitar notes are kept in both modes.

## Verify

- `node tests/piano-from-guitar.js [song.sngzip ...]`: on `tools/technique-test/all-techniques.gp` in both modes and octaves (plus the guitar parts of the given songs): the GP7 export loads again, hands split at middle C, every pitched guitar beat has a piano beat at the same score time, grace notes only when mapped, dead notes gone, every group and note found on the rendered sheet.
- Run 2026-11-05: the test passed (Do I Wanna Know: 494 / 494 groups and 484 / 484 notes of the Lead Guitar piano on the sheet). In the editor (dev server, Full mode, headless Chrome) on Do I Wanna Know: the dialog listed 101 slides and 100 hammer-ons with no question, the part was made in 3.4 s with 494 groups at exactly the guitar's times (94 sync points kept), saved, opened again intact, and `tools/sheet-render --dry-run` on the saved file matched every group and note of all five parts from the new `score.gp`. The sheet of the technique song was looked at: two staves, bends as grace notes, ties kept.
- Not run: the Electron app, a song with bends in the editor, the part played in the game.

## Pitfalls

> [!GOTCHA] Only staff 0 of the guitar track is read; a guitar track with a second staff loses it.

> [!GOTCHA] The project score is replaced by alphaTab's Guitar Pro 7 export. Projects whose score was GP5, GPX or MusicXML now keep a `.gp`; whatever alphaTab does not write (it skips percussion `<Fret>` / `<Midi>` that Guitar Pro itself wants, `src/songsterr/vendor/gp7-percussion-patch.js`) is gone from the file. The parts' notes and sheets are not touched, and the sheet re-render of all parts from the export matched (above).

> [!GOTCHA] The hand split is by pitch per note, not by musical line: a melody crossing middle C jumps between the staves, and the empty hand is full of rests.
