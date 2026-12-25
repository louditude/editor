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
last_verified: 2026-12-24 @ d41d0f6 (+ uncommitted: sync points by the line, removed one by one, undone); before: 2026-12-20 @ 3d76227 (+ uncommitted: the fixes of the bug hunt); before: 2026-12-16 @ b8a7db6 (+ uncommitted: manifestMeta.author, Song info source files, keys / drums without loudness curve); before: 2026-12-11 @ f2d17e0 (+ uncommitted game T-418: extended range imports, settings and package checks); before: 2026-12-08 @ f2d17e0 (+ uncommitted: Split on any track, Merge into, Move a fragment; part note speed)
---

# Project Store & History

`projectStore` (`src/store/project.js`) is a single module-level `reactive()` object holding the one open project. Every component and service imports it directly; there is no Vuex/Pinia and no per-component copy. Its shape mirrors the `.sngzip` archive (see `formats/sngzip.md`), plus UI handles (waveform, regions) and history state.

## Responsibilities

- Hold project data: meta + lights, audio tracks, instruments (notes, sheets, presets, loudness curve), beat grid, sync points, cover, preview, score file, volume envelope.
- Normalize on every write: presets (`normalizePresetList`: `name`, `code`, `timestamps`, the template link of the tab site template presets, `templateLink`, and a numeric `loudness`, `presetLoudnessField`), lights (`normalizeLights`, `src/utils/lights.js`), audio links (`normalizeInstrumentAudioIds`).
- Serialize (`getSaveObject`) and deserialize (`applyProjectObject`) the manifest.
- Reset everything (`clear`).

**Not responsible for:** ZIP I/O and file dialogs (→ `src/EditorService.js`), score parsing (→ `flows/import-notation.md`), time scaling (→ `src/utils/timeScaling.js`).

## State

| Key | Type | Notes |
|---|---|---|
| `_manifestMeta` | `ProjectMeta` | `artist, title, album, year, seconds, credits, author, version, lights` (`author`: who made the package, since 2026-12-16). `seconds` is only written by `setDuration` from `refreshSongLength` (`src/services/SongLengthService.js`): the measured length of the audio, game `T-259` |
| `_audios` | `{ file: File\|null, description }[]` | Index = `audioN` in the archive |
| `_instruments` | object[] | `name, type, notes, notesOriginal, sheets[{image,width,height}], tuning, hz, capo, difficulty, audioIds, loudnessCurve, loudnessCurveSource, loudnessAdjust, presets, measures, sheetLayout, scoreTracks` (`architecture/sheet-render.md`: `sheetLayout` is `sheet{i}.json`, `scoreTracks` a manifest field; loaded by `applyProjectObject`, saved by `buildProjectZipFromStore` / `getSaveObject`) |
| `_beats` / `_beatsOriginal` | `{ data: number[] }[]` | Bar grid (synced / as imported) |
| `_multiSyncPoints` | `{ start, reg? }[]` | Sync anchors |
| `_lyrics` | `{ tracks: LyricsTrack[] }` | `lyrics.json` model, always normalized (`formats/lyrics.md`) |
| `_volumes` | `{ time, volume }[]` | Mix envelope; cleared by `addAudio` |
| `_cover` | data-URL string \| null | |
| `_previewAudio` | `File` \| null | Always wrapped as `preview.mp3` |
| `_scoreFile`, `_scoreFileName` | `File`, string | Last imported score (GP3/4/5, GPX, MusicXML) |
| `_musicXml` | `File` | Deprecated mirror of `_scoreFile` for `.xml`/`.musicxml`, `null` for any other score and when it is removed (before 2026-12-20 a removed or replaced MusicXML score came back from here) |
| `_songKind` | `"stems"\|"split"\|"single"\|null` | What audio the song was made from (`flows/new-song.md`); manifest `editor.kind` |
| `_splitSource` | `{ file, songKey, beatsKey, splitGuitars, stemMoves }` \| null | The mix a stem split replaced, kept until the song is closed for "Split again"; never saved |
| `_audioUndo` | `[{ changes: [{ before: File, after: File }] }]` | Ctrl+Z of the fragment moves (`pushAudioUndo`, `popAudioUndo`, `canUndoAudio`; 20 deep, newest last), cleared by `clear()`; never saved (`architecture/stem-engine.md` § Move a fragment) |
| `activeAudioID`, `activeInstrumentID` | int \| null | UI selection. `applyProjectObject` sets `-1` when it starts; a track or part picked while the files are still loading is kept and reloaded at the end (`audioRevision`). Until 2026-10-23 loading reset the pick when it ended, leaving the main area empty and a failed waveform |
| `audioRevision` | int | Bumped when audio files are replaced in place (`applyStemsToProject`), when the active track is deleted (`EditAudio.deleteAudio`: its index may now hold another file) and after a load with a track picked; `AppContent` reloads the waveform on change |
| `waveformComponent`, `regionsComponent`, `watchLoopComponent` | handles | Destroyed/cleared by `clear()` |
| `allGuitarTunings`, `allBassTunings` | maps | Named tunings, thin → thick MIDI |

## Public API (most used)

| Method | Effect |
|---|---|
| `addAudio(file, description)` | Append track; clears `_volumes` |
| `addInstrument(type, notes, sheets, tuning, measures, hz, capo, name, presets, audioIds, sheetInfo)` | Append; deep-copies `notes` into `notes` and `notesOriginal`; `sheetInfo` = `{ sheetLayout, scoreTracks }` from `ScoreService`; **resets sync points** and their undo steps |
| `updateInstrument(index, name, difficulty, audioIds, tuning, hz, capo, presets, loudnessCurve?, loudnessCurveSource?, loudnessAdjust?, noteSpeed?)` | Edit dialog save (a Piano or Drums part passes `null` / `[]` / `null` for the three loudness fields, and `getSaveObject` / `applyProjectObject` leave them out of such parts whatever they hold: `isLeveledInstrumentType`, since 2026-12-16) (`hz` passes through unchanged: the part dialog no longer edits it). `loudnessAdjust` is kept as `serializeLoudnessAdjust` gives it: null when it changes nothing, and then not written (`formats/sngzip.md` § loudnessAdjust). `noteSpeed` is kept as `normalizeNoteSpeed` gives it (1 when missing, also on load) and written only when not 1 (`serializeNoteSpeed`, `formats/sngzip.md` § instruments) |
| `getSongA4()` / `setSongA4(hz)` | The song's A4 (game ADR 0088): the first guitar / bass part off 440, else any part off 440, else 440; `setSongA4` writes `clampSongA4(hz)` (`src/constants/songPitch.js`: two decimals, kept in 220–880 Hz, the game's tape range, no other limit) to every part. Song info (`EditProject.vue`) reads and writes it. `addInstrument` gives a part that comes at 440 the song's A4 |
| `setPresetLoudness(index, values)` | Sets each preset's `loudness` (finite number) or removes it; called at save by `refreshPresetLoudness` (`formats/sngzip.md`) |
| `remapAudioIds(map, changed)` | Audio tracks merged or split (`src/services/AudioTrackEditService.js`, 2026-11-12): moves every index reference with `map(old) → new indices` (`[]` = gone): parts' `audioIds` (deduplicated) and loudness curve sources, lyrics `audioIds`, light blocks that follow a track (`remapLightAudioIds`: the first new index, else `"0"`), the active track. A part over a `changed` track loses its curve source, so `refreshLinkedLoudnessCurves()` measures it again (the index alone may stay while the sound behind it changed) |
| `remapInstrumentAudioIdsAfterAudioDeleted(i)` | Drop/shift instrument `audioIds` and `loudnessCurveSource`, and light blocks that follow a track (`source: "audio_channel"`, `remapLightAudioIds`: the deleted track → `"0"`, later ones − 1), after a track delete |
| `initializeBeatsIfEmpty(beats)` | Sets `_beats` + `_beatsOriginal` only if `_beats` is empty (first import wins); the import of a song's first part empties it before (`flows/import-notation.md`) |
| `clearAllSyncPoints()` | `notes ← notesOriginal`, `_beats ← _beatsOriginal`, score-timed lyrics ← `originalTime`, the light blocks and preset switches back through the notes (`unsyncMap`, `flows/sync-points.md`, since 2026-11-14), sync points `[]`; `measures` go back through the beats (`scoreTimePairs`, since 2026-12-24) |
| `pushSyncUndo` / `popSyncUndo` / `clearSyncUndo`, `newestUndo()` | The steps of the sync points for Ctrl+Z (`SyncPointService`); which list has the newest step, `"audio"`, `"sync"` or null |
| `setInstrumentPresets(index, presets)` | A part's presets with new switch times (the Presets lane, a sync-point move), through `normalizePresetList` (`flows/preset-lanes.md`) |
| `getLyrics()`, `getLyricsTracks()`, `setLyrics(obj)`, `addLyricsTrack(track)`, `deleteLyricsTrack(i)` | Lyrics model; `setLyrics` normalizes. `remapInstrumentAudioIdsAfterAudioDeleted` also remaps lyrics `audioIds` |
| `updateMeta(patch)` | Copies known fields; `lights` normalized |
| `setScoreFile(file, name)` | Replaces the single score file; `null` removes it |
| `getSaveObject()` | Manifest object (see `formats/sngzip.md`), with `updatedAt` = now on every call |
| `applyProjectObject(jszip)` | Loads a parsed archive (called by `editorService.loadProject`, which returns `{ ok, error }` like `save()`; `App.vue` shows the error). Missing `notes{i}.json` → the part opens without notes, a missing `sheet{i}_{n}.png` → that page is skipped, both with a console warning (a package that saved fine could not be reopened before 2026-10-23) |
| `clear()` | Resets meta, tracks, instruments, beats, sync points, volumes, cover, preview, score; destroys the waveform |

Guitar and bass preset lists include the extended standards and drop tunings from the game. The save object and project load keep the manifest tuning array and both sets of note groups at their stored counts. The owner confirmed that Strings is read-only in part settings (game T-418).

## Undo

There is no undo of everything and no redo. Ctrl+Z takes back, newest first: moves of a sound fragment (`_audioUndo`, `architecture/stem-engine.md`) and changes of the sync points (`_syncUndo`, since 2026-12-24, `flows/sync-points.md` § Undo). The lyrics panel has steps of its own (`formats/lyrics.md`).

The old undo / redo was removed (owner, 2026-10-29). `HistoryService` snapshotted notes, measures and sync points but was never switched on (`historyActive` stayed `false`), so the transport's Undo / Redo did nothing; it was deleted with the store's `historyStates`, `currentHistoryRecord`, `clearHistory()` and `applyInstrumentSnapshot()`. Clear sync still asks first. Since 2026-11-20 (game `T-355`) a sync point drop can no longer put everything between two points on one time: points stay 50 ms apart, and the first point dragged left stops where the earliest note, beat or score lyric reaches 0:00 (`src/utils/syncPointLimits.js`, `flows/sync-points.md` § Limits).

## Gotchas

> [!GOTCHA] `addInstrument` clears `_multiSyncPoints` but does not rescale anything. `App.openImportInstrument` therefore asks the user first and calls `clearAllSyncPoints()` so the old notes return to their original times before a new instrument is added.

> [!GOTCHA] `applyProjectObject` calls `console.log(this)` — the whole store is dumped to the console on every load.

- `tests/project-store-clear.js` guards that `clear()` empties beats, sync points and instruments (a second import in one session used to reuse the previous song's `_beats`).
