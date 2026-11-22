---
title: Project Store
type: system
status: stable
code:
  - src/store/project.js
  - src/types/project.d.ts
  - src/constants/project.js
  - src/constants/songPitch.js
  - src/EditorService.js
related:
  - formats/sngzip.md
  - flows/sync-points.md
  - flows/export.md
last_verified: 2026-11-23 @ e57a38d (+ uncommitted: score file per part, game T-363)
---

# Project Store & History

`projectStore` (`src/store/project.js`) is a single module-level `reactive()` object holding the one open project. Every component and service imports it directly; there is no Vuex/Pinia and no per-component copy. Its shape mirrors the `.sngzip` archive (see `formats/sngzip.md`), plus UI handles (waveform, regions) and history state.

## Responsibilities

- Hold project data: meta + lights, audio tracks, instruments (notes, sheets, presets, loudness curve), beat grid, sync points, cover, preview, score files (one per source, game `T-363`), volume envelope.
- Normalize on every write: presets (`normalizePresetList`: `name`, `code`, `timestamps`, the template link of Songsterr template presets, `templateLink`, and a numeric `loudness`, `presetLoudnessField`), lights (`normalizeLights`, `src/utils/lights.js`), audio links (`normalizeInstrumentAudioIds`).
- Serialize (`getSaveObject`) and deserialize (`applyProjectObject`) the manifest.
- Reset everything (`clear`).

**Not responsible for:** ZIP I/O and file dialogs (→ `src/EditorService.js`), score parsing (→ `flows/import-notation.md`), time scaling (→ `src/utils/timeScaling.js`).

## State

| Key | Type | Notes |
|---|---|---|
| `_manifestMeta` | `ProjectMeta` | `artist, title, album, year, seconds, credits, version, lights`. `seconds` is only written by `setDuration` from `refreshSongLength` (`src/services/SongLengthService.js`): the measured length of the audio, game `T-259` |
| `_audios` | `{ file: File\|null, description }[]` | Index = `audioN` in the archive |
| `_instruments` | object[] | `name, type, notes, notesOriginal, sheets[{image,width,height}], tuning, hz, capo, difficulty, audioIds, loudnessCurve, loudnessCurveSource, loudnessAdjust, presets, measures, sheetLayout, scoreTracks, scoreFile` (`architecture/sheet-render.md`: `sheetLayout` is `sheet{i}.json`, `scoreTracks` and `scoreFile` manifest fields, `scoreFile` = the name of the part's entry in `_scoreFiles`, null = the first; loaded by `applyProjectObject`, saved by `buildProjectZipFromStore` / `getSaveObject`) |
| `_beats` / `_beatsOriginal` | `{ data: number[] }[]` | Bar grid (synced / as imported) |
| `_multiSyncPoints` | `{ start, reg? }[]` | Sync anchors |
| `_lyrics` | `{ tracks: LyricsTrack[] }` | `lyrics.json` model, always normalized (`formats/lyrics.md`) |
| `_volumes` | `{ time, volume }[]` | Mix envelope; cleared by `addAudio` |
| `_cover` | data-URL string \| null | |
| `_previewAudio` | `File` \| null | Always wrapped as `preview.mp3` |
| `_scoreFiles` | `{ name, file }[]` | Every score file of the song (GP, GP3/4/5, GPX, MusicXML), in the order they came; the first is the manifest's `scoreFileName`, a part's `scoreFile` names its own (since 2026-11-23, game `T-363`; names and rules: `formats/sngzip.md` § Score files). Replaced `_scoreFile` / `_scoreFileName` (one file) and the `_musicXml` mirror |
| `_songKind` | `"stems"\|"split"\|"single"\|null` | What audio the song was made from (`flows/new-song.md`); manifest `editor.kind` |
| `_splitSource` | `{ file, songKey, beatsKey, splitGuitars, stemMoves }` \| null | The mix a stem split replaced, kept until the song is closed for "Split again"; never saved |
| `activeAudioID`, `activeInstrumentID` | int \| null | UI selection. `applyProjectObject` sets `-1` when it starts; a track or part picked while the files are still loading is kept and reloaded at the end (`audioRevision`). Until 2026-10-23 loading reset the pick when it ended, leaving the main area empty and a failed waveform |
| `audioRevision` | int | Bumped when audio files are replaced in place (`applyStemsToProject`), when the active track is deleted (`EditAudio.deleteAudio`: its index may now hold another file) and after a load with a track picked; `AppContent` reloads the waveform on change |
| `waveformComponent`, `regionsComponent`, `watchLoopComponent` | handles | Destroyed/cleared by `clear()` |
| `allGuitarTunings`, `allBassTunings` | maps | Named tunings, thin → thick MIDI |

## Public API (most used)

| Method | Effect |
|---|---|
| `addAudio(file, description)` | Append track; clears `_volumes` |
| `addInstrument(type, notes, sheets, tuning, measures, hz, capo, name, presets, audioIds, sheetInfo)` | Append; deep-copies `notes` into `notes` and `notesOriginal`; `sheetInfo` = `{ sheetLayout, scoreTracks }` from `ScoreService` plus `scoreFile` (the score file's name, null = the first); **resets sync points** |
| `updateInstrument(index, name, difficulty, audioIds, tuning, hz, capo, presets, loudnessCurve?, loudnessCurveSource?, loudnessAdjust?)` | Edit dialog save (`hz` passes through unchanged: the part dialog no longer edits it). `loudnessAdjust` is kept as `serializeLoudnessAdjust` gives it: null when it changes nothing, and then not written (`formats/sngzip.md` § loudnessAdjust) |
| `getSongA4()` / `setSongA4(hz)` | The song's A4 (game ADR 0088): the first guitar / bass part off 440, else any part off 440, else 440; `setSongA4` writes `clampSongA4(hz)` (`src/constants/songPitch.js`: two decimals, kept in 220–880 Hz, the game's tape range, no other limit) to every part. Song info (`EditProject.vue`) reads and writes it. `addInstrument` gives a part that comes at 440 the song's A4 |
| `setPresetLoudness(index, values)` | Sets each preset's `loudness` (finite number) or removes it; called at save by `refreshPresetLoudness` (`formats/sngzip.md`) |
| `remapAudioIds(map, changed)` | Audio tracks merged or split (`src/services/AudioTrackEditService.js`, 2026-11-12): moves every index reference with `map(old) → new indices` (`[]` = gone): parts' `audioIds` (deduplicated) and loudness curve sources, lyrics `audioIds`, light blocks that follow a track (`remapLightAudioIds`: the first new index, else `"0"`), the active track. A part over a `changed` track loses its curve source, so `refreshLinkedLoudnessCurves()` measures it again (the index alone may stay while the sound behind it changed) |
| `remapInstrumentAudioIdsAfterAudioDeleted(i)` | Drop/shift instrument `audioIds` and `loudnessCurveSource`, and light blocks that follow a track (`source: "audio_channel"`, `remapLightAudioIds`: the deleted track → `"0"`, later ones − 1), after a track delete |
| `initializeBeatsIfEmpty(beats)` | Sets `_beats` + `_beatsOriginal` only if `_beats` is empty (first import wins) |
| `clearAllSyncPoints()` | `notes ← notesOriginal`, `_beats ← _beatsOriginal`, score-timed lyrics ← `originalTime`, the light blocks and preset switches back through the notes (`unsyncMap`, `flows/sync-points.md`, since 2026-11-14), sync points `[]` (measures are **not** restored) |
| `setInstrumentPresets(index, presets)` | A part's presets with new switch times (the Presets lane, a sync-point move), through `normalizePresetList` (`flows/preset-lanes.md`) |
| `getLyrics()`, `getLyricsTracks()`, `setLyrics(obj)`, `addLyricsTrack(track)`, `deleteLyricsTrack(i)` | Lyrics model; `setLyrics` normalizes. `remapInstrumentAudioIdsAfterAudioDeleted` also remaps lyrics `audioIds` |
| `updateMeta(patch)` | Copies known fields; `lights` normalized |
| `getScoreFiles()`, `hasScoreFile()`, `getScoreFile(name?)`, `getScoreFileName()` | The score files; a file by name, without a name the first; the first one's name (null without a score) |
| `getPartScore(instrument)` | `{ name, file }` of the part's score file: its `scoreFile`, else the first; null without a score |
| `addScoreFile(file, name?)` (async) | Adds a score file, returns its name: the existing one for the same bytes (`findScoreFile`), the given name for the first file, else `score{N}.<ext>`. The first file added to a song that has parts clears their `scoreTracks` (they have no source) |
| `replaceScoreFile(name, file)` | New bytes for a file (a Guitar Pro 7 export); another format renames it (`score.gp5` → `score.gp`, else `score{N}.gp`) and its parts follow. Returns the name |
| `removeScoreFile(name)` | Drops a file no part uses (Import parts made no part from a new file) |
| `setScoreFile(file, name)` | The song's only score file (PSARC / Songsterr imports, which start the song over; parts' `scoreFile` reset); `null` clears all (the last part deleted with its score) |
| `getSavedScoreFiles()` | The files a save writes: those a part uses, in order; with none used, the first. `getSaveObject` takes `scoreFileName` from it, `buildProjectZipFromStore` the entries |
| `getSaveObject()` | Manifest object (see `formats/sngzip.md`), with `updatedAt` = now on every call; every part with a score gets `scoreFile` |
| `applyProjectObject(jszip)` | Loads a parsed archive (called by `editorService.loadProject`, which returns `{ ok, error }` like `save()`; `App.vue` shows the error). Missing `notes{i}.json` → the part opens without notes, a missing `sheet{i}_{n}.png` → that page is skipped, both with a console warning (a package that saved fine could not be reopened before 2026-10-23). Score files: `scoreFileName` first, then each part's `scoreFile` (absent = the first; one the archive lacks clears the part's `scoreTracks`) |
| `clear()` | Resets meta, tracks, instruments, beats, sync points, volumes, cover, preview, score files; destroys the waveform |

## No undo

The editor has no undo / redo (owner, 2026-10-29: removed). `HistoryService` snapshotted notes, measures and sync points but was never switched on (`historyActive` stayed `false`), so the transport's Undo / Redo did nothing; it was deleted with the store's `historyStates`, `currentHistoryRecord`, `clearHistory()` and `applyInstrumentSnapshot()`. The one destructive sync action, Clear sync, asks first (`flows/sync-points.md`). Since 2026-11-20 (game `T-355`) a sync point drop can no longer put everything between two points on one time: points stay 50 ms apart, and the first point dragged left stops where the earliest note, beat or score lyric reaches 0:00 (`src/utils/syncPointLimits.js`, `flows/sync-points.md` § Limits).

## Gotchas

> [!GOTCHA] `addInstrument` clears `_multiSyncPoints` but does not rescale anything. `App.openImportInstrument` therefore asks the user first and calls `clearAllSyncPoints()` so the old notes return to their original times before a new instrument is added.

> [!GOTCHA] `applyProjectObject` calls `console.log(this)` — the whole store is dumped to the console on every load.

- `tests/project-store-clear.js` guards that `clear()` empties beats, sync points and instruments (a second import in one session used to reuse the previous song's `_beats`).
