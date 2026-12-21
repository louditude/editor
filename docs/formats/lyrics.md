---
title: lyrics.json (Song Lyrics)
type: reference
status: stable
code:
  - src/services/LyricsService.js
  - src/services/psarc-lyrics.js
  - src/songsterr/lyrics.js
  - src/components/Modals/EditLyrics.vue
  - src/store/project.js
  - src/EditorService.js
related:
  - formats/sngzip.md
  - flows/import-psarc.md
  - flows/import-notation.md
  - flows/sync-points.md
  - integration/game-contract.md
last_verified: 2026-12-20 @ f1e0d69 (+ uncommitted: the public copy for GitHub); before: 2026-12-19 @ 6fd5704 (+ uncommitted: the built-in imports are gone, importers replace them)
---

# lyrics.json (Song Lyrics)

Optional entry in the `.sngzip`, one per song. Design, source research (Rocksmith 2014 PSARC, Songsterr) and owner decisions: game repo `Docs/Decisions/0012-lyrics-format.md`.

**Producer:** `lyricsToSaveObject` in `src/services/LyricsService.js`, written by `buildProjectZipFromStore` (`src/EditorService.js`) only when at least one track has lines.
**Consumers:** the editor (`projectStore.applyProjectObject` → `setLyrics`) and the game (`FSongDataParser::ParseLyrics`, karaoke overlay `ULyricsDisplay`).
**Versioning:** none. Missing optional fields = defaults.

## Structure

```json
{ "tracks": [ {
    "name": "Vocals (Romaji)", "lang": "ja-Latn", "timing": "audio", "audioIds": [2],
    "lines": [ { "syllables": [
      { "text": "Atara", "join": true, "time": 12.597, "duration": 0.911,
        "originalTime": 12.597, "originalDuration": 0.911, "midi": 67 } ] } ] } ] }
```

| Field | Type | Meaning |
|---|---|---|
| `tracks[].name` | string | Display name (`Vocals`, `Vocals (Japanese)`, score track name). |
| `tracks[].lang` | string | BCP-47 tag, optional. PSARC: `ja` for `jvocals`, `ja-Latn` for the romaji `vocals` of the same song, else empty. |
| `tracks[].timing` | `"audio"` \| `"score"` | `audio`: already in audio time (PSARC). Sync points never move it. `score`: from the score tempo (GP/Songsterr). Sync points move it like notes, "Clear All Sync Points" restores `originalTime`. |
| `tracks[].audioIds` | number[] | Vocal stem indices into `manifest.audios`, optional. PSARC import with stems → `[2]` (Vocals). |
| `lines[].syllables[]` | object[] | One display line. |
| `text` | string | Syllable text without markup. |
| `join` | bool | Only when `true`: no space after this syllable (`nine`+`teen` → "nineteen"). |
| `time`, `duration` | number (s) | Audio time, rounded to 1 ms. |
| `originalTime`, `originalDuration` | number (s) | Pre-sync values. `Shift track` moves both. |
| `midi` | number | Melody pitch, only when the source has a real melody (RS placeholders dropped: one distinct value per song, or 254). |

## Import sources

| Source | Code | Lines | `join` | Time |
|---|---|---|---|---|
| PSARC `songs/bin/generic/<key>_vocals.sng` or `songs/bin/macos/…` (Mac packs, `findSngEntry`), `_jvocals.sng` (SNG `Vocals` section) | `readPsarcLyricsTracks` → `lyricsFromRocksmithVocals` | Split after RS suffix `+` | RS suffix `-` | `Time` + `timeOffset` (PSARC import passes `-finalCutSeconds`). Syllables ending before 0 are dropped |
| Songsterr import (editor and CLI): the lead vocal track's JSON (`newLyrics`) | `lyricSyllablesFromRevision` → `songsterrLyricsTrack` (`src/songsterr/lyrics.js`) | `groupSyllablesByCapitals`: break before a capitalized word ("I", "I'm", … only after `.` `?` `!`) or at a rest ≥ 1.5 s, even inside a word; 42-character cap | GP suffix `-` | Syllables aligned to the notes by DP (text lines to phrases between rests; grace / slurred notes and text left out after `...` cheap to skip), then bar positions on the clip grid (`time`) and the score bar starts (`originalTime`). 74% of words within 0.3 s of Whisper on six songs. Details: `flows/import-songsterr.md` |
| Score file: GP3/4/5/GPX/MusicXML, incl. Songsterr GP exports (AlphaTab `Beat.lyrics[line]`) | `scoreService.loadScoreLyrics` + `extractLoadedScoreLyrics` → `lyricsFromScoreTrack` | `groupSyllablesIntoLines`: break at a rest ≥ 0.6 s, or ≥ 0.15 s before a capitalized word; lines over 42 characters split at the widest word gap | GP suffix `-` | Beat start via `tickCache`. A syllable lasts over tied and empty-lyric beats (GP `_`) until the next syllable or rest |
| Written by hand in the dialog (typed or pasted) | `lyricsTrackFromText` | One per row, `/` splits, blank rows skipped | Line-editor suffix `-` | `audio` timing. Placeholder: one line every 3 s from 0, until timed by hand (below) |

## Editing (`EditLyrics.vue`)

Sidebar → **Lyrics** → dialog (works on a copy; **Save** writes to the store, **Cancel** drops changes).

- Import menu: project score file, another score file. Until 2026-12-19 Full also read a PSARC into the open song; the archive code left the editor (game ADR 0145), and the CDLC importer brings the lyrics with the whole song. Score import asks to clear sync points (score timing must start unscaled) only once a line with lyrics is chosen; before 2026-10-23 it cleared them first and then could find no lyrics at all.
- **Write lyrics** (the button of the empty dialog, also the last item of the Import menu): a text box, one row per line. Adding it starts timing by hand, when the song has audio.
- **Time the lines** (tracks with `audio` timing; `score` tracks follow the sync points, so the dialog says it cannot be done there): play the song and hold Space, or the on-screen button, for as long as each line is sung. Press = line start, release = line end, the syllables spread evenly over the span (`setLineTiming`), so the per-word fill is approximate. Space while paused starts the song and times nothing. Clicking a line's time moves the cursor there and seeks 1 s before it. Order is kept: a line cannot start before the previous one ends, and later lines it runs into move back with their lengths. Space goes to a window capture listener only while timing, and never when typing in a field.
- Per track: name, language, vocal audio link, **Shift track** by N seconds, delete.
- Per line: edit text. Syntax: syllables separated by spaces, trailing `-` joins the next one, a standalone `/` splits the line. The same syllable count keeps the timing; a different count spreads the line's span evenly. Empty text deletes the line. Merge-with-next and delete buttons. The time button seeks the player 1 s before the line.
- Preview: current line with the sung part highlighted and the next line, driven by the waveform player time. The same line-visibility rule as the game (`findDisplayLineIndex`: 2 s lead-in, 1.5 s hold).

## Validation & edge cases

- `normalizeLyrics` drops syllables without text or time, empty lines and empty tracks; unknown `timing` → `audio`.
- A lyric that really ends in `-` cannot be typed in the line editor (the suffix means "join").
- AlphaTab assigns GP lyric chunks to every non-rest beat, including tied beats. Songsterr counts only played (non-tied) beats, so lyrics of a Songsterr GP export can drift by one syllable after a tie. Check the preview and fix with line edits. The Songsterr import does not have this problem: it reads the lyrics from the Songsterr JSON itself.
- Deleting an audio track remaps `audioIds` (`remapLyricsAudioIdsAfterAudioDeleted`); merging tracks or splitting one by notes moves them too (`projectStore.remapAudioIds`, since 2026-11-12: a merged track takes its tracks' lyrics, a split track hands them to every new track).
- Test: `npm run test:lyrics [path/to/song_p.psarc ...]` (see `testing/test-scripts.md`).
