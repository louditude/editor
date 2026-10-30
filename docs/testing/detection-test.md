---
title: Detection Test Songs
type: workflow
status: stable
code:
  - tools/detection-test/
  - tools/technique-test/song-builder.mjs
related:
  - testing/technique-test.md
  - integration/game-contract.md
last_verified: 2026-09-30 @ e759cdb
---

# Detection Test Songs

**When:** the game measures its note detector (console `DetectTest`, game task `T-135`, game page `Docs/Workflows/DetectionTests.md`), or a case was added to the suite.
**Prerequisites:** `npm install`, `ffmpeg` with `libvorbis` and `libmp3lame` on `PATH`.

## Steps

```
node --import ./tests/alias-register.mjs tools/detection-test/build.mjs                        # all songs -> ../Mods/DetectionTest (folder replaced)
node --import ./tests/alias-register.mjs tools/detection-test/build.mjs --only chords,bend     # song ids from suite.mjs
node --import ./tests/alias-register.mjs tools/detection-test/build.mjs --out <dir>
```

1. Edit `tools/detection-test/suite.mjs`:
   - `SONGS` (incl. `very-fast-160` … `very-fast-220`: 16th lines, and `fast-chugs-200`): `id`, `title` (the game shows "Detection Test - <title>"), `duration` + `items` (alphaTex beats of one section; bars are filled with rests), `sounds`, `negatives`, optional `tuning`, `capo`, `a4`, `tempo` (default 100), `bass`.
   - `GUITAR_SOUNDS` / `BASS_SOUNDS`: General MIDI program of the sonivox soundfont, optional `drive` (tanh fuzz after the synth).
   - `NEGATIVES`: audio transforms of the items — `semitone` (every fret +1), `silence`, `wrong chord` (every fret +5).
2. Run the script. It writes one `.sngzip` per song and `tools/detection-test/report.md` (setup, section count, notes per section, `notes.json` technique fields seen — a check that the technique survives the import).

## How it works

- Song layout: one rest bar, then per sound a `\section "<sound>"` with the items and a rest bar (decay room), then per negative `\section "NEG <kind> / <sound>"`. The chart (`.gp` → production `ScoreDataExtractor` + `projectStore`, `importIntoStore` in `tools/technique-test/song-builder.mjs`) always has the song's items; NEG sections play transformed audio against it. Since 2026-09-30 the songs carry sheet music (`writeSongZip`, `architecture/sheet-render.md`).
- Stem: the song's **audio** alphaTex (each section's own items) is rendered once per distinct GM program, each time from its own score with `\instrument <program>` (changing `playbackInfo.program` on a loaded score does not reach the synth). Sections are spliced from the render of their sound at the section starts (256-sample crossfade), `drive` sounds get `tanh(drive·x)/tanh(drive)·0.5`. Songs with `a4` are pitch-shifted to it with ffmpeg (`asetrate` + `aresample` + `atempo`) and carry it as the arrangement `hz`; `capo` goes to the arrangement `capo` (AlphaTab's MIDI already includes it).
- One stem `audio0.ogg` (Ogg Vorbis q6) linked to the arrangement, no click, `preview.mp3`; artist and album `Detection Test`.

## Verify

- `wrote …sngzip (N sections, M notes each, S s)` per song, exit 0.
- `report.md` lists the expected `notes.json` field per technique song.
- In the game: `DetectTest "Single notes"` gives 100 % on every sound and 0 % on its NEG sections.

## Pitfalls

> [!GOTCHA] alphaTex beat effects need an explicit duration on the beat (`12.1.8{tt}`); note effects go right after the note (`5.3{h}`). In JavaScript template strings `\t` is a tab: write alphaTex headers as `'\\title ...'` or `String.raw`.

> [!GOTCHA] A negative transform must keep beat durations (the stem is spliced by time): `silence` keeps an explicit `.dur`.

> [!GOTCHA] The synth is not a guitar: hammer-ons / pull-offs get a new attack, dead notes and palm mutes are AlphaSynth approximations, pinch harmonics are plain tones. Results show detector logic, not real-guitar accuracy.
