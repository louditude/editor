---
title: Technique Test Song
type: workflow
status: stable
code:
  - tools/technique-test/
related:
  - flows/import-notation.md
  - formats/notes-json.md
  - testing/psarc-verify.md
  - integration/game-contract.md
  - testing/detection-test.md
last_verified: 2026-11-05 @ 628f946
---

# Technique Test Song

**When:** checking which playing techniques survive a Guitar Pro import, or rebuilding the game's test song after changing `ScoreDataExtractor` or the game's note visuals. Game task `T-102`; results and game-side use: game `Docs/Reference/NoteImportPipeline.md` § Technique coverage.
**Prerequisites:** `npm install`, `ffmpeg` on `PATH`.

## Steps

```
node --import ./tests/alias-register.mjs tools/technique-test/build.mjs              # writes to ../Mods
node --import ./tests/alias-register.mjs tools/technique-test/build.mjs --out <dir>  # other folder
node --import ./tests/alias-register.mjs tools/technique-test/build.mjs --no-audio   # .gp + report only
```

1. Edit `tools/technique-test/all-techniques.atex` (alphaTex). One technique per `\section`, the section name says which. alphaTex string 1 = high e.
2. Run the script. It writes:

| Output | What |
|---|---|
| `tools/technique-test/all-techniques.gp` | Guitar Pro 7 file (AlphaTab `Gp7Exporter`). Can be opened in Guitar Pro or imported with Import part |
| `../Mods/Louditude Test - All Techniques.sngzip` | Test song for the game. `audio0` = synthesized tab (sonivox soundfont, linked to the instrument), `audio1` = click, `preview.mp3`, the `.gp` as score file |
| `tools/technique-test/report.md` | Per section: techniques in the AlphaTab model after loading the `.gp` vs the `notes.json` fields written for its notes |

### The guide song

`tools/technique-test/build-guide.mjs` builds a second song from `guide-techniques.atex`: "Louditude Guide - Techniques", every technique alone (one bar, two empty bars after it), single notes on string 4 at fret 7. It writes `guide-techniques.gp`, `../Mods/Louditude Guide - Techniques.sngzip` and `guide-techniques.json` (technique → time of its first note), which the game's picture script reads. Game side: `Docs/Workflows/GuideShots.md`.

```
node --import ./tests/alias-register.mjs tools/technique-test/build-guide.mjs [--out <dir>]
```

## How it works

- alphaTex → AlphaTab score → `.gp` bytes → `ScoreLoader.loadScoreFromBytes` (the model Import part gets).
- Notes / measures / beats: the production `ScoreDataExtractor` with a headless tick lookup (`MidiFileGenerator`), as in `tools/psarc-verify/convert-headless.mjs`.
- Manifest: the production `projectStore` (`addInstrument`, `initializeBeatsIfEmpty`, `getSaveObject`), zip layout as `EditorService` `buildProjectZipFromStore`.
- Shared with `tools/detection-test`: `tools/technique-test/song-builder.mjs` (alphaTex load, tick lookup, synth render, WAV / ffmpeg, `importIntoStore`, `writeSongZip`).
- Audio: `AlphaSynth.prototype.exportAudio` (the exporter class is not exported by AlphaTab) → WAV → `ffmpeg` MP3.

## Verify

- The script prints `wrote …sngzip` and exits 0. alphaTex errors abort with line numbers.
- In the game the song shows up in Play a Song as "Louditude Test - All Techniques".

## Pitfalls

> [!GOTCHA] AlphaTab's `Gp7Exporter` drops "custom" bends (more points than origin / middle / destination). Write multi-step bends as prebend-bend or bend → tie → release, as Guitar Pro does.

> [!GOTCHA] alphaTex `{t}` on a note is a tie, not a tap. Beat tap is `fret.string.duration{tt}`; left-hand tap is `{lht}`. Fingers: `lf` / `rf` 1 = thumb … 5 = little.

- Headless differences from the editor: no loudness curve, no `volumes`, no cover. Sheet PNGs and the sheet layout (`sheet{i}.json`) are rendered by `writeSongZip` since 2026-09-30 (alphaTab + alphaSkia, instrument `i` = score track `i`, `architecture/sheet-render.md`). `fixMidiNotes` is copied (`ScoreService` pulls in the browser-only AlphaTabApi loader).
- The extractor logs `[ScoreDataExtractor] …` lines for tied slides; they are noise here.
