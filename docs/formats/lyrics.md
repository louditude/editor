---
title: lyrics.json (Song Lyrics)
type: reference
status: stable
code:
  - src/services/LyricsService.js
  - src/services/psarc-lyrics.js
  - src/songsterr/lyrics.js
  - src/composables/useLyricsEditor.js
  - src/components/LyricsPanel.vue
  - src/components/LyricsPreview.vue
  - src/components/lanes/LaneLyrics.vue
  - src/store/project.js
  - src/EditorService.js
related:
  - formats/sngzip.md
  - flows/import-psarc.md
  - flows/import-notation.md
  - flows/sync-points.md
  - integration/game-contract.md
last_verified: 2026-12-22 @ d359bda (+ uncommitted: the Lyrics panel, lines without a time, timing by words, lines timed as a whole); before: 2026-12-22 @ d359bda (+ uncommitted: lyrics added after a split); before: 2026-12-20 @ 2db74d5 (+ uncommitted: the public copy for GitHub); before: 2026-12-19 @ 81f054d (+ uncommitted: the built-in imports are gone, importers replace them)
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
| `tracks[].audioIds` | number[] | Vocal stem indices into `manifest.audios`, optional. PSARC import with stems → `[2]` (Vocals). New lyrics in a song the editor split → its Vocals, or the track that took its sound (`splitLyricsTracks`, since 2026-12-22). |
| `lines[].whole` | bool | Only when `true`: just the start and the end of the line are known (below). |
| `lines[].syllables[]` | object[] | One display line. |
| `text` | string | Syllable text without markup. |
| `join` | bool | Only when `true`: no space after this syllable (`nine`+`teen` → "nineteen"). |
| `time`, `duration` | number (s) | Audio time, rounded to 1 ms. **Absent in a line that has no time yet** (since 2026-12-22, below). |
| `originalTime`, `originalDuration` | number (s) | Pre-sync values. `Shift track` moves both. Absent without a time. |
| `midi` | number | Melody pitch, only when the source has a real melody (RS placeholders dropped: one distinct value per song, or 254). |

### Lines without a time

A line has a time as a whole or not at all (`isLineTimed`). The editor never makes one up: a written line stays without a time until the user gives it one (owner 2026-12-22: "if a line has none, let it have none"). In memory its syllables hold `time: null, duration: 0, originalTime: null, originalDuration: 0`; in the file they have only `text` (and `join`).

- **Order in the file**: the timed lines stand sorted by start among themselves; a line without a time keeps its place in the list (`lyricsToSaveObject`, `timedLineOrder`). In the editor the list keeps the order of the text.
- **The game** skips syllables without `time` and drops lines and tracks left empty by that, so such a line is not shown. No game change was needed.
- **Editor 1.0.1 and older** drop these lines when they open the song, and saving there loses their text.
- Sync points, `Shift track`, Trim end and the display rule pass over them.

### Lines timed as a whole

One press per line says when the line starts and ends, not when its words are sung. Such a line is marked `"whole": true` (since 2026-12-22; owner: "it spreads the phrase evenly over the words, that will not do either"). Its syllables still carry an even spread for readers that know no better (older builds of the game and the editor), but the preview and the game (`FLyricsLine::bWhole`) **light the line up as a whole** at its start. Measured on Creep, whose words have exact times: the even spread is off by 0.4 s in the middle, 18 % of the words are within 0.2 s.

- `setWordTiming` and a dragged word border (`moveSyllableStart`) remove the mark: the words have times of their own (`hasWordTimes`). A line of one word never has it. Imported lines have word times.
- Another number of syllables in the line's text sets it again; merging with a line that has it, too.
- A line timed by hand in 1.0.0 / 1.0.1 has no mark and an even spread; it fills in as before until it is timed again.

## Import sources

| Source | Code | Lines | `join` | Time |
|---|---|---|---|---|
| PSARC `songs/bin/generic/<key>_vocals.sng` or `songs/bin/macos/…` (Mac packs, `findSngEntry`), `_jvocals.sng` (SNG `Vocals` section) | `readPsarcLyricsTracks` → `lyricsFromRocksmithVocals` | Split after RS suffix `+` | RS suffix `-` | `Time` + `timeOffset` (PSARC import passes `-finalCutSeconds`). Syllables ending before 0 are dropped |
| Songsterr import (editor and CLI): the lead vocal track's JSON (`newLyrics`) | `lyricSyllablesFromRevision` → `songsterrLyricsTrack` (`src/songsterr/lyrics.js`) | `groupSyllablesByCapitals`: break before a capitalized word ("I", "I'm", … only after `.` `?` `!`) or at a rest ≥ 1.5 s, even inside a word; 42-character cap | GP suffix `-` | Syllables aligned to the notes by DP (text lines to phrases between rests; grace / slurred notes and text left out after `...` cheap to skip), then bar positions on the clip grid (`time`) and the score bar starts (`originalTime`). 74% of words within 0.3 s of Whisper on six songs. Details: `flows/import-songsterr.md` |
| Score file: GP3/4/5/GPX/MusicXML, incl. Songsterr GP exports (AlphaTab `Beat.lyrics[line]`) | `scoreService.loadScoreLyrics` + `extractLoadedScoreLyrics` → `lyricsFromScoreTrack` | `groupSyllablesIntoLines`: break at a rest ≥ 0.6 s, or ≥ 0.15 s before a capitalized word; lines over 42 characters split at the widest word gap | GP suffix `-` | Beat start via `tickCache`. A syllable lasts over tied and empty-lyric beats (GP `_`) until the next syllable or rest |
| Written by hand in the panel (typed or pasted) | `lyricsTrackFromText` | One per row, `/` splits, blank rows skipped | Line-editor suffix `-` | `audio` timing; no line has a time until it is given one by hand (below). Until 2026-12-22 a placeholder, one line every 3 s |

## Editing: the Lyrics panel

Since 2026-12-22 (game `T-490`; owner: "it is in a modal, how do I wind the track?", "I let go of a phrase and it already puts in the next one") a **panel on the main screen** (`LyricsPanel.vue`) in the checklist's place, instead of the dialog `EditLyrics.vue`: the waveform, the transport and the zoom stay in reach. It opens from the LYRICS lane (pencil, Add, a click on a line) and from the checklist; **Done** or the header's Checklist button closes it. Its state is shared (`useLyricsEditor.js`). Every change goes to the song at once and can be undone in the panel (Undo, Ctrl+Z; `editLyrics`, `undoLyrics`).

**While it is open** (`AppContent.enterLyrics`, put back by `leaveLyrics` unless the user changed it meanwhile): the lyrics' vocal track is the active one (the linked track, else one that is called vocals, else the track that was picked or the first one), the Part and Click volumes are 0, at most 30 s are on screen (10 s by words), and the lyrics lane lies right under the vocal waveform.

**Giving lines a time** (tracks with `audio` timing; `score` tracks follow the sync points, the panel says so):

- **By lines**: play the song and **hold Space**, or the on-screen button, while the line is sung: press = its start, release = its end (`setLineTiming`). The line is timed as a whole (above); one that had word times keeps their rhythm, stretched.
- **By words** (the switch above the picked line): **one press per word**, the last word held to the end of the line (`setWordTiming`). A word lasts to the next press; syllables joined with `-` are one word. The next word is underlined, the block in the lane grows word by word. The line gets its times with the last word's release; until then a seek, another line or Backspace drops the presses and the line keeps what it had. Works on lines with and without a time; pausing in the middle is fine.
- **Speed**: the button beside the switch goes 100 % → 75 % → 50 % (`songPlayer.setRate`, `flows/sync-points.md` § Playback); the pitch drops with it. Closing the panel puts 100 % back.
- In both modes **only that line changes**: no other line gets a time or moves. The next line is picked and waits for its own press. Space on a stopped song starts it and times nothing.
- **In the lane** (`LaneLyrics.vue`): drag a line to move it, its edge to change its start or end. It snaps to the playhead and to other lines within 8 px (Alt: free). A click picks the line, a click beside the lines moves the playhead. The picked line shows its syllables where they are sung: drag the border between two to move where the second one starts (`cut` → `moveSyllableStart`; no other word moves). Dashed borders = the words are only spread evenly.
- Buttons for the picked line: **Play from here** (from 1 s before it), **Start here** (the line moves to the playhead), **Start here with the rest** (all later lines move by the same amount, `moveLineTo(…, { later })`), edit the text, clear the time, merge with the next, delete.

| Key | Action |
|---|---|
| Space | By lines: hold it from the picked line's start to its end. By words: press it at every word, hold the last one |
| Enter | Play / pause |
| ← → | 3 s back / forward |
| ↑ ↓ | Pick another line |
| Backspace | By lines: the line timed last loses its time and the song goes to 2 s before it. By words: the line once more, with what it had before its presses |
| Ctrl+Z | Undo in the panel; with nothing to undo there, the main screen's undo |

The keys go to a window capture listener, never while typing in a field or with a dialog open.

**The rest of the panel:**

- "38 / 38 lines have a time" (by words: "… are timed by words") with a progress bar; a line with word times has a "…" mark in the list; the list shows each line's start, or "—". The checklist's Lyrics step is done when every line has a time (`untimedLyricLines`).
- Import menu: project score file, another score file, **Write lyrics** (a text box, one row per line). Score import asks to clear sync points (score timing must start unscaled) only once a line with lyrics is chosen. Until 2026-12-19 Full also read a PSARC into the open song; the CDLC importer brings the lyrics with the whole song (game ADR 0145).
- Line text (double click or the pencil): syllables separated by spaces, trailing `-` joins the next one, a standalone `/` splits the line. The same syllable count keeps the timing; with another count the line keeps its span and its words lose their times (`whole`). Empty text deletes the line.
- Track settings (folded): name, language, vocal audio link, **Shift track** by N seconds, delete.
- Preview (`LyricsPreview.vue`): the current line with the sung part highlighted and the next line, on the song player's clock. The same line-visibility rule as the game (`findDisplayLineIndex`: 2 s lead-in, 1.5 s hold).

## Validation & edge cases

- `normalizeLyrics` drops syllables without text, empty lines and empty tracks; unknown `timing` → `audio`. A line where only some syllables have a time keeps those and loses the others.
- A lyric that really ends in `-` cannot be typed in the line editor (the suffix means "join").
- AlphaTab assigns GP lyric chunks to every non-rest beat, including tied beats. Songsterr counts only played (non-tied) beats, so lyrics of a Songsterr GP export can drift by one syllable after a tie. Check the preview and fix with line edits. The Songsterr import does not have this problem: it reads the lyrics from the Songsterr JSON itself.
- Deleting an audio track remaps `audioIds` (`remapLyricsAudioIdsAfterAudioDeleted`); merging tracks or splitting one by notes moves them too (`projectStore.remapAudioIds`, since 2026-11-12: a merged track takes its tracks' lyrics, a split track hands them to every new track).
- Test: `npm run test:lyrics [path/to/song_p.psarc ...]` (see `testing/test-scripts.md`).
