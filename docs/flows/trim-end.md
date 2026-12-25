---
title: Trim the End of a Song
type: workflow
status: stable
code:
  - src/utils/songTrim.js
  - src/services/SongTrimService.js
  - src/components/Modals/TrimEnd.vue
  - src/components/AppContent.vue
  - src/App.vue
  - src/utils/previewAudio.js
  - src/locales/en/trimEnd.json
  - tests/song-trim.js
related:
  - formats/sngzip.md
  - formats/notes-json.md
  - formats/lyrics.md
  - formats/lighting.md
  - flows/sync-points.md
  - architecture/project-store.md
last_verified: 2026-12-24 @ d41d0f6 (+ uncommitted: sync points by the line, removed one by one, undone); before: 2026-11-20 @ b29b9f3 (+ uncommitted; App.vue / import services: the CDLC and online tab importers load on demand, Full only, game ADR 0114)
---

# Trim the End of a Song

Owner, 2026-11-13: "the editor can trim the song at the end: every audio is cut, every note is cut, the end time is set in the metadata". Both editions (Web Audio only, no stem engine).

## Entry point

Transport → **Trim end** (next to Add sync, enabled once a waveform is loaded). It pauses playback and opens `TrimEnd.vue` with the cursor's time as the new end.

## The dialog

- **Song length now**: the longest track, measured when the dialog opens (`measureSongLength`, `src/services/SongLengthService.js`; cached per file).
- **New end (m:ss.ss)**: starts at the cursor (the song length when the cursor is at 0 or at the end). Takes `3:41.50`, `3:41,50`, `221.5` or `221,5` (`parseSongTime`). Allowed: from 1 s (`MIN_SONG_SECONDS`) up to just before the current length.
- **Fade out, seconds**: 0–30, default 0. Every cut ends with at least a 10 ms linear fade (`MIN_FADE_SECONDS`), so the last sample does not click.
- A live summary of what goes (`previewTrim`, run on a copy): how much is cut off, notes per part, lyric lines, preset changes, light cues, bars, sync points.
- **Trim**: no undo (the editor has none, `architecture/project-store.md`); the song file changes only when it is saved.

## What a trim at `end` does (`trimSongEnd`)

All times compare with a 1 ms tolerance: something at `end` + 0.4 ms starts at the end and goes.

| Data | Change |
|---|---|
| Audio tracks (`_audios[i].file`) | Each track longer than `end` is decoded at 48 kHz, cut at `end`, faded, and replaced by a stereo 16-bit WAV `<name>_trimmed.wav` (`cutAudioFile`, `encodeWav` from `src/utils/previewAudio.js`). The save encodes it to Ogg like every track (one more lossy encode for a track that was Ogg, as with Merge tracks). Shorter tracks are left as they are. All tracks are cut before anything changes: a failed decode leaves the song untouched; tracks replaced meanwhile → "changed", nothing applied |
| The mix a stem split replaced (`_splitSource`, for Split again) | Cut the same way, so a later Split again does not bring the cut end back |
| Part notes (`notes`) | Groups starting at or after `end` go; notes inside a kept group that start there go; a note ringing past `end` is shortened to it, its `originalDuration` scaled by the same ratio, its bend curve (`bendValues`, positions are of the note's own length) stretched and cut at the value it reached, `bend` / `maxBend` = the new maximum; a cursor-only group's `duration` is cut too |
| `notesOriginal` | Loses the same groups (matched by `originalTime`) and gets the same cuts, so **Clear sync** cannot bring removed notes back |
| `measures` | Bar starts at or after `end` go |
| `presets[].timestamps` | Changes at or after `end` go (a preset may be left with none). `loudness` is measured again on save |
| `loudnessCurve` | Steps from `end` on are dropped, `durationSec` = `end` (the steps before measured the same sound) |
| `_beats` / `_beatsOriginal` | Beats at or after `end` go, then empty bars; `_beatsOriginal` loses the same bars and beats (matched by position) |
| `_multiSyncPoints` | Points at or after `end` go; the undo steps of the sync points are dropped (`flows/sync-points.md` § Undo) |
| Lyrics | Syllables starting at or after `end` go, a syllable held past it is shortened (`originalDuration` scaled); empty lines and tracks go |
| Lights (`manifestMeta.lights`) | Cues starting at or after `end` go (a cue lasts until the next one, so none needs shortening) |
| `manifestMeta.seconds` | `end`, rounded to 1 ms, when at least one track was cut. The save measures the audio again and gets the same value |
| `volumes` | Cleared; recomputed on save |

Then `audioRevision++`: the waveform reloads at the same place (clamped to the new length), the lanes and the sheet cursor redraw.

## Not changed

- Sheet pages and `sheet{i}.json` (keyed by score time): bars after the end still show on the sheet; no note plays there.
- `preview.mp3`: a separate clip, not re-cut. If it was taken from the removed end, make a new one in Song info.
- The score file.

## Gotchas

> [!GOTCHA] The cut track is WAV in memory: a 5-minute stereo track is ~55 MB until the save encodes it to Ogg.

- Test: `npm run test:song-trim` (`tests/song-trim.js`, plain Node, the song data side only; the audio cut needs Web Audio).
