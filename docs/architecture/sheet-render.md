---
title: Sheet Render (sheet PNGs + sheet coordinates)
type: system
status: stable
code:
  - src/services/sheet/sheetRender.js
  - src/services/sheet/sheetLayout.js
  - src/services/sheet/sheetRebuild.js
  - src/services/sheet/sheetRenderBrowser.js
  - src/services/sheet/sheetRenderNode.js
  - tools/sheet-render/cli.mjs
related:
  - formats/sheet-json.md
  - formats/notes-json.md
  - formats/sngzip.md
  - integration/game-contract.md
  - flows/import-notation.md
  - flows/import-songsterr.md
  - reference/chord-names.md
last_verified: 2026-11-23 @ e57a38d (+ uncommitted: score file per part, game T-363)
---

# Sheet Render

Draws an arrangement's sheet music (`sheet{i}_{j}.png`) and writes where every beat, note and bar sits on it into `sheet{i}.json` (**sheet version 2**, 2026-09-30, `formats/sheet-json.md`). The game uses it for its sheet view: the cursor, missed groups / notes painted red, the loop shading, seek by click.

## Why (what version 1 got wrong)

Version 1 captured the editor's alphaTab DOM surface (`generateSheets` with html2canvas / dom-to-image) and took the cursor boxes from the same render. Measured on the library 2026-09-30:

- the boxes were in CSS pixels of a 1024-wide layout while the PNGs were in device pixels (×1.5 on the author's 150 % screen), so X was off by the screen scale;
- the `html5` engine draws each system into its own canvas; the pages were those canvases stacked, which does not keep their layout positions, so Y drifted row by row (the `HTML5_CURSOR_TOP_OFFSET = 36` patch only fixed the first row);
- no note boxes, no group width, no bar boxes;
- the Songsterr CLI and the test song builders had no DOM and wrote no sheets at all.

## How it works

1. `renderSheetPartials(score, trackIndexes, instrumentType, engine)` (`sheetRender.js`): sets the staff display (`applySheetStaffDisplay`: tablature for guitar / bass, standard notation for piano + `applyLowRegisterClef`, the percussion staff for drums: standard notation of a percussion track with the neutral clef on every bar), then runs alphaTab's `ScoreRenderer` with `createSheetSettings`: page layout, width `SHEET_LAYOUT_WIDTH × SHEET_SCALE` (1024 × 1.5 = 1536), `includeNoteBounds`, no lazy loading, **white ink** (every resource colour white, secondary glyphs white at 110 alpha). Layout units are PNG pixels.
   Chord names (`reference/chord-names.md`) get their own row above the bar: `keepChordNamesOnOwnRow` turns off `canShareBand` of alphaTab's chord-name effect once per process (in `at.Environment.defaultRenderers`), because alphaTab put them in the section markers' band and they overlapped ("[verse 1] verse 1" over "Cm").
   A piano part made of two tracks is drawn in staff order, the highest track on top like a grand staff (`sheetTrackOrder` in `sheetLayout.js`, called by `renderSheetPartials`): the mean pitch decides, not the score's order or the track names (Songsterr keeps the left hand first). `scoreTracks` keeps the order it was given; only the drawing sorts. A saved song keeps its PNGs until a re-import or `tools/sheet-render`.
2. `planSheetPages` cuts the layout into pages of at most `SHEET_MAX_PAGE_HEIGHT` (2048), only between partial results (about one system each). Pages start at 0 and are contiguous, so a layout Y is a Y on the pages stacked in order.
3. `renderSheetPages` asks the engine's composer to draw every partial that overlaps a page at `(x, y − page.top, width, height)` onto a transparent page and encode it: `sheetRenderBrowser.js` (editor, `html5` engine, `<canvas>` → PNG Blob; the partial canvases are device-pixel sized and drawn at layout size) or `sheetRenderNode.js` (tools, `skia` engine through alphaSkia → PNG bytes).
4. `buildSheetLayout` (`sheetLayout.js`) reads the bounds lookup into the `sheet{i}.json` content: per rendered beat (keyed by **score time**, all tracks / staves / voices at one time merged) the play position `onNotesX`, the bar's line-aligned staff box, the visible box, the row (staff system index) and every note head box; per master bar its box.
5. Readers match a group to its beat by **`originalTime`** (score time before sync, within 2 ms) and a note to its head by string + fret (by pitch for piano parts without strings and for drum hits, whose head `pitch` is the hit's GM key, `resolveDrumHit`): `attachSheetLayout` is the reference (the editor cursor uses `findBeatBefore`; the tools run `attachSheetLayout` on a copy for their report). `notes{i}.json` is **never** rewritten for the sheet: its bytes are the game's arrangement hash (profiles, preset overrides and setlists key on it), and the time key survives note edits and sync.
6. `rebuildArrangementSheet` (`sheetRebuild.js`) ties it together for one arrangement: score tracks from the argument, else manifest `scoreTracks`, else `detectScoreTracks` (the track, or for piano the pair of tracks, holding the most notes at the same score time — drums by pitch; below 60 % the arrangement is skipped), render, layout, match report. Returns `{ sheets, layout, trackIndexes, report }`.

## Callers

| Caller | Engine | Notes |
|---|---|---|
| `ScoreService.calculateData` / `calculateMergedData` (editor import, `flows/import-notation.md`) | `html5` | `renderSheet` renders and builds the layout; returns `sheets`, `sheetLayout`, `scoreTracks` for `projectStore.addInstrument` |
| `writeSngzip` (`src/songsterr/sngzip.js`, Songsterr CLI) | `skia` | `renderArrangementSheets`; `extractArrangements` records `scoreTracks`, every part gets `scoreFile` (the one Songsterr score). No alphaSkia (packaged app) → warning, no sheets |
| `writeSongZip` (`tools/technique-test/song-builder.mjs`: technique test, detection test songs) | `skia` | instrument `i` = score track `i` |
| `tools/sheet-render/cli.mjs` | `skia` | re-renders existing packages in place |

## tools/sheet-render

```
node tools/sheet-render/cli.mjs <song.sngzip | folder> [...] [--backup <dir>] [--dry-run]
```

Per arrangement, from its own score file (`instruments[i].scoreFile`, absent = `scoreFileName`, `partScoreFileName` in `src/utils/scoreFiles.js`; since 2026-11-23, game `T-363`; each file loaded once, its name printed after the part when the song has several; a `scoreFile` the package lacks skips the part): replaces `sheet{i}_*.png` and `manifest.instruments[i].sheets`, writes `sheet{i}.json` and `instruments[i].scoreTracks`, copies `notes{i}.json` and every other entry as they are. Audio entries are written stored (`STORE`), the rest deflated. The file's MD5 (the game's song hash) changes: `--aliases <Mods/song-hash-aliases.json>` adds old → new (`USongLibrarySubsystem::ResolveSongHash`). Prints per song the hashes and per arrangement the tracks (and the detection coverage), pages and matched groups / notes. Songs without a score file are skipped. Run 2026-11-23 with `--dry-run` on a copy of Frying Lightning (`score.gp5`, three parts) with a part added from `tools/technique-test/all-techniques.gp` by `tests/score-files.js` (saved as `score2.gp`, reloaded): all four parts matched every group and note of their own file (Lead 594/594, Rhythm 299/299, Bass 630/630 from `score.gp5`, Techniques 213/213 groups, 365/365 notes from `score2.gp`). Run 2026-09-30 on the game's `Mods/` (26 songs incl. the 7 Songsterr ones that had no sheets) and `Mods/DetectionTest/` (41) with `--aliases`: 127 arrangements, every group and note matched, `notes{i}.json` byte-identical; originals in the game's `Saved/ModsBackup/sheets-2026-09-30/`. Run 2026-10-01 on `Queens of the Stone Age - Auto Pilot v1.sngzip` (an editor import that had both `html5` bugs above) with `--aliases`; original in `Saved/ModsBackup/sheets-2026-10-01/`.

## Editor display

`AppContent.vue` shows the pages 1024 px wide. With a `sheetLayout` (`sheet{i}.json`, version ≥ 2) it inverts them (`filter: invert(1)`, black ink on the white page), takes the cursor from the beat at the current note's `originalTime` (`findBeatBefore`) and scales it by `1024 / sheets[0].width`; older instruments keep the group boxes.

## Gotchas

> [!GOTCHA] alphaSkia (`@coderline/alphaskia` + `@coderline/alphaskia-windows`) is a **devDependency**: the tools and `npm run electron:dev` have it, a packaged app does not (Songsterr import there writes no sheets and logs why). Another platform needs its own `@coderline/alphaskia-<platform>` package.

> [!GOTCHA] The browser path (`html5` engine) relies on the editor's `AlphaTabApi` having loaded the music font; it renders synchronously in the page (`useWorkers: false`). The sheet `Settings` are fresh, so the font's CSS family must be passed in: alphaTab writes `display.resources.smuflFontFamilyName` only into an API's own settings, and only for the first API that registers the web font (`alphaTab`). Without it `Html5Canvas.beginRender` throws `Cannot read properties of undefined (reading 'length')` in `FontParser`. `ScoreService.renderSheet` passes the API's value, and `renderSheetBrowser` falls back to `alphaTab`. The `skia` path leaves it unset and uses alphaSkia's default music font.

> [!GOTCHA] Two more `html5` traps, both handled in `sheetRenderBrowser.js`:
> - **Font not loaded yet → boxes.** `ScoreLoaderService` recreates the `AlphaTabApi` for every score; destroying the old one removes its `@font-face`, so the new one makes the browser load the font again in the background. Canvas text does not wait for fonts, so the first track rendered right after a load got its SMuFL glyphs (private-use code points) as empty boxes. The render now awaits `document.fonts.load` with a music glyph and throws if the font never loads.
> - **Ink drawn black.** alphaTab's `Html5Canvas.beginRender` makes a new canvas (black fill) per partial but keeps its cached colour, so setting the same colour again is skipped and most of the white ink came out black (only the score header was white). `composePage` repaints every page white with `source-in`, which keeps the alpha. The `skia` path does not have this bug. The two engines measure text slightly differently, so a package re-rendered by the CLI can wrap rows differently from an editor import of the same score; each is self-consistent.

> [!GOTCHA] A group whose `originalTime` has no rendered beat (a note added by hand in the editor) gets the position of the beat before it and no note boxes; the CLI reports it as unmatched.

> [!GOTCHA] Never write sheet data into `notes{i}.json`: any byte change there changes the game's arrangement hash, and the player's history, preset overrides and setlist choices for that part stop matching (the first 2026-09-30 run did, and was redone from the backup).

> [!GOTCHA] The old BP sheet viewer of the game (`W_TabsViewer`) expects version-1 PNGs (black ink, CSS-pixel boxes): with version-2 packages the ink is white (invisible on a light background) and the cursor is off, until the native sheet view replaces it (game `Docs/Systems/UI.md`).
