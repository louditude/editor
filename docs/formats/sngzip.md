---
title: .sngzip Project Archive
type: reference
status: stable
code:
  - src/utils/stemEncoding.js
  - src/EditorService.js
  - src/store/project.js
  - src/constants/project.js
  - src/constants/instrumentTypes.js
  - src/types/project.d.ts
  - src/utils/volumeAnalysis.js
  - src/utils/loudnessAnalysis.js
  - src/utils/presetLoudness.js
  - src/utils/loudnessAdjust.js
  - src/utils/noteSpeed.js
  - src/services/PresetLoudnessService.js
  - src/services/SongLengthService.js
  - src/utils/songLength.js
  - src/utils/fileNames.js
related:
  - formats/notes-json.md
  - formats/lighting.md
  - formats/preset-chain.md
  - formats/lyrics.md
  - integration/game-contract.md
  - flows/export.md
  - architecture/sheet-render.md
last_verified: 2026-12-24 @ d41d0f6 (+ uncommitted: the loudness filter in silence); before: 2026-12-20 @ 3d76227 (+ uncommitted: the fixes of the bug hunt); before: 2026-12-16 @ b8a7db6 (+ uncommitted: manifestMeta.author, Version in Song info, keys / drums without loudness curve); before: 2026-12-11 @ f2d17e0 (+ uncommitted game T-418: extended range imports, settings and package checks); before: 2026-12-08 @ f2d17e0 (+ uncommitted: part note speed, game ADR 0121)
---

# .sngzip Project Archive

The editor's only save format. A `.sngzip` is a plain **ZIP** archive holding one song: metadata, audio tracks, per-instrument notes, sheet images, cover, preview, preset chains and lighting. The same file is the editor's project file **and** the game's mod file.

**Producer:** `buildProjectZipFromStore` in `src/EditorService.js` (called by `editorService.save`). Manifest body comes from `projectStore.getSaveObject` in `src/store/project.js`.
**Consumers:** the editor itself (`parseProjectZip` + `projectStore.applyProjectObject`) and the UE game (`FSongDataParser` in the game repo, `Source/Louditude/Private/SongData/SongDataParser.cpp`). See `integration/game-contract.md` for what the game actually reads.
**Versioning:** no format version field. `manifestMeta.version` is a user-editable *project* version (default `"1"`, the **Version** field of Song info since 2026-12-16), used only in the file name. Compatibility is kept by tolerant readers (legacy `audioId`, legacy `music.xml`, legacy string presets).

File name on save: `{artist} - {title} v{version}.sngzip` (characters `\/?%*:|"<>` replaced with `_`, in the version too; empty artist / title → `Project`, empty version → `1`; `src/utils/fileNames.js`).

## Archive entries

| Entry | Required | Written by | Notes |
|---|:-:|---|---|
| `manifest.json` | yes | `getSaveObject()` pretty-printed (2 spaces) | First entry in the ZIP. |
| `audio{i}.ogg` | ≥ 1 | each `_audios[i].file` with a Blob | **Ogg Vorbis** (since 2026-09-29): save encodes every source that is not Ogg Vorbis by its content (`isOggVorbis`: the first packet; Opus and FLAC come in `.ogg` files too and were stored as they were before 2026-12-20, the game cannot play them) (`encodeStemToOgg`, `src/utils/stemEncoding.js`: Web Audio decode at 48 kHz, `wasm-media-encoders` libvorbis, VBR quality 6 ≈ 192 kbps), stored without deflate. Index = position in `manifest.audios`. The game uses Ogg stems directly; MP3 stems it re-encoded at every song start (game `T-133`). Older archives have `audio{i}.mp3`; both load. |
| `notes{i}.json` | one per instrument | `{ notes, notesOriginal, measures }` | Index = position in `manifest.instruments`. See `formats/notes-json.md`. |
| `sheet{i}_{j}.png` | per sheet | `instrument.sheets[j].image` | `i` = instrument index, `j` = page index. Size is stored in `manifest.instruments[i].sheets[j]`. Sheet v2 (2026-09-30, `architecture/sheet-render.md`): **white ink on a transparent background**, 1536 px wide, pages ≤ 2048 px high cut between systems; stacked in order they are the coordinate space of `sheet{i}.json`. v1 pages: black ink on white, device-pixel sized. |
| `sheet{i}.json` | with a sheet layout | `instrument.sheetLayout` (compact JSON) | Sheet layout v2 (2026-09-30): beats, note heads, bars on the pages, keyed by score time. See `formats/sheet-json.md`. |
| `cover.png` | no | cover data-URL, base64-decoded | 512x512 (`COVER_SIZE`) from every source: manual pick, CDLC, the tab site. Stretched (no crop), nearest-neighbour (no smoothing). Bytes may actually be JPEG if the data-URL was `image/jpeg` (the name is always `cover.png`). |
| `preview.mp3` | no | `_previewAudio` | 30 s clip, see `flows/export.md`. |
| `lyrics.json` | no | `lyricsToSaveObject(projectStore._lyrics)` | Only when a track has lines. See `formats/lyrics.md`. |
| score file | no | `_scoreFile` under `manifest.scoreFileName` | `score.gp5` after CDLC import; the original GP/MusicXML file after manual import, or `score.gp` with the repeats written out (`flows/import-notation.md`, since 2026-12-20). Legacy projects: `music.xml`. Editor-only (the game ignores it). |

Save refuses to run (`ensureValidProjectState`) unless `manifestMeta.title` is non-empty and at least one audio track has a loaded file.

## manifest.json

```json
{
  "manifestMeta": { "artist": "", "title": "", "album": "", "year": "", "seconds": "", "credits": "", "version": "1", "lights": { } }
  "updatedAt": "2026-10-02T09:15:00.000Z"
  "audios": ["Drums", "Bass", "Vocals", "Other"]
  "instruments": [ { } ]
  "volumes": [ { "time": 0, "volume": 0.412 } ]
  "_beats": [ { "data": [0.121, 0.914, 1.708, 2.501] } ]
  "_beatsOriginal": [ ]
  "_multiSyncPoints": [ { "start": 0.121, "reg": null } ]
  "scoreFileName": "score.gp5"
  "editor": { "kind": "split" }
}
```

### editor

Editor-only, the game ignores it (since 2026-11-09, game ADR 0084); absent in older packages and when the kind is unknown. `kind`: what audio the song was made from, `"stems"` (separate tracks), `"split"` (one file, split into instruments) or `"single"` (one file kept). The song checklist's steps follow it (`flows/new-song.md`).

### updatedAt

ISO 8601 UTC time of the last save (since 2026-10-02, owner decision for game `T-155`). The editor (`getSaveObject`) and the the tab site CLI (`src/tones/sngzip.js`) write it on **every** save, even without changes; the game writes it too when it saves a preset into the package (game `T-155`, preset editor "Save into a Song File…"; it then changes only that preset's `code` and `updatedAt`, see `integration/game-contract.md`). Older packages have none. It tells which copy of a song is newer; it also changes the package bytes, and so the game's song hash, on every save.

### manifestMeta

| Field | Type | Meaning |
|---|---|---|
| `artist`, `title`, `album`, `year`, `credits` | string | Song metadata. `title` is required to save. |
| `seconds` | number (a string in older packages) | Song length in seconds: the **longest audio track**, decoded, millisecond precision (`224.514`). The game ends the song here. Measured on every save (`refreshSongLength`, `src/services/SongLengthService.js`; rules in `src/utils/songLength.js`), after Import Audio and the the tab site import, and when Edit Project / Edit Lights open; Edit Project shows it read-only. **Trim end** (`flows/trim-end.md`, since 2026-11-13) cuts the tracks and sets it to the new end. Before 2026-10-28 (game `T-259`) the the tab site import wrote the clip's last bar point (It's My Life: 274 on a 224.5 s recording, ~50 s of silence; most songs 3–6 s short, the last bar cut), Import Audio measured only the first track and the field could be typed; CDLC imports wrote a rounded integer string. Existing packages: `tools/song-length-refresh` (`flows/export.md`). |
| `author` | string | Who made the song package (the chart), since 2026-12-16 (owner): the **Author** field of Song info, trimmed; `""` when not given. The game shows it on the song list's details panel ("Chart by …"); older packages have none. Not the song's composer (that is `artist`), and not `credits` (free text the game does not read). |
| `version` | string | Project version, default `"1"`, the **Version** field of Song info (since 2026-12-16; before, nothing in the editor set it). Only used in the file name. |
| `lights` | object | Lighting, see `formats/lighting.md`. Always written (defaults if never edited). |

### audios

Array of strings: the description of each audio track. `audios[i]` ↔ `audio{i}.ogg` (`.mp3` in older archives). Instruments reference tracks by this index (`audioIds`), lighting by `audio_channel` + `source_param`.

### instruments[]

| Field | Type | Meaning |
|---|---|---|
| `name` | string | Display name (defaults: `Piano` / `Guitar` / `Bass` / `Drums`; CDLC import uses the GP5 track name, e.g. `Lead`). |
| `type` | number | `0` Piano, `1` Guitar, `2` Bass, `4` Drums (`src/constants/instrumentTypes.js`; drums since 2026-10-09, game `T-217`). No other values are produced. A drum part has `tuning: []`, no `presets`, and its notes are hits (`formats/notes-json.md`, "Drum hits"). |
| `tuning` | number[] | Open-string MIDI notes without the capo, **thin → thick** (e.g. `[64,59,55,50,45,40]`): a note on one-based string `s` sounds `tuning[tuning.length - s] + capo + fret`. The array holds 6–8 guitar or 4–6 bass strings. An extra the tab site capo lowers every stored open pitch, and notation import corrects a detected written octave. |
| `hz` | number | The song's A4 in Hz, the pitch the recording is tuned to: `440`, or `440·2^(cents/1200)` from the RS2014 `CentOffset` on CDLC import, or what the author typed in **Song info → A4 of the recording** (two decimals, no musical limit: 441 stays 441; only 220–880 Hz, the game's tape range; since 2026-11-09, game ADR 0088), or on a the tab site import the A4 the tab's author wrote in its description ("A = 446 Hz", `a4FromText`). One value for the whole song: Song info writes it to every part, and a part added at 440 to a song off 440 takes the song's. The game reads the guitar / bass parts first and asks the player to play the song as recorded or retuned to 440 Hz. |
| `capo` | number | Capo fret, `0` = none. Frets in `notes{i}.json` count from it. From the score's staff (Guitar Pro, the CDLC GP5) plus a the tab site part's capo. Packages imported from a CDLC or a Guitar Pro file with a capo before 2026-11-09 have `0` here (import: `flows/import-notation.md`). |
| `hands` | bool | Only `true`, only on a Piano part whose notes carry both `hand` values (`formats/notes-json.md`; since 2026-11-07, game `T-303`). The game then asks which hands the player plays in Play a Song and an online practice. |
| `difficulty` | number | `0` Very Easy … `4` Expert (`editorService.getDifficulty`). Preselected on import from the notes (`reference/difficulty-estimation.md`), editable in the Part dialog. Packages saved before 2026-09-28 usually hold `0`. |
| `audioIds` | number[] | Sorted, unique indices into `audios`. Legacy readers accept a single `audioId` (`-1` = none). |
| `sheets` | `{width,height}[]` | Page sizes of `sheet{i}_{j}.png`. |
| `scoreTracks` | number[] | Editor-only (the game ignores it), since 2026-09-30: indices into the score file's tracks the part was made from (two for a merged piano). Written by the editor import (when the whole score was loaded), the the tab site CLI and `tools/sheet-render`; used to re-render the sheet. |
| `reviewed` | bool | Editor-only, only `true` (since 2026-11-09): the part's window was opened, the checklist's "Check the parts". |
| `audioLinked` | bool | Editor-only, only `true` (since 2026-11-09): the part went through "Parts and their tracks", also when left without a track. |
| `presets` | object[] | Effect presets with activation times, see `formats/preset-chain.md`. Template presets of the the tab site import also carry `template`, `templateVersion`, `templatePedals`, `templateHash` (editor / tools only). Each preset may carry `loudness`, see below. |
| `loudnessCurve` | object \| null | Target loudness contour, see below. **Guitar and bass parts only** (`isLeveledInstrumentType`): left out on Piano and Drums parts since 2026-12-16, see below. |
| `loudnessCurveSource` | number[] | Audio indices that were analyzed for `loudnessCurve`. Editor bookkeeping only; remapped when a track is deleted, and the curve is measured again after a stem split (`refreshLinkedLoudnessCurves`). Guitar and bass only. |
| `loudnessAdjust` | object (optional) | The author's hand adjustment of the game's leveling target for this part, see below. Left out when it changes nothing, and always on Piano and Drums parts. |
| `noteSpeed` | number (optional) | The part's note speed on the game's 3D highway, `0.3` … `3` (30–300 %, whole percents), since 2026-12-08 (owner; game ADR 0121). Set with the **Note speed in 3D** slider of the Part dialog (step 5 %, not on drum parts; `src/utils/noteSpeed.js`). Left out at `1`; a package without it plays at 100 %. The game multiplies it with its fixed boost (1.75 guitar / bass, 1.8 3D piano) and the player's own Note Speed setting: the notes fly faster or slower, the highway keeps its length, so faster notes show up later. |

`measures` and `notes` live in `notes{i}.json`, not in the manifest.

### loudnessCurve

Produced by `analyzeLoudnessCurve` in `src/utils/loudnessAnalysis.js` (ITU-R BS.1770 K-weighting, 48 kHz mono mix of the analyzed tracks).

| Field | Type | Meaning |
|---|---|---|
| `step` | number | Hop in seconds (`0.5`). |
| `t0` | number | Start time (`0`). |
| `durationSec` | number | Analyzed length. |
| `lufs` | number[] | Short-term loudness (3 s window) per step, rounded to 0.01. Silent windows are filled (held/interpolated), floored at p90 − 10 dB, smoothed over 1.5 s. |
| `held` | boolean[] | `true` where the original window was below −60 LUFS and was filled. |

**Guitar and bass only** (since 2026-12-16, owner: "the piano's volume curve is not used, remove it, maybe for drums too"). The game levels only a player whose sound comes through an audio input (`SessionAllowsLoudnessAutoLevel`): keys are a MIDI synth and drums a microphone with no monitor or a MIDI kit, so a curve or an adjustment on those parts never did anything. The Part dialog shows the curve and the adjustment only for guitar and bass; the notation import, Generate piano part and the curve refresh after a stem split make none for piano or drums; `getSaveObject` leaves the three fields out of those parts and `applyProjectObject` drops them from an older package (it then saves without them).

Source selection (`generateInstrumentLoudnessCurve`): the instrument's `audioIds`; if empty, audio track `0`, and then the whole curve is shifted so its gated mean is **−14 LUFS** (`FALLBACK_TARGET_LUFS`).

### loudnessAdjust

Since 2026-11-11 (owner: lift a part's loudness a little, or pin it to a level by hand, in the editor; the game applies it). Set in the Part dialog under **Advanced**, below the loudness curve (`EditInstrument.vue`); normalized by `src/utils/loudnessAdjust.js`.

| Field | Type | Meaning |
|---|---|---|
| `offsetDb` | number | Added to the game's target, −12 … +12 dB (step 0.5 in the dialog). The graph draws the curve moved by it, the measured curve faint underneath. |
| `manual` | bool | The manual level is on (a switch). Off: `manualLufs` / `manualMix` are kept but not used. |
| `manualLufs` | number | A constant level, −40 … −6 LUFS (an orange line on the graph). The first time the switch goes on it starts at the curve's average + `offsetDb`. Default −16. |
| `manualMix` | number | 0 … 1 (0–100 % in the dialog, step 5 %): how much of the manual level is taken. Default 1. |

Target = (1 − m) · (the game's own target + `offsetDb`) + m · `manualLufs`, with m = `manualMix` while `manual` is on, else 0 (`adjustedLufs`). The game's own target is its leveling level of the moment (the preset zone's level plus the presence offset, game ADR 0029 / 0030), not the curve; the graph shows the formula on the curve as an illustration (white line = the mix, drawn when 0 < m < 1).

**Old packages:** no field = no change (offset 0, manual off). A part nobody adjusted is saved without the field (`serializeLoudnessAdjust` returns null), so its manifest stays byte-for-byte what it was.

### presets[].loudness

Since 2026-10-03 (owner: the game levels the player's instrument to **one** loudness per preset per song instead of following the curve). Number, LUFS rounded to 0.01: the integrated loudness of the instrument's own audio (`audioIds`: the stems it mutes) over all zones where the preset is active. Until 2026-10-23 it was measured on `loudnessCurveSource`, which went stale when a stem split or a deleted track moved the audio (after a split both guitar parts were measured on the Drums stem). Computed on every save (`refreshPresetLoudness`, `src/services/PresetLoudnessService.js`) by `computePresetLoudness` (`src/utils/presetLoudness.js`); existing packages: `tools/preset-loudness-refresh` (`testing/preset-tools.md`).

- **Zones:** a zone of preset P starts at each of P's timestamps and ends at the next timestamp of **any** preset that is greater, or at the end of the audio.
- **Signal:** each source rendered to mono 48 kHz (0.5 · (L + R)), summed, K-weighted (`applyKWeighting`, shared with the curve; below -400 dB it counts as 0, else the filter is 40 times slower in silence), measured as **one channel** (a 997 Hz sine of peak A reads −3.01 + 20·log10(A) LUFS).
- **Gating (BS.1770-4):** 400 ms blocks, 100 ms hop, stepped from each zone start, only blocks fully inside the zone (a zone shorter than 0.4 s adds nothing); the blocks of all the preset's zones are pooled; blocks at or below −70 LUFS dropped, then those at or below (energy mean of the rest − 10 LU); result = loudness of the mean square of the kept blocks.
- **Omitted** when the instrument has no stem (`audioIds` empty: then the curve came from audio track 0, the mix), when a source has no loaded file or fails to decode (warning in the console; the save goes on), and when no block survives (no timestamps, zones too short or silent).

### volumes

Mix envelope from `computeVolumes` in `src/utils/volumeAnalysis.js`: all audio tracks summed, RMS every **2 s**, mapped linearly **−40 dBFS → 0 … 0 dBFS → 1**, rounded to 0.001.

- Computed lazily at save time when the array is empty.
- Cleared whenever an audio track is added (`addAudio`) or removed (`EditAudio`).

> [!GOTCHA] The JSDoc of `computeVolumes` says −60 dBFS; the code constant `FLOOR_DB` is −40. Code wins.

### _beats / _beatsOriginal

`_beats`: one object per bar, `{ "data": [t0, t1, …] }`, beat times in seconds. `data[0]` is the downbeat. Produced by `ScoreDataExtractor.extractBeats` (time-signature numerator beats, evenly spaced inside the bar) from the **first** imported instrument (`initializeBeatsIfEmpty`), then moved by sync points.

`_beatsOriginal`: copy taken at import, before any sync. `clearAllSyncPoints` restores `_beats` from it.

### _multiSyncPoints

`[{ "start": seconds, "reg": null }]`. Anchors placed on the waveform (manual) or generated by CDLC import. `reg` is legacy UI state (always `null` from CDLC import; absent from manual points). The notes and beats are already moved when saved; sync points are kept only to continue editing. See `flows/sync-points.md`.

### scoreFileName

Entry name of the stored score file. Default `music.xml` when no score file is set.

## Loading (editor side)

`projectStore.applyProjectObject`:

- Reads audio as `audio{i}.ogg`, else `audio{i}.mp3` (other extensions are silently not loaded).
- Requires `notes{i}.json` for every instrument and `sheet{i}_{j}.png` for every declared sheet — a missing entry throws.
- `cover.png` is re-wrapped as `data:image/png;base64,...`.
- `lyrics.json` → `setLyrics` (normalized). Invalid JSON is logged and the lyrics are dropped; the project still loads.
- Tries `scoreFileName`, then `music.xml`.

## Validation & edge cases

> [!GOTCHA] Audio indices must stay dense. The save loop skips `_audios[i]` without a file, which leaves a gap (`audio0`, `audio2`). The game assigns audio tracks by ZIP entry order, not by the number in the name, so a gap shifts every later track. See `integration/game-contract.md`.

> [!GOTCHA] Only one score file per project. Importing another instrument from a different score file replaces `_scoreFile` (`setScoreFile`), so the archive keeps only the last one.

> [!GOTCHA] Every re-save produces new ZIP bytes. The game's song identity is the MD5 of the whole `.sngzip`, so re-saving an unchanged song still gives it a new hash in the game.

- `seconds` is a number since 2026-10-28; older packages have an integer string. Readers must accept both. The game no longer depends on it for the song end: it ends the song with its longest decoded stem (`integration/game-contract.md`).
- Unknown fields on presets are dropped on load and save (`normalizePresetList` keeps only `name`, `code`, `timestamps`, the template link `template`, `templateVersion`, `templatePedals`, `templateHash`, and a numeric `loudness`).
