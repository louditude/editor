---
title: New Song (from your own audio)
type: workflow
status: stable
code:
  - src/components/Modals/NewSong.vue
  - src/components/AudioFileList.vue
  - src/utils/audioFileRows.js
  - tests/audio-file-rows.js
  - src/components/Modals/IntroModal.vue
  - src/components/SongChecklist.vue
  - src/components/Modals/PartTracks.vue
  - src/App.vue
  - src/services/songChecklist.js
  - src/services/PreviewService.js
  - src/utils/newSongNames.js
  - src/utils/partTracks.js
  - src/utils/domHelpers.js
  - src/services/AlbumLookupService.js
  - src/songsterr/album-lookup.js
  - src/components/Modals/EditProject.vue
  - src/locales/en/newSong.json
  - src/locales/en/checklist.json
  - src/locales/en/partTracks.json
  - tests/new-song-names.js
  - tests/song-checklist.js
related:
  - architecture/ui-theme.md
  - architecture/stem-engine.md
  - flows/import-notation.md
  - flows/sync-points.md
  - flows/import-songsterr.md
  - flows/export.md
last_verified: 2026-12-11 @ 16f0e8f (+ uncommitted game T-418: extended range imports, settings and package checks); before: 2026-11-20 @ 9147859 (+ uncommitted AudioFileList; App.vue / import services: the PSARC, SNG and Songsterr importers load on demand, Full only, game ADR 0114)
---

# New Song (from your own audio)

**When:** a song made from the user's own recording, not from a PSARC or Songsterr. Written for absolute beginners (owner, 2026-11-09, game `T-310`, game ADR 0084): a few dialogs ask only what has to be chosen, then the editor with the song checklist leads through the rest in the order the work depends on.
**Status:** built (2026-11-09): the dialogs and Find cover, then the checklist in dependency order and the steps it needs.

## Entry

- Start page → **New song** opens `NewSong.vue` over the start page; Cancel leaves the start page.
- The header's **New** (asks first while a song is open, then clears it) shows the start page only, as at launch: New song / PSARC / Songsterr / Open are picked there. Until 2026-11-09 it also opened `NewSong.vue`, which stayed hidden behind the start page and showed after a PSARC or Songsterr import.
- Before 2026-11-09 New song opened the bare "Add audio track" dialog, then Song info.

## Steps (`NewSong.vue`)

1. **What audio do you have?** Three choices, each with a line that says what it means:

   | Choice (`kind`) | Line under it |
   |---|---|
   | Separate tracks for each instrument (`stems`) | Drums, bass, guitars and vocals in separate files, up to 8 tracks |
   | One file: split it into instruments (`split`) | The editor separates them; a few minutes; the game can then mute the part you play |
   | One file: keep it as it is (`single`) | The simplest; in the game the original part sounds together with yours |

   In Light, `split` opens "Full version only" (`requireFullVersion(FULL_FEATURES.stemSplit)`) and the choice stays open.
2. **The files.** A drop area plus Choose files (`openFilesDialog`, several files) or Choose a file (one; a second pick replaces it). MP3, WAV, OGG, FLAC, M4A. Each file is decoded once for its length (`audioFileSeconds`).
   - `stems`: one row per file with an editable track name (the game shows it), the file name and its length, a remove cross, "n of 8 tracks". Names come from the file names without what all of them share (`trackNamesFromFiles`: "Radiohead - Creep - Drums.wav" → "Drums"); a name typed by the user is kept when files are added or removed. The handle at the left of a row drags it up or down (from 2 rows; pointer events with capture, so a row on the move is not a file to the drop area); the list's order is the order of the audio tracks in the song. Next needs 2–8 readable files, each with a name. One file only: "Add the other tracks too…" (the one-file choices are for that). Lengths more than 2 s apart: a warning only ("check that they come from the same mix").
   - `split` / `single`: one file; the track is named **Full song**, like the imports' mix.
   - Files that are not audio are skipped and listed; an unreadable file blocks Next until removed.
   - The drop area and the rows are `AudioFileList.vue` (`v-model:rows`; rules in `src/utils/audioFileRows.js`, `tests/audio-file-rows.js`), shared with the Songsterr import's **Use my audio files** since 2026-11-15 (`flows/import-songsterr.md`); its texts stay under `newSong.files.*`.
3. **Song title and artist.** Prefilled from the file names (`songFromFileNames`: "Artist - Title", "03 - Artist - Title"; with several files, what their names share), unless the user typed over them. As soon as both are set the album, year and cover are looked up (700 ms after the typing stops): `findAlbumAndCover` (`AlbumLookupService.js`) runs the Songsterr import's decision (`album-lookup.js`: iTunes + MusicBrainz / Cover Art Archive, Deezer only outside a page) with a 20 s limit and makes the cover a 512 px PNG. Found: the cover, "Album (year)", "Not this one" drops it. Not found: the cover can be added later in Song info.
4. **Create song** adds the tracks in their order, sets title, artist, album, year and cover, gives the stage lights the cover's colours (`applyCoverColorsToLights`, as the imports do) and measures the song length. `App.newSongCreated` then hides the start page and picks the first track once the lanes exist (the lanes draw a waveform only when the active track changes after they mount).

`create` also stores the chosen `kind` (`projectStore.setSongKind`, saved as manifest `editor.kind`, `formats/sngzip.md`); the checklist's steps follow it. A song that was folded away gets its checklist opened.

## Song info → Find cover

`EditProject.vue`: **Find cover** under the cover field (needs artist and title) runs the same lookup. A found cover replaces the dialog's cover, an empty album / year is filled; nothing is written until Save, like the other fields. Status line: the album found, found without a cover, or nothing found. Lights are not touched (a cover picked by hand does not change them either).

## Album lookup in a page

`album-lookup.js` was Node-only (Electron main, the CLI). Measured 2026-11-09: iTunes Search, Apple's artwork host, MusicBrainz and Cover Art Archive answer with `Access-Control-Allow-Origin: *`, Deezer does not. In a page (`IN_PAGE`) the module skips Deezer and sends no User-Agent header (a page cannot set it; it would only make a preflight). The Songsterr import still asks all three from the main process.

## The checklist

`SongChecklist.vue` shows the steps of `songChecklistSteps` (`src/services/songChecklist.js`, pure, `tests/song-checklist.js`) in the order the work depends on. The next required step left is open until the user picks another (a split to redo comes first).

| Step | Only for | Done when | Button |
|---|---|---|---|
| Title and artist | | both set | Edit song info |
| Audio | | a track | Add audio track (`stems` only: a second track would undo "one file") |
| Notes file | | a part | Import notes (`flows/import-notation.md`: several score tracks at once) |
| Check the parts (optional) | | every part's window was opened (`instruments[].reviewed`) | one button per part |
| Parts and their tracks | `stems` | every part has tracks or went through the dialog (`audioLinked`) | Pick the tracks |
| Notes on the beat | | the first sync point | none (the hint names Add sync) |
| Split into instruments | `split` | more than one audio track | Split / Split again |
| Cover and preview (optional) | | both set | Add cover and preview |
| Lyrics, Stage lights (optional) | | as before | Edit |

Kind: `split` / `single` / `stems` from New song; the PSARC and Songsterr imports say `split` when "Split mix into stems" was on, else `single`; an older package without one counts as `stems` with several tracks, `single` with one (`effectiveSongKind`). So opened and imported songs show the same list, already filled. A split from the lane makes the song `split`.

**Parts and their tracks** (`PartTracks.vue`): one row per part with its tracks (`audioIds`: the game turns them down while the part is played). A part without tracks starts from a guess by the names (`guessPartTracks`, `src/utils/partTracks.js`: the role of the track's name against the part's type; guitars by the most words in common, else one each in order, else all guitar tracks). Save marks every part `audioLinked`, also one left without a track on purpose, and refreshes the loudness curves.

**Split.** `Split` opens the lane's split dialog. Its Start, with "Split guitars by part" on and 0–1 sync points, asks "Do the notes match the recording?" first (`App.confirmSplitSync`; "Sync first" starts nothing). Six stems alone do not read the notes, so no question. After a split the mix stays in memory until the song is closed (`projectStore.getSplitSource()`, never saved); when a guitar split's bars have moved since (`beatsKey`), the step shows a refresh mark and **Split again** (`stem-engine.md`).

**Save** (`App.confirmDraft`): required steps left → "Save as a draft?" listing them, and without parts "The game cannot play this song yet". A song without a preview gets one at save (`ensurePreview`, `flows/export.md`).

The checklist handles extended guitar and bass parts through the same review and audio linking steps as the standard counts.

## Verify

`node tests/new-song-names.js` (name guessing). Checked 2026-11-09 in the Light build in headless Chrome (CDP scratch script, three sine "stems" named `Radiohead - Creep - *.wav`): names Bass / Drums / Vocals, the length warning (0:07 to 0:12), Radiohead / Creep prefilled, Pablo Honey (1993) with its Cover Art Archive cover in ~4 s (three runs; one earlier run said "not found" at once and did not happen again), the song opened with three lanes and the first waveform, `split` → "Full version only", header New → the dialogs → `single` → one "Full song" lane, Song info → Find cover, the Ukrainian step 1. Not run then: dropping files with the mouse, the other four languages on screen.

The checklist, 2026-11-09: `node tests/song-checklist.js`. Light build in headless Chrome with a real song (Skyfall, 8 stems + a Guitar Pro file): 5 parts at once (the piano's two hands one part, 1308 notes), no Part dialog, the next step opens by itself, every part's tracks guessed right, Check the parts, the draft question, the saved manifest (`editor.kind`, `reviewed`, `audioLinked`), a 480 KB `preview.mp3` made at save, the same checklist after reopening. Full build in Electron with a 40 s clip of a two-guitar song: the sync question, Sync first starts nothing, a real split with guitars (8 tracks, Lead / Rhythm on their tracks and Lead & Rhythm), the mix kept, a sync change (emulated in the store) → Split again → a second real split, the mark gone. Not run: the PSARC and Songsterr imports after the change, dropping files with the mouse, the other languages on screen.

## Gotchas

> [!GOTCHA] The step caption is uppercase (`lt-caption`): in Oswald a Ukrainian capital "З" reads as "3" ("КРОК 1 З 3"), so uk says "із".
