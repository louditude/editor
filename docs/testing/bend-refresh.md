---
title: Bend Refresh Tool
type: workflow
status: stable
code:
  - tools/bend-refresh/
  - src/services/bendCurve.js
related:
  - formats/notes-json.md
  - flows/import-notation.md
  - flows/import-psarc.md
  - architecture/sheet-render.md
  - testing/test-scripts.md
last_verified: 2026-11-23 @ e57a38d (+ uncommitted: score file per part, game T-363)
---

# Bend Refresh Tool

**When:** existing `.sngzip` packages were exported before the bend fixes of 2026-10-01 (game `T-159`, game `Docs/Decisions/0022-bend-curve-semantics.md`) and should get the current bend curves without a re-import. Symptoms: more rises on the game highway / bend monitor than the sheet shows, bends that reach their value only at the end of a long note, a peak with two labels.
**Prerequisites:** `npm install`. The package has a score file: each part reads its own (`instruments[i].scoreFile`, absent = `manifest.scoreFileName`, else any `.gp*` / MusicXML entry; game `T-363`). A part whose `scoreFile` is missing is skipped.

## Steps

```
node tools/bend-refresh/cli.mjs <song.sngzip | folder> [...] --dry-run --verbose   # what would change
node tools/bend-refresh/cli.mjs ../Mods --backup ../Saved/ModsBackup/bends-<date> --aliases ../Mods/song-hash-aliases.json
```

1. Loads each part's score file headless once (`loadScoreHeadless`), extracts every score track of each string arrangement again with `ScoreDataExtractor` (raw Guitar Pro bend points, tied chains merged by `bendCurve.mergeTieChainBend`). Piano arrangements are skipped.
2. Score tracks: manifest `instruments[i].scoreTracks`, else `detectScoreTracks` (needs ≥ 90 % of the notes).
3. Copies `bend` / `bendValues` / `maxBend` onto every note of `notes{i}.json` (`notes` and `notesOriginal`) at the same score time (`originalTime`, ±1 ms), string and fret. Times, edits, weights, sheets and every other entry stay.
4. Writes the package only when a `notes{i}.json` changed; prints per arrangement: matched notes, bent notes before → after, changed notes, bent notes without a match, the old → new arrangement hash. `--verbose` lists each changed curve (`position:step`).

## Verify

- `--dry-run --verbose` first: a typical fix turns `0.125:0 0.125:2 0.125:2 0.458:0 0.625:2 1.000:0` (a second rise at 0.625) into `0.125:0 0.125:2 0.458:0 1.000:0`.
- `0 bent notes unmatched` on every arrangement. Unmatched bent notes keep their old curve (the note was edited or moved in the editor).
- In the game: the highway and the bend monitor show as many rises as the sheet.

## Pitfalls

> [!GOTCHA] The arrangement hash is the MD5 of `notes{i}.json`. A rewrite orphans the game's profile stats and preset overrides of that arrangement (there is no arrangement-hash alias). `--aliases` only maps the song hash.

> [!GOTCHA] Songs converted from a PSARC before 2026-10-01 have wrong bends in `score.gp5` itself (`rs-to-score` split every sustained bend wrongly across its tied beats, `flows/import-psarc.md`). The refresh removes the extra rises but keeps that timing; exact curves need a re-import from the PSARC.

- A zero-length spike (up and down at one offset) becomes no bend at all, so "bends before → after" can drop by one.
