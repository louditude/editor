---
title: notesN.json (Arrangement Notes)
type: reference
status: stable
code:
  - src/services/ScoreDataExtractor.js
  - src/services/chords/chordAttach.js
  - src/utils/mergeNoteGroups.js
  - src/services/drums/drumHits.js
  - src/services/bendCurve.js
  - src/services/ScoreService.js
  - src/EditorService.js
  - src/utils/timeScaling.js
  - src/services/pianoPart/hands.js
related:
  - formats/sheet-json.md
  - formats/sngzip.md
  - flows/import-notation.md
  - flows/sync-points.md
  - integration/game-contract.md
  - reference/chord-names.md
last_verified: 2026-12-20 @ a5676f9 (+ uncommitted: the fixes of the bug hunt); before: 2026-11-14 @ 510595f (+ uncommitted light blocks, preset lanes and song sections)
---

# notesN.json (Arrangement Notes)

One file per instrument inside the `.sngzip` (`notes0.json`, `notes1.json`, …; index = position in `manifest.instruments`).

**Producer:** `ScoreDataExtractor.extractNotes` / `extractMeasures` (called from `ScoreService.calculateData`), post-processed by `ScoreService.fixMidiNotes`, then time-scaled by sync points (`src/utils/timeScaling.js`). Written by `buildProjectZipFromStore` in `src/EditorService.js`.
**Consumer:** game `FSongDataParser::ParseNotes` / `ParseNoteGroup` / `ParseNote` (reads only `notes`). The editor reads all three keys back.
**Versioning:** none. Optional fields are only written when they carry a value.

## Structure

```json
{ "notes": [ /* note groups */ ], "notesOriginal": [ /* same shape, pre-sync */ ], "measures": [0.0, 2.41, 4.82] }
```

| Key | Type | Meaning |
|---|---|---|
| `notes` | group[] | Note groups with sync-point timing applied. |
| `notesOriginal` | group[] | Deep copy taken at import (before any sync). `clearAllSyncPoints` restores `notes` from it. |
| `measures` | number[] | Bar start times in seconds (one per played bar), moved by sync points together with the notes. |

### Note group (`notes[]` element)

A group = all notes that start at the same time (all staves of the track are merged, e.g. both piano hands).

| Field | Type | When present | Meaning |
|---|---|---|---|
| `g` | note[] | always | Notes in the group. Empty for cursor-only groups. |
| `time` | number | always | Start time (s), synced. |
| `originalTime` | number | always | Start time at import (not updated by sync). |
| `left`, `top`, `height` | number | always | Sheet v1 cursor box (CSS pixels of the old DOM capture, `top` minus 36 px for the `html5` engine; rows drift). Imports since 2026-09-30 write `0`: the sheet layout is `sheet{i}.json` (`formats/sheet-json.md`), matched to the groups by `originalTime`. |
| `chordName` | string | where a chord starts | Chord name (`reference/chord-names.md`): the score's chord at or before this group, put on the first group at or after it (3 ms tolerance) and before the next chord, so a chord on a rest or a held note shows on the next note. A name repeated in the same bar is omitted. Keys parts name the sounding chord; a guitar off E standard or with a capo names its shape with the sounding chord in brackets, `G (F)`. ASCII only (`Bb`, `F#m7b5`). A bass other than the root follows a slash, found names included (`Gm/F`; in brackets too, `Em/D (Fm/Eb)`). Before 2026-11-06 the name sat only on its own beat's group and was lost on rests. |
| `chordDetected` | bool | when `true` | The `chordName` was found from the notes, not written by a person. The game does not read it yet. |
| `section` | string | bar has a section marker | `masterBar.section.text`, on every group of the marked bar. The song's sections (`songSections`, `flows/preset-lanes.md` § Song sections) and the preview's first chorus come from it. |
| `weight` | number | non-cursor groups | Visual weight: `1` single simple note equal to the previous single note, `3` chord or new simple note, `6` single non-simple note (bend/harmonic/slide). |
| `hidden` | bool | when `true` | Repeated chord: not first in the bar, >1 note, same string/fret set as the previous group, all notes simple. Never on drum hits. |
| `fretMute` | bool | when `true` | Chord (>1 note) where every note is `muted`. |
| `cursorOnly` | bool | when `true` | Bar-start cursor stop with no notes (bar starts on a rest). Has `g: []` and `duration`. |
| `duration` | number | cursor-only groups | Time to the next beat in the bar (s). |

### Note (`g[]` element)

| Field | Type | When present | Meaning |
|---|---|---|---|
| `midi` | number | always | MIDI pitch. From AlphaTab `realValue`; else `tone`/`octave`; else computed from `tuning[fret]` (`fixMidiNotes`). |
| `time`, `duration` | number | always | Start and length (s), synced. Duration runs to the next beat in the same voice or to the bar end. |
| `originalTime`, `originalDuration` | number | always | Values at import. |
| `string` | number | always | 1-based, **1 = thickest** string (AlphaTab convention). |
| `fret` | number | always | Fret. |
| `bend` | number | always | Max bend in semitones (`0` = none, also when the curve never bends). Kept for compatibility. |
| `vibrato` | number | always | AlphaTab vibrato value (`0` = none). |
| `muted` | bool | always | Dead/muted note (`isDead`). |
| `measure` | number | always | 0-based bar index, in playing order: the repeats of a score are written out at import (`flows/import-notation.md`, since 2026-12-20). |
| `tie` | string | always | `""`, `"start"`, `"stop"`, `"continue"`. Tied chains are merged into the origin note (durations summed, destination dropped), so merged origins end up `""`. |
| `bendValues` | `{position, step}[]` | the note bends | `position` 0–1 of the note's own length (`bendPoint.offset / 60`; before 2026-09-29 the offset was read as quarter notes, game `T-109`), `step` in semitones. Built by `src/services/bendCurve.js` (game `T-159`, `Docs/Decisions/0022-bend-curve-semantics.md`): the raw Guitar Pro points (alphaTab's typed bends keep only the first and last point), ascending, a run at one position keeps its first and last step (an instant move), points on the line between their neighbours dropped. Tied notes: `mergeTiedNotes` → `mergeTieChainBend` — a bend spans following tied notes without bend / vibrato (alphaTab `extendBendArrowsOnTiedNotes`), a continued bend starts at the pitch the chain reached, a tied bend after an unbent note starts from the current pitch. The game reads the curve from 0 at the note start to the first point and holds the last step. Older packages: `tools/bend-refresh` (`testing/bend-refresh.md`) |
| `maxBend` | number | the note bends | Max `step`. |
| `slide` | bool | slide | Note owns a slide. Pure slide landings are not flagged. |
| `slideType` | string | slide | `toNext`, `unpitchUp`, `unpitchDown`, `none` (slide in only). |
| `slideTarget` | number | slide | Target fret (unpitched slides: ±3 frets, clamped 0–24). |
| `slideId` | number | slide | AlphaTab note id linking origin and target. |
| `slidePosition` | number | slide | `0` on every sliding note (the start). The landing note is not flagged; the game derives it (a note after a `toNext` slide on the same string at `slideTarget`). Until 2026-09-29 the extractor wrote `1` on slide starts and the game hid them (game `T-110`). |
| `slideInType`, `slideOutType` | number | slide | Raw AlphaTab enums (`slideInType` 1 = from below, 2 = from above; `slideOutType` 1 = shift, 2 = legato, 3 / 4 = out up / down, 5 / 6 = pick slide). The game reads both since 2026-10-01 (shift vs legato, slide in). A slide in alone has `slideType` `none` and no `slideTarget` (before: a swapped unpitched slide out, game `T-153`). |
| `tremolo`, `hopo`, `harmonic`, `pinchHarmonic`, `palmMuted`, `tapped`, `slapped`, `popped`, `accent` | bool | when `true` | Techniques. `harmonic` excludes pinch (`harmonicType 3`). PSARC imports set `slapped` / `popped` since 2026-10-23 (never before) and no longer lose chord-level palm mutes and accents. |
| `leftFingering`, `rightFingering` | number | when ≥ 0 | AlphaTab finger enums. |
| `pickDirection` | string | when set | `"up"` / `"down"` (beat `pickStroke`). |
| `hand` | string | keys parts with both hands | `"R"` / `"L"`: the hand that plays the note (since 2026-11-07, game `T-303`, game ADR 0080; the manifest part then has `hands: true`). From the staff of a two-staff track (staff 0 = right, 1 = left), or, for tracks merged into one part (Songsterr `Piano RH` + `Piano LH`), from the hand picked for each track in the Songsterr import's **Hand** column (since 2026-11-12: right, left or no hand, applied as is by `applyChosenHands`; `flows/import-songsterr.md`), else (other imports) from the track names (whole words in six languages: `LH`, `left`, `bass`, `links`, `gauche`, `izquierda`, `ліва` …), else the lower track is the left hand. A note no staff or track places takes it by pitch (middle C and up = right). Written only on Piano parts with notes of both hands (`finalizeHands`); the Part dialog can swap the hands or split every note by pitch. The game greys the notes of the hand the game plays in one-hand practice. |

### Drum hits (drum parts, manifest `type` 4)

A drum part's note is one hit (`src/services/drums/drumHits.js`, game `T-217`). `string` and `fret` are `-1` (as on piano notes); `tie`, the bend / slide fields and the guitar techniques do not apply; `duration` is the notated value only — a hit has no length. Fields on top of the common ones:

| Field | Type | When present | Meaning |
|---|---|---|---|
| `midi` | number | always | The GM drum key the articulation sounds (35 / 36 kick, 37 side stick, 38 snare, 42 / 44 / 46 hi-hat closed / pedal / open, 41–50 toms, 49 / 57 crash, 52 china, 55 splash, 51 / 59 ride, 53 ride bell). Not alphaTab's `realValue`, which is the articulation index for a percussion note. |
| `piece` | string | always | Piece of the game's standard kit: `kick`, `snare`, `hihat`, `tom1`, `tom2`, `tom3`, `crash`, `ride`. A second crash, china and splash count as `crash`; cowbell, tambourine, claps and other percussion are dropped (owner, 2026-10-09). |
| `hihat` | string | hi-hat | `closed`, `half`, `open`, `pedal`. |
| `art` | string | variant | `rimshot`, `sidestick` (snare), `bell` (ride), `choke` (crash / ride). |
| `velocity` | number | always | 1–127: the beat's dynamics on alphaTab's scale (ppp 15 … fff 127, forte when none), a ghost note 16 softer, an accent 16 (heavy accent 32) louder. |
| `ghost` | bool | when `true` | Ghost note. |
| `accent` | bool | when `true` | Accent, normal or heavy (as for every note). |
| `flam` | bool | when `true` | A grace note on the same piece leads into this hit. The grace note is no hit of its own; an on-beat grace moves the hit back to where the grace stood, so the main stroke is on the grid. |
| `tremolo` | bool | when `true` | Roll (as for every note). |

Toms are put on three lanes per part (`assignTomLanes`): the part's toms keep their usual lane (GM 48 / 50 → `tom1`, 45 / 47 → `tom2`, 41 / 43 → `tom3`) unless two would share one; then they are spread by pitch (two toms → `tom1` + `tom3`, three → one each, more → the highest `tom1`, the lowest `tom3`, the rest `tom2`). `midi` keeps the original tom, so the game can fold the part onto a smaller kit.

```json
{ "midi": 46, "time": 12.5, "originalTime": 10.0, "duration": 0.13, "originalDuration": 0.13,
  "string": -1, "fret": -1, "bend": 0, "vibrato": 0, "muted": false, "measure": 6, "tie": "",
  "piece": "hihat", "hihat": "open", "velocity": 111, "accent": true }
```

## Example

```json
{
  "g": [
    { "midi": 52, "time": 12.34, "originalTime": 10.0, "duration": 0.41, "originalDuration": 0.4,
      "string": 5, "fret": 7, "bend": 1, "vibrato": 0, "muted": false, "measure": 6, "tie": "",
      "bendValues": [{ "position": 0, "step": 0 }, { "position": 0.5, "step": 1 }], "maxBend": 1,
      "palmMuted": true }
  ],
  "time": 12.34, "originalTime": 10.0, "left": 412.5, "top": 118, "height": 96, "weight": 6
}
```

## Validation & edge cases

- Duplicate notes (same staff/string/fret/pitch/time) are dropped during extraction.
- Drum parts: `weight` compares hits by piece + variant instead of string + fret; groups are never `hidden`.
- Groups with the same `time` from different staves are merged; `section` of the first one wins. Chord names are attached after that merge. Tracks merged into one part (`mergeNoteGroups`) keep the first `chordName` with its `chordDetected`.
- `notesOriginal` is only as old as the last import: re-importing replaces it.
- The game ignores `notesOriginal`, `measures`, `cursorOnly`, `duration` on groups, `fretMute`, `slideInType`, `slideOutType`; it builds its bar grid from `manifest._beats`. See `integration/game-contract.md`.

> [!GOTCHA] Sync-point scaling (`scaleInstrumentNotes`) rewrites `time`, `duration` and `measures` but **not** `originalTime`/`originalDuration`, and not group `duration` of cursor-only groups.
