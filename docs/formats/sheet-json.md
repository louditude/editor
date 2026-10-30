---
title: sheetN.json (Sheet Layout)
type: reference
status: stable
code:
  - src/services/sheet/sheetLayout.js
  - src/EditorService.js
  - src/store/project.js
related:
  - architecture/sheet-render.md
  - formats/notes-json.md
  - formats/sngzip.md
  - integration/game-contract.md
last_verified: 2026-10-28 @ b93c446
---

# sheetN.json (Sheet Layout)

Where every beat, note head and bar of arrangement `N` sits on its sheet pages (`sheetN_0.png`, `sheetN_1.png`, … stacked top to bottom). Since 2026-09-30 (sheet version 2). One file per arrangement that has sheets; missing = no layout (the game shows the pages without a cursor / marks, the editor falls back to the group boxes in `notesN.json`).

**Producer:** `buildSheetLayout` (`src/services/sheet/sheetLayout.js`) from alphaTab's bounds lookup after a sheet render (`architecture/sheet-render.md`): the editor import (`ScoreService.renderSheet`), the Songsterr CLI, the test song builders, `tools/sheet-render`. Written compact (`JSON.stringify`, no indent) by `buildProjectZipFromStore` (`instrument.sheetLayout`).
**Consumer:** the game's native sheet view (planned, game `T-156`); the editor cursor (`AppContent.vue`, `findBeatBefore`).

**Why a file of its own:** the game's arrangement hash is the MD5 of the `notesN.json` bytes (light parse). Profiles, preset overrides and setlists key on it, so the layout must not touch that file. It is keyed by score time instead of group index, so editing the notes never invalidates it.

## Structure

```json
{
  "sheetVersion": 2,
  "beats": [
    { "time": 2.9348, "row": 0, "x": 669.4, "top": 257, "height": 97.5, "boxLeft": 663.6, "boxWidth": 11.7,
      "notes": [ { "string": 4, "fret": 4, "pitch": 59, "left": 663.6, "top": 284.6, "width": 11.7, "height": 21 } ] }
  ],
  "bars": [
    { "index": 0, "row": 0, "left": 57.7, "width": 535.5, "top": 156, "height": 287, "lineTop": 257, "lineHeight": 97.5 }
  ]
}
```

All coordinates are pixels on the pages stacked in order (page `j` starts at the sum of the heights of pages `0..j-1`), 0.1 px precision.

| Field | Meaning |
|---|---|
| `sheetVersion` | `2` |
| `beats[]` | One per score time that has a rendered beat (every track / staff / voice of the arrangement at that time merged), sorted by `time` |
| `beats[].time` | Score time (s): the notes' `originalTime` (before audio sync), 0.1 ms precision |
| `beats[].row` | Staff system (row), 0 = top. A change of `row` = a line break |
| `beats[].x` | Play position (alphaTab `onNotesX`): where the cursor stands |
| `beats[].top`, `height` | The staff lines of the beat's bar (`lineAlignedBounds`): the cursor's vertical extent |
| `beats[].boxLeft`, `boxWidth` | The beat's visible column (`visualBounds`, union over the staves): the area a missed group is painted over (with `top` / `height`) |
| `beats[].notes[]` | Every note head: `string`, `fret` (alphaTab: string 1 = thickest), `pitch` (MIDI `realValue`; for a drum hit the GM key the notes file stores as `midi`, not alphaTab's articulation index), box `left` / `top` / `width` / `height` (`noteHeadBounds`: the tab number or the notation head) |
| `bars[]` | One per score bar (master bar): `index` (0-based = the game's measure index), `row`, `left` / `width` (the bar), `top` / `height` (its row band: every staff plus the space above and below), `lineTop` / `lineHeight` (the staff lines) |

## Matching (reader side)

- **Group → beat:** the beat whose `time` equals the group's `originalTime` within 2 ms; otherwise the last beat before it (a group the author added by hand), without note boxes.
- **Note → head:** among the beat's notes not taken yet, the one with the same `string` + `fret`; for piano parts without strings (`string` 0) and drum parts, the same `pitch`; a single note in a one-note beat takes its head. Tied chains are one note in `notesN.json` (the origin), so they get the origin's head.
- Reference implementation: `attachSheetLayout` (`src/services/sheet/sheetLayout.js`). `tools/sheet-render` reports matched groups / notes per arrangement: the whole library (127 arrangements) matched 100 % on 2026-09-30.
