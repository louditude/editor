---
title: Hands Refresh Tool
type: workflow
status: stable
code:
  - tools/hands-refresh/
  - src/services/pianoPart/hands.js
related:
  - formats/notes-json.md
  - formats/sngzip.md
  - integration/game-contract.md
  - testing/bend-refresh.md
last_verified: 2026-11-23 @ e57a38d (+ uncommitted: score file per part, game T-363)
---

# Hands Refresh Tool

**When:** keys parts saved before 2026-11-07 have no `hand` on their notes, so the game's one-hand practice (game `T-303`, game ADR 0080) does not offer them. The tool adds the hands from the score file in the package, without a re-import.

**Prerequisites:**
- `npm install`.
- A score file in the package: each part reads its own (`instruments[i].scoreFile`, absent = `scoreFileName`; game `T-363`). Without one, the hands are split by pitch only.

## Steps

```
node tools/hands-refresh/cli.mjs <song.sngzip | folder> [...] --dry-run                    # what would change
node tools/hands-refresh/cli.mjs "../Mods/<song>.sngzip" --copy "hands test"               # a test copy next to it
node tools/hands-refresh/cli.mjs ../Mods --backup ../Saved/ModsBackup/hands-<date> --aliases ../Mods/song-hash-aliases.json
```

1. The tool loads each Piano part's score file headless, once per file (`loadScoreHeadless`). For every Piano part it extracts the part's score tracks (`instruments[i].scoreTracks`) again with `ScoreDataExtractor`:
   - A two-staff track gives each note its staff's hand: staff 0 is right, staff 1 is left.
   - Merged tracks get their hands from the track names, else from their pitch (`assignTrackHands`, the same rule as the import).
2. The hand is copied onto the notes of `notes{i}.json`, both `notes` and `notesOriginal`. A note matches by score time (`originalTime`, ±1 ms) and MIDI pitch. A note left without a hand takes one by pitch (`finalizeHands`).
3. The manifest part gets `hands: true` when both hands came out. Nothing else changes.
4. `--copy "<suffix>"` writes `<Artist - Title> (<suffix>).sngzip` with `(<suffix>)` added to the title, and leaves the song itself alone. Without `--copy` the song is rewritten in place. `--backup` copies the original first, and `--aliases` records old → new song hash.

## Verify

- The output line per part says how many notes came from the score, the notes per hand, and whether the part has hands.
- In the game, Play on the part asks *Which Hands?*.

## Pitfalls

- `notes{i}.json` changes, so the arrangement hash changes and the part's history in the game starts again. The song hash changes too: pass `--aliases` for in-place runs.
- Do not split by pitch when the score has staves. In Imagine the right hand plays chords below middle C: 684 of its 778 notes are below it, yet the staves give 699 right and 79 left.

## History

2026-11-07: written for the game's first one-hand check on Imagine and Feeling Good (`--copy "hands test"`). Both matched every note: Feeling Good from `Piano RH` / `Piano LH`, Imagine from a grand staff.
