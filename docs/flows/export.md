---
title: Save / Open a Project (.sngzip)
type: workflow
status: stable
code:
  - src/utils/stemEncoding.js
  - src/EditorService.js
  - src/store/project.js
  - src/utils/domHelpers.js
  - src/utils/volumeAnalysis.js
  - src/services/PresetLoudnessService.js
  - src/services/SongLengthService.js
  - src/utils/songLength.js
  - src/utils/syncPointLimits.js
  - src/utils/previewAudio.js
  - src/services/PreviewService.js
  - src/components/Modals/EditProject.vue
  - src/services/SourceFilesService.js
  - src/utils/fileNames.js
  - src/App.vue
  - tools/fix-mods-previews.mjs
  - tools/song-length-refresh/
related:
  - formats/sngzip.md
  - integration/game-contract.md
  - architecture/project-store.md
  - reference/chord-names.md
last_verified: 2026-12-20 @ 3d76227 (+ uncommitted: the fixes of the bug hunt); before: 2026-12-16 @ b8a7db6 (+ uncommitted: manifestMeta.author, Song info source files, keys / drums without loudness curve); before: 2026-12-11 @ f2d17e0 (+ uncommitted game T-418: extended range imports, settings and package checks); before: 2026-11-20 @ b29b9f3 (+ uncommitted; App.vue / import services: the CDLC and online tab importers load on demand, Full only, game ADR 0114; the save warns about notes and lyrics before 0:00 (beats there are the score's empty lead-in bars, allowed), game T-355)
---

# Save / Open a Project (.sngzip)

**When:** saving work, or producing the mod file for the game. There is no separate "export": the saved `.sngzip` is what the game loads from its `Mods/` folder.
**Prerequisites:** a project title and at least one audio track with a loaded file.

## Save

1. (Optional) Header → **Song info** (`EditProject.vue`): artist, title, album, year, credits, **Author** (who made the package; the game shows it as "Chart by …" on the song list, `manifestMeta.author`, since 2026-12-16) and **Version** (the `v…` of the file name; before 2026-12-16 nothing set it, every package was `v1`), cover (resized to a 512x512 PNG via `resizeImageToPng`: stretched, no crop, no smoothing; `COVER_SIZE` in `src/constants/project.js`), and the **preview**: pick a **Preview source** (a project audio track, "Mix of all tracks" when there are several, or "Upload MP3…"), adjust the start, **generate** a 30 s clip (`generatePreviewMp3`: 128 kbps, 48 kHz, forced 1 s fade-in and fade-out, peak −3 dB). The default source is a track named "Full song" / "Full mix", else the mix, else the first track. The mix is `mixAudioFilesToWav` (all tracks decoded and summed into a WAV, cached while the audio files stay the same). The start defaults to 1 s before the first note group whose `section` is a chorus / refrain (not pre- / post-chorus; `suggestPreviewStartSeconds` in `previewAudio.js`, shared with the the tab site import, which cuts its preview automatically), else a third into the song. Generate / Remove Preview take effect on **Save** of the dialog; Cancel drops them (before 2026-10-23 they changed the project at once, and Cancel did not undo them). **Length** is read-only: measured from the audio when the dialog opens (`refreshSongLength`); it was a free text field until 2026-10-28 (game `T-259`). To make the song shorter, cut its end with the transport's **Trim end** (`flows/trim-end.md`; it cuts the audio, so the length follows). **A4 of the recording** (when the song has parts; since 2026-11-09, game ADR 0088): the pitch of A the recording is tuned to, in Hz with decimals (e.g. 451.6 or 441; no limit beyond the game's tape range of 220–880 Hz), with its offset in cents under it. It is the song's: Save writes it to every part's `hz` (when changed, or when the parts disagree). The game asks the player at every pick of a song off 440 whether to play it as recorded or retuned to 440 Hz (like a tape). The Part dialog no longer has a per-part Hz field. **Source files** (last section, since 2026-12-16, owner: download the GP and what else the `.sngzip` holds): one row per file the song is made from, as the editor holds it, with **Download**, and **Download all (ZIP)** (stored, not compressed) when there are several (`src/services/SourceFilesService.js`): the score file (Guitar Pro / MusicXML, `score.*` in the package), every audio track with a file, the cover and the preview. Names: `Artist - Title.<ext>`, `Artist - Title - <track>.<ext>` (a repeated name gets " (2)"), `… - cover.png`, `… - preview.mp3`, from the dialog's typed artist / title; the cover and the preview are the dialog's, also when not saved yet. Audio is the file in memory: the imported one (WAV / MP3 / FLAC / Ogg) until the project is saved and opened again, then the package's `audio<n>.ogg`. Notes, sheets, lyrics and the manifest are made from these and are not offered. **Chord names** (before the preview, 2026-11-06): the counts of written and found chord names in the parts, **Find chords** and **Remove found chords** (`refreshProjectChords`, `reference/chord-names.md`); unlike the rest of the dialog they apply at once, Cancel does not undo them.
2. Header → **Save Project** (or the checklist's **Save song**) → `App.saveProject`: required checklist steps left → "Save as a draft?" naming them, without parts also "The game cannot play this song yet" (`confirmDraft`, since 2026-11-09, `flows/new-song.md`; without a title the save itself says why) → `editorService.save()` → `buildProjectZipFromStore()`:
   - validates title + audio;
   - measures the song length (`manifestMeta.seconds` = the longest audio track, `refreshSongLength` in `src/services/SongLengthService.js`: each file decoded once per session at 8 kHz, cached per File) and collects **warnings** (`songLengthWarnings` in `src/utils/songLength.js`): a track that cannot be decoded, tracks more than 1 s apart, a part with notes that start at or after the end of the audio, and (since 2026-11-20, game `T-355`) notes or lyric syllables before 0:00 (beats there are not warned about since the evening: the score's empty lead-in bars may go there), with their number ("3 notes or lyric syllables are before 0:00, where the audio starts. Drag the first sync point right to bring them back.", `itemsBeforeZero` / `beforeZeroWarnings` in `src/utils/syncPointLimits.js`; older drags of the first sync point put them there, `flows/sync-points.md` § Limits; they are saved as they are, not squeezed or moved). The save goes on; `App.saveProject` shows them in one dialog after the download ("The project was saved. Please check: …");
   - computes `volumes` if empty (`computeVolumes`, may take a few seconds on long songs);
   - computes `loudness` of every preset from the current timestamps (`refreshPresetLoudness`, `formats/sngzip.md`): each instrument's `loudnessCurveSource` stems are decoded once per session (cached per audio ids + File; a few seconds on the first save), a decode failure only logs a warning and leaves the field out;
   - a song without a preview gets one (`ensurePreview`, `src/services/PreviewService.js`, since 2026-11-09, game ADR 0084): the the tab site import's rule, 30 s from 1 s before the first chorus, else a third into the song, from the one track or the mix of all (`mixAudioFilesToWav`). It stays in the project for the next save and never fails the save;
   - writes `manifest.json`, `audio{i}.ogg` (anything but Ogg Vorbis, told by the file's content, is encoded first, `encodeStemToOgg`: a few seconds per stem on the first save, cached per source file after), score file, `notes{i}.json`, `sheet{i}_{j}.png`, `cover.png`, `preview.mp3` (layout: `formats/sngzip.md`), DEFLATE level 6 (JSZip's default is STORE: a package grew from 7.3 to 10.2 MB on open + save, `notes0.json` alone 1.35 MB, before 2026-10-23);
   - `await triggerDownload(blob, "<artist> - <title> v<version>.sngzip")`: in the app it waits until the file is written (`electron/main.cjs` `reportDownloads` → `downloadResult`, since 2026-12-20). A file that could not be written (a full disk, a folder without rights) is a failed save, a cancelled "Save as" ends without a word; before, the warnings said "The song was saved" while that window was still open. A browser does not tell: there the save ends with the click.
3. Copy the file into the game's `Mods/` folder (any subfolder; the game scans `Mods/**/*.sngzip`).

`save()` returns `{ ok, error, cancelled, warnings }`; a failure shows "The project was not saved: <reason>" (e.g. no title). Before 2026-10-23 errors were only logged and Save seemed to do nothing.

SNGZIP preserves the tuning array and note positions of 7/8-string guitars and 5/6-string basses. The optional GP5 conversion has a seven-string track limit and logs skipped tracks.

## Open

Header → **Open Project** (or drop a `.sngzip` on the intro screen) → `editorService.loadProject(file)` → `parseProjectZip` (needs `manifest.json` with `manifestMeta`) → `projectStore.clear()` → `applyProjectObject(zip)` → history reset. A failure shows "Could not open the project: <reason>" and the start screen. A missing part file (`notes{i}.json`) or sheet image is not a failure: the part opens without notes, the page is skipped (console warning; `architecture/project-store.md`).

## Maintenance tool

`tools/fix-mods-previews.mjs` batch-repairs `preview.mp3` inside every `.sngzip` directly in the game's `Mods` folder (top level only, not recursive): fade-in if missing, 1 s fade-out, peak −3 dB. Each archive is re-zipped and overwritten in place. Usage: `node tools/fix-mods-previews.mjs [ModsDir]` (default `../Mods` relative to this repo). Requires FFmpeg/FFprobe (`FFMPEG_PATH`, `FFPROBE_PATH`, defaults under `C:\Program Files (x86)\ffmpeg\bin`).

> [!GOTCHA] `fix-mods-previews.mjs` rewrites mods in place, which changes each file's MD5 = its song hash in the game. Lobby peers with the old file will see a different song.

`tools/song-length-refresh/cli.mjs` writes `manifestMeta.seconds` = the length of the audio into existing packages, the value a save now writes (game `T-259`): every `audio{i}` decoded to the end by ffmpeg, the longest one; it also prints the save's warnings. Dry run by default; `--apply` rewrites only `manifest.json` of songs off by more than `--min-change` seconds (default 0.5: the whole seconds of older saves stay), backup in the game's `Saved/ModsBackup/song-length-<date>/`, old → new song hash added to `Mods/song-hash-aliases.json`. Options and usage: `tools/song-length-refresh/README.md`. Run on the owner's `Mods/` on 2026-10-28: 11 of 26 songs changed (Don't Speak +25.3 s, Boulevard +6.4, Bandito +6.1, Teen Spirit +5.9, Creep +5.6, The Kill +5.3, Do I Wanna Know +4.7, Everlong +3.7, Mr. Brightside +3.3, Go with the Flow +1.1, Zombie −0.8), no notes after the end of any audio. The tool's ffmpeg and the editor's Web Audio decode differ by a few tens of milliseconds on Ogg stems (It's My Life: 224.514 vs 224.532 s, the last Vorbis page), so an editor save of a refreshed song changes the value again; harmless, the game takes the length from its own decode of the stems.

## Pitfalls

> [!GOTCHA] The download goes through an `<a download>` click (`triggerDownload`). In the browser it lands in the Downloads folder; there is no "save as" into the game folder.

- Saving never overwrites the opened file; bump `version` to keep file names distinct.
- A project saved with an audio track lacking its file (e.g. a load that failed) gets an index gap — see `integration/game-contract.md`.
