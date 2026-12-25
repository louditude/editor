---
title: Batch import (many files into song packages)
type: workflow
status: in-progress
code:
  - src/importers/batch/
  - src/components/Modals/BatchImport.vue
  - src/components/Modals/ImportHub.vue
  - src/components/Importers/StemSplitOptions.vue
  - src/services/GuitarSplitService.js
  - src/platform/songFolder.js
  - electron/song-folder.cjs
  - src/EditorService.js
  - importers/cdlc/
related:
  - architecture/importers.md
  - architecture/stem-engine.md
  - architecture/process-model.md
 
  - flows/export.md
  - flows/sync-points.md
last_verified: 2026-12-25 @ d41d0f6 (+ uncommitted: FeedPak Import); before: 2026-12-24 @ d41d0f6 (+ uncommitted: CON Import in batches, files known by their first letters); before: 2026-12-24 @ d41d0f6 (+ uncommitted: with stems and the importer's options); before: 2026-12-24 @ d41d0f6 (+ uncommitted: built without stems); before: 2026-12-24 @ d41d0f6 (+ uncommitted: the importer finds the downbeat, versions to listen to)
---

# Batch import (many files into song packages)

A folder or several files at once, each saved as a `.sngzip` into a folder the player chose (owner, 2026-12-24; game `T-494`). Built and tested, **not published**: it needs a new editor and a new CDLC Import. In Full the songs can be split into stems at the end, § Stems.

## For the player

1. **Ways in:** the tile **Many CDLC** in the Import window, beside **One CDLC** (owner's names, 2026-12-24; the importer's manifest gives them, an importer without a second title has one tile; CON Import: **Many CON**); several files picked with an importer's own tile; a folder or several files dropped on the start page, the Import window or the batch window. One file still goes through the ordinary import, and a dropped `.sngzip` still opens.
2. **Settings:** the songs (folder with its subfolders, or files), where to save, the stems (§ Stems), **Import badly made files too** (off), **Advanced** = the importer's own options for all songs (CDLC: cut the silence, start beat shift), the time it takes and how many songs are there already.
3. **The work:** "37 of 192", the file, what happens to it, the time left, **Stop**. The start page stays behind the window; no song opens in the editor.
4. **Songs the importer is not sure about**, at the end, one after another in the importer's own window: "3 of 12", **Continue**, **Default for all**, **Stop**.
5. **The stems**, "3 of 59", when wanted.
6. **The report:** saved, there already, the same song in another file, split into stems; then by name: worth a look (with the reason), without stems (with the reason), could not be imported, badly made files, no answer yet. **Open folder** in the desktop app.

## Decided by the owner (2026-12-24)

| Question | Answer |
|---|---|
| Order | Everything that needs nobody, then the questions, then the stems |
| Songs that need the player | At the end; versions to listen to, how many of how many, Default for all |
| Badly made files (the notes do not keep to the beats, `T-493`) | A checkbox in the settings. Off by default (agent's choice): the report names them |
| Editions | Full and Light. A browser that cannot save into a folder (Firefox, Safari) says so and names Chrome |
| Official songs | Work for now, like the custom ones; texts speak of custom DLC only |
| Stems | Also a checkbox for the guitars by part |

Announced and not objected to: a file that fails does not end the queue; a second start skips finished songs; two versions of one song are both saved, the same song in two files once; chords found from the notes stay.

## How it works

| Piece | What it does |
|---|---|
| `batchImport.js` | The queue: order, questions, Stop, times. Knows neither the window nor the project; `state` tells the window everything |
| `importedSongs.js` | The list `.louditude-imports.json` beside the songs: what came from which file |
| `buildSong.js` | A draft into the project store, the package out of it (`buildProjectZipFromStore`), the store cleared |
| `splitSong.js` | A saved song into the store, its recording into stems, the package out of it |
| `songFolder.js`, `song-folder.cjs` | The folder: the desktop app's own window and disk, or the browser's folder picker (`architecture/process-model.md`) |
| `BatchImport.vue` | The window |

- **One ahead.** An importer reads in a worker of its own, the editor builds on the page. The next file is therefore read while a song is built. The window shows only the words of the song it names.
- **Set aside = the importer opened a window.** With `batch` in its context it opens none for its options, so any window is a question. The first pass ends that run and notes the song; at the end it is run again up to its question, one ahead of the player. A waiting import holds the decoded recording (about 100 MB), so none is kept open meanwhile. This works for every importer.
- **The importer's options** come from a run of its own without a file (`architecture/importers.md` § Many files). Its window is drawn among the settings, without its button: Start presses it.
- **Default for all** presses the window's main button, now and in every window that follows. An importer's window therefore has to open with a usable choice. One without it ends as "no answer yet".
- **Answers first, saving after:** the drafts wait until the last answer, a few MB each.
- **Stop:** the song being built is finished. While the player is asked, what they answered is still saved.
- **The same song:** SHA-256 over the score, artist, title, bar times and parts. PC and Mac packs of one song give the same.
- **Finished before:** the same file name, size and song number in the list, and the song's file still in the folder. A deleted song comes back.
- **Names:** as Save names them; taken → "Name (2).sngzip", like the game. Nothing is ever overwritten.
- **An importer that hangs** is stopped after 5 minutes and the song counts as failed. A folder that cannot be written to ends the batch at once.

What an importer adds to take part is in `architecture/importers.md` § Many files.

> [!GOTCHA] The batch puts one song after another into the only project store. `App.vue` keeps the workspace away while it runs (`batchRunning`), and leaving the editor asks first.

> [!GOTCHA] Chrome's folder picker refuses folders under `AppData` and `Program Files`, so Light cannot save straight into the game's `Mods`. The report tells the player to drop the songs on the game's window.

> [!GOTCHA] Nothing on the way may wait for an idle page. `canvas.toBlob` does: in a minimised window every notation page took up to a second (`architecture/sheet-render.md`).

## Measured (2026-12-24, i7-14700KF, the built editor)

- **60 real files** (45 custom, 15 official, 327 MB): 7 min 16 s with other work on the computer, about 7 s a song, two answers included. 59 saved (523 MB), 1 badly made file named, all packages whole. So roughly 25 minutes for the owner's custom songs and 2.5 hours for all 1,204 files.
- **Memory:** 0.4 to 2.2 GB while a recording is decoded, back to about 0.5 GB after it, no growth from the first to the last song.
- **Single and batch import give the same package,** byte for byte except the save time (2 songs); 11 archives give the same draft in `tests/importer-cdlc.js`.
- **Minimised:** about 1.7 times as long. The desktop app lifts the page's own throttling (8 % faster); the rest is Windows.

Three things were too slow and are fixed for single imports too: the bars were fitted through the store's proxies (`plainTimes` in `SongDraftImportService.js`), `canvas.toBlob`, and packs that carry the whole song as their preview were encoded in full (Rebel Yell: 298 s of sound, a 4.7 MB preview). A preview over 60 s is now replaced by the editor's own clip.

## Stems

Full only; in Light the two boxes explain that, as everywhere.

- **Settings:** the boxes of a single import (`StemSplitOptions.vue`), on by default as there: split into stems, the guitars by part, and folded away the stems to leave out, which count for all songs. Then one quality for the whole queue: **Best quality** or **Fast**. The engine that is not installed yet says its size; Start downloads it first, while the player is still there.
- **After the questions,** one song after another. A song is opened **from its saved file**, split and written back under its name, so what the player changed in it meanwhile stays. A song with more than one audio track is left as it is.
- **Songs imported earlier without stems** get them with a later start: the list beside the songs notes which have theirs (`stems: true`). The settings say how many.
- **Time:** the first song is probed once (`architecture/stem-engine.md`): it shows whether the best model runs here, and a first estimate. From then on the measured mean counts, and it is kept for the next batch's settings (`louditude-editor.batch-speed`). Before the first batch nobody knows the time, and the window says so.
- **Nobody answers the questions for 10 minutes:** the stems are made first, and the questions wait after them, so a night is not lost (agent's choice). Any click or key in the window counts as an answer to "is somebody there".
- **A split that fails** leaves the song with its full mix; the report names it. After three failures in a row the stage ends: that is the computer, not the song. A song file held open by another program (the game) is named too; a full disk ends the batch.
- **Saving** is not left to the page: it writes one Ogg track after another and needed 88 s for a 4:29 song with eight tracks, longer than the split. The engine's ffmpeg writes them all at once (`stems:encode`; the page does it when that fails). With the loudness filter fixed for silence (`formats/sngzip.md`; every save gains) it is 28 s, most of it decoding, and the window stays alive. Checked: no shift between the two, the same length and level, the same manifest.
- **Stop** ends the split at once, the song keeps its full mix, and the next start goes on there.

| Computer | Best quality, one 3:08 song | Fast | 100 songs, best quality (calculated) |
|---|---|---|---|
| RTX 3060 Ti | ~25 s + ~6 s load and MP3 | ~8 s | ~50 min |
| MacBook Pro M1 Pro | 5.5 min | 39 s | ~9 h |
| MacBook Pro 2019 (Radeon) | 5.4 min | 37 s | ~9 h |
| i7-14700KF, CPU only | 8–10 min | ~1 min | 13–17 h |

On top: the guitar split (9 s on the RTX 3060 Ti, 14 s on that CPU, for a 3:43 song) and 18 to 28 s for opening and saving the song. Measured so far only with another program on the same RTX 3060 Ti (73 % of it): 4 min 13 s a song for two songs of 4:30, everything included. Packages with stems have 18 to 53 MB, so 100 songs take 2 to 5 GB.

> [!NOTE] Files are picked out of the folder by their ending, or by their first letters when the import has `startsWith`: then every file with another ending is opened for 16 bytes, 32 at a time (`src/importers/fileMatch.js`).

## Known limits

- One song after another; the editor cannot be used meanwhile.
- CDLC Import, CON Import (`flows/import-con.md` § Many files) and FeedPak Import (`flows/import-feedpak.md`) take part; the ABC example has no batch mode.
- Two importers for one kind of file: the first by name is taken.
- **Rights:** a batch makes converting a whole library easy, which draws more attention than single imports. A signed CDLC Import refuses the game's own archives by name (game ADR 0114).

## Verify

- `node --import ./tests/alias-register.mjs tests/batch-import.js`: the queue with stand-ins (questions, defaults, Stop in every phase, second start, several songs in a file, the same song twice, names, a full disk, the stems: once per song, a second start, failures, nobody there).
- `tests/importer-cdlc.js`: every archive also in batch mode, compared with the single import.
- By hand: Many CDLC → a folder with subfolders; a song it asks about (Don't Let Me Be Misunderstood); "2013" with the checkbox off and on; Stop and a second start; the window minimised.
