---
title: Chord Names
type: reference
status: experimental
code:
  - src/services/chords/
  - src/components/Modals/ChordsFound.vue
  - src/components/Modals/EditProject.vue
  - src/services/ScoreDataExtractor.js
  - src/utils/mergeNoteGroups.js
  - src/songsterr/convert.js
  - src/songsterr/vendor/songsterr-to-alphatab.converter.js
  - src/importers/SongDraftImportService.js
  - src/psarc/core/score-to-gp5.js
  - src/components/Modals/ImportInstrument.vue
  - src/services/pianoPart/PianoPartService.js
  - src/services/sheet/sheetRender.js
related:
  - formats/notes-json.md
  - integration/game-contract.md
  - flows/import-songsterr.md
  - flows/import-psarc.md
  - flows/import-notation.md
  - flows/piano-from-guitar.md
  - architecture/sheet-render.md
last_verified: 2026-12-20 @ c9c3da0 (+ uncommitted: the fixes of the bug hunt); before: 2026-12-20 @ e88e7bd (+ uncommitted: fewer starts of yt-dlp, one question at a time); before: 2026-12-19 @ 29b6274 (+ uncommitted: the other tracks in the score); before: 2026-12-19 @ 6fd5704 (+ uncommitted: the built-in imports are gone, importers replace them)
---

# Chord Names

**Producer:** the chord pass (`src/services/chords/`), run by every import and by Song info. It writes alphaTab chords into the score's guitar and keys tracks. `ScoreDataExtractor` turns them into `chordName` on note groups, and the sheet render draws them.
**Consumer:** the game reads group `chordName` (guitar: the chord label on the 3D highway; piano: game `T-103`) and the sheet PNGs. `chordDetected` is written for later use; the game does not read it yet.
**Versioning:** none. Both fields are optional. Packages made before 2026-11-06 have no names from Songsterr, so a song needs a re-import to get them, or **Song info → Find chords**.

Owner request (game `T-299`, 2026-11-06): Songsterr's chord symbols were dropped (Yesterday had none); some tabs have no chords at all (The Sacrament); written names do not always follow the sounding pitch (Yesterday in D standard is named as if in E); keyboard players want the name of the chord they play.

## Where names come from

1. **Written by people.** Any chord name on a beat of any track of the song:
   - Songsterr `beat.chord.text` (the vendored converter keeps it since 2026-11-06, local change 5 in `src/songsterr/vendor/README.md`), from the imported tracks and from the tracks that were not imported: they go into the score behind the imported ones (`fetchOtherTracks`, `buildGp7` in `src/songsterr/convert.js`, since 2026-12-19; before, as lists of notes beside it), so **Find chords** hears them later too;
   - Guitar Pro / MusicXML chord symbols;
   - PSARC chord templates (Rocksmith names its shapes).
   `parseChordSymbol` (`chordSymbols.js`) reads the first word and accepts only a chord: a root, a known suffix and an optional `/bass`; "Chorus" or "Riff A" are not chords. "N.C." is kept as no chord. Rocksmith's own spellings are read since 2026-11-09: `Maj` (`EbMaj7`, `CMaj` = C, `FMajb5`), a left-out tone in brackets (`EMaj7(no 3)`, `C/E(no 5)`, spaces inside brackets ignored), and `maj7(#11)` without an implied ninth. Before that, every `Maj` name was dropped, and Kiss Me's `Eb | EbMaj7 | Eb7 | EbMaj7` showed as `Eb | Eb | Eb7 | Eb7`. Our spelling of these is `Ebmaj7`, `C(no5)/E`.
2. **Named from the shape** (`chordFromPitches`, `chordShape.js`) where a guitar or keys track marks a chord without a name we read, see [Shapes without a name](#shapes-without-a-name).
3. **Found from the notes** (`detectChords`, `chordDetect.js`) where nobody wrote a name.

## Pitch frames

A name means a pitch only in a frame. **Concert** is what sounds. A guitar part's **frame** is `capo + tuning shift`: `tuningShift` is the most common string offset against standard tuning (D standard −2, Eb −1, Drop C# −1 because five strings are a semitone down; bass tuning against bass standard). A six-string "bass" is also held against the guitar's standard, and the standard more strings agree with wins: a Bass VI or a baritone named "Bass" is tuned like a guitar an octave down (Mr. Brightside's "Bass Distortion", Eb), and against B-E-A-D-G-C its shapes came out a major third off (`D5 (Gb5)` for `G5 (Gb5)`; fixed 2026-11-06).

Written names follow no single rule: most tabs name the sounding chord, some name the shape as if in E standard (Yesterday), and with a capo they name the shape (Rocket Man, capo 3). `writtenFrame` tries only those four: `k ∈ {0, capo, tuningShift, capo + tuningShift}`, and keeps the one whose chords fit the notes around them best (`frameFit`, 2 whole notes after each name). A tie keeps the earlier candidate. The research sample (104 songs) had no case that needed anything else.

Each part shows the names in its own frame (`chordNameInFrame`):

| Part | Shows | Example |
|---|---|---|
| Keys | concert | `F` |
| Guitar in E standard, no capo | concert | `F` |
| Guitar with frame ≠ 0 | the shape its fingers play, then concert in brackets | `G (F)` (D standard), `Gm (F#m)` (Drop C#) |

A written name in the part's own frame keeps the author's spelling. Other names are spelled from the song's key (`estimateKey`, Krumhansl–Kessler on note durations): the key signature's sharps or flats, other black keys flat, F# unless the key has two flats or more, and a minor key's leading tone always sharp (F#dim in G minor). Names are ASCII (`b`, `#`, `maj7`, `m7b5`, `dim`), because the game's fonts may lack Δ, ø or °.

Bass parts and drums never show names. Bass notes still count as evidence.

The same tuning frame works for seven- and eight-string guitar and five- and six-string bass. `test:chords` checks a seven-string guitar standard lowered by two semitones and a raised five-string bass.

## The song's timeline

`buildChordTimeline(score, sources, { detect })`, in concert pitch:

1. Each track's written names go to concert (its `writtenFrame`). Our own earlier output is read back: an `lt-tab-` name as the concert name in brackets ("G (F)" is F); `lt-auto-` names are ignored and found again. Running the pass twice gives the same result.
2. A guitar or keys track's marks without a readable name become shape names or breaks (`withShapeMarks`, [Shapes without a name](#shapes-without-a-name)). A bass track's do not.
3. The track with the most names leads. Other tracks fill only bars it leaves open, so a piano's chords and a guitar's never alternate.
4. A written name holds until the track's next mark (a break too), at most `HOLD_BARS` (4) bars: the entry's `until`.
5. With `detect`, the notes of every pitched and bass track (concert pitch, capo added) give chords for the open stretches, from the first note to the end.
6. A chord equal to the one before it is dropped.

## In the score

`writeChordTimeline` replaces the chords of the target tracks:

- ids `lt-tab-N` (written by people, our spelling) and `lt-auto-N` (found). A written chord that lands on its original beat keeps the file's diagram.
- A chord goes on the first staff (tracks of a part ordered by mean pitch, highest first) that plays a note at its position. Otherwise it goes on the earliest played beat of any staff before the following chord, never on a rest: a chord on a whole-bar rest is lost by the GP7 export and no group can show it.
- A part that plays nothing new over a chord gets none of it, and the name after it is not repeated when it equals the last one the part got.

`applySongChords` returns `{ tab, shape, detected, detectedNames, written[], changed, key }`; `shape` is the part of `tab` named from shapes. Shape names count as written (`lt-tab-`, no question after the import), and keep the file's diagram of the shape.

## Shapes without a name

Owner request (2026-11-09, Kiss Me): a written name held over the next chord when that chord had no readable name, and the next shape is the first one minus a finger. Rocksmith leaves about a quarter of its chord events unnamed (partial shapes, double stops); `scoreToGp5` now writes them as chord diagrams named `UNNAMED_CHORD` (one space, `flows/import-psarc.md` step 9). A Guitar Pro or Songsterr name the parser cannot read ("Riff A" on a strum) is treated the same.

At each such mark of a guitar or keys track, the notes that start on that beat decide:

| Notes struck | Result |
|---|---|
| one pitch class (a single note, an octave) | nothing changes |
| all inside the chord that holds (a partial shape of it) | the chord goes on |
| a chord `chordFromPitches` can name | that name (`shape: true`), held like a written one |
| anything else (a third, a sixth, a cluster) | a break: the chord before ends there, and the detector names the stretch |

`chordFromPitches(pitches)`, concert pitch:

- Two pitch classes a fifth apart: a power chord, `G5` with the root lowest and `G5/D` with the fifth below (Rocksmith names both `G5`). Any other two notes belong to several chords and give none.
- Three or more: a quality from `SHAPE_QUALITIES` (the detector's 17 plus `m(maj7)`, `7b5`, `7#5`, `add11`, `madd11`, `9`, `m9`, `maj9`, `7b9`, `7#9`, `69`, `maj7#11`) whose tones hold every note. Only a seventh chord may leave out its fifth (C E Bb is C7; C E A is Am/C, not C6). Fewer missing tones win, then the lowest note as the root, then the simpler chord. The lowest note other than the root is the bass.

Measured against Rocksmith's own names (`chordFromPitches` on the frets of every named template of the 1,204 packs of the owner's DLC folder, 2,810 arrangements, 42,251 readable names, each arrangement in the frame its names fit best). The shape gets a name for 93.4 % of them. Of those, 94.0 % have Rocksmith's root, 88.7 % its root and tones, and 79.7 % its exact name with the bass. Most of the rest are the same notes read another way: `C6` against `Am/C`, a rootless `C7` as `Edim`, a rootless `Am7` as `C`, `Csus2` against `Gsus4`.

The used unnamed templates (11,208 templates, 219,654 chord events in the hardest level) are: 9.7 % three or more pitch classes (91.5 % of them get a name), 42.9 % a fifth or a fourth (`X5`), 30.3 % other two notes (breaks), and 17.1 % one pitch class.

Kiss Me (capo 3) now reads `Eb | Ebmaj7 | Eb7 | Ebmaj7`, in the intro and in the two-note verse (breaks, then found). A sample of 100 packs through `convertPsarcToGp5` and the pass gave no errors: 11,634 written names, 2,306 of them from shapes (U2's arpeggiated `Gsus2 | D/F#`), and 4,465 found.

## In the notes

`ScoreDataExtractor` collects every beat with a chord (grace notes excepted) and `attachChordNames` (`chordAttach.js`) puts each name on the first non-cursor group at or after it (3 ms tolerance) and before the next name. A name repeated in the same bar is left out. Found names also get `chordDetected: true`. Field table: `formats/notes-json.md`.

## Where the pass runs

| Entry | Targets | Notes |
|---|---|---|
| Songsterr importer; CLI, `extractArrangements` | guitar and keys parts | The score holds the song's other tracks too. Songsterr frets are relative to the capo: a part's capo goes in `extraCapoByTrack`, the other tracks have theirs in the score. The project score becomes the GP7 with the names |
| CDLC importer, any other importer | every guitar / keys arrangement | Same; `score.gp` replaces `score.gp5` when names changed |
| Import part (GP / MusicXML) | the imported track | All tracks are loaded for the pass. The part's notes and sheets get the names; the score file stays the author's (with repeats: the written-out one, `flows/import-notation.md`), without the names |
| Generate piano part | the new piano track | The guitar's written names are moved to the piano (concert) |
| Song info → **Chord names** | every guitar / keys part whose score tracks are in the score file | **Find chords** (`detect: true`) / **Remove found chords** (`detect: false`), see below |

`applyImportChords` never fails an import: an error is logged and the import goes on without names.

## The question after an import

When the pass found chords (`detected > 0`), `askAboutFoundChords` opens `ChordsFound.vue`: the first 14 found names, how many changes, a line on accuracy, how many written names stay, and **Show to players** / **Don't show**. Names people wrote are never asked about. The function returns a promise for the answer: an import waits for it before it starts the stem split. **Don't show** runs `refreshProjectChords({ detect: false })`. The same buttons are in **Song info → Chord names**, with the counts of written and found names in the parts (`projectChordCounts`).

`refreshProjectChords` loads the project's score file with every track, runs the pass and attaches the names to `notes` and `notesOriginal` by `originalTime` (score time, so sync points do not matter). It re-renders each part's sheets (with the project's score-timed lyrics on them, `architecture/sheet-render.md`) and saves the score file when it changed. A part whose tracks are not in the score file is skipped. With `detect: false`, its found names are still removed from the notes, but its sheets keep them until the part is imported again.

## The detector

`detectChords(notes, bars)`: windows of one beat (`beatWindows`; compound meters count dotted quarters), a 12-bin pitch-class profile per window (duration inside the window, more weight for bass-part notes and for notes that start in the window), a score per window and template (17 qualities × 12 roots, `QUALITIES`: tones outside the chord and missing chord tones cost, the root as the lowest note earns), and Viterbi with a cost for every change (lowest on a bar line, then the half bar). Parameters (`DETECT_PARAMS`) were fitted by a random search on the research sample. Four-note chords, sus, dim and aug cost three times their fitted value, so a plain triad wins unless the extension clearly sounds.

### Bass and slash chords

`addBass` (`chordDetect.js`) names the bass of every found chord after Viterbi (owner, 2026-11-06: Feeling Good's verse is one G minor over a bass walking G F Eb D, and the notes alone named it Gm, Bb, Eb, D):

1. Each chord is cut into pieces at bar lines and half bars.
2. Per piece, the note that is lowest for the longest time is its bass, the piece's first beat counting extra (`bassDownbeat` 0.5 of the piece's length). A note an octave above the lowest one counts as the lowest too.
3. A chord tone is the bass when it is lowest for at least `bassMinShare` (0.7) of the piece; a note outside the chord needs `bassOtherShare` (0.9), so passing notes do not make `D/C`. Otherwise the root is the bass. A silent piece keeps the bass before it.
4. A fifth in the bass goes back to the root when the same chord has a piece with the root in the bass in the same bar (a bass alternating root and fifth is not an inversion).
5. A seventh only the bass plays is dropped from the name (`Gm7` over F → `Gm/F`), and so is a seventh no voice plays in the piece.
6. Pieces with the same name are merged again.

Feeling Good's verse now reads `Gm | Gm/F | Ebmaj7 | Gm/D`: `Ebmaj7` and not `Gm/Eb`, because Eb, G, Bb and D all sound (owner took the recommendation). On the 36 songs of the sample 6.4 % of the found chords have a slash, against 7.7 % of the tab marks; with both shares at 0.5 it was 19 %. Root and exact-name accuracy are unchanged.

Measured on the 36 songs of the sample with tab marks, against the marks moved to concert: root 82.7 %, root + major / minor 81.4 %, exact name 62.1 %, 87.1 % right at the marks, 22 ms per song. Gemini (free tier) was no better on the root and took 30–200 s per 64 bars. Research scripts are outside the repo.

## Sheets

alphaTab draws chord names and section markers in one effect band, so they overlapped ("[verse 1] verse 1" over "Cm"). `keepChordNamesOnOwnRow` (`sheetRender.js`) gives chord names their own row (`canShareBand` false on the chord effect) before the first render, in the browser and in Node.

## Validation & edge cases

- A guitar mark on a beat a part does not play moves to that part's next note; if the part is silent until the next chord, the name is not shown for it.
- Hidden repeat groups (`hidden`) can carry a name. The game decides whether to show it.
- PSARC: Rocksmith's chord template names are read like any written name; their frame is checked against the notes like a tab's. Packages imported before 2026-11-09 keep the old names (`Maj` names dropped, unnamed shapes held over). **Find chords** cannot fix them, because the pass already replaced Rocksmith's names in `score.gp`. Only a re-import does.
- Test: `npm run test:chords` (`tests/chord-names.js`): parser spellings, `SHAPE_QUALITIES` suffixes parsing back to their intervals, shapes, and the timeline rules above.
- Old projects: their notes keep names from the old rule (chord on the beat itself, repeated names in a bar dropped) until a re-import or **Find chords**.

> [!GOTCHA] The pass reads the score with every track loaded (`loadScore(…, [-1])`). With only one track loaded the timeline loses the other tracks' names and notes, and the found chords get much worse.

> [!GOTCHA] Written names are trusted, but only after their frame is checked against the notes. A tab with wrong names (a few chord sheets name a different song section) stays wrong.

> [!UNVERIFIED] The question dialog, Song info's buttons and the PSARC and Import part paths have not been run in the editor UI (Electron or browser). The Songsterr path was checked headless: Yesterday, Numb, The Sacrament and Skyfall, the GP7 round trip and the sheet PNGs. Find chords was run headless on three game packages (Feeling Good, Boulevard Of Broken Dreams with capo 1 in Eb, Mr. Brightside in Eb) and the results played in the game.

> [!GOTCHA] A single-note riff gives the detector little: Mr. Brightside's intro (a riff over a bass walking Db, C, Gb, the chart's Db, Dbmaj7, Gbmaj7) came out as a new power chord every beat or two and `F5/C`, `Cm` where `Db/C` is meant.
