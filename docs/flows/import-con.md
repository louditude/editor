---
title: CON Import
type: workflow
status: in-progress
code:
  - importers/conpack/
  - importers/shared/notation.js
  - tests/importer-con.js
  - tests/fixtures/ten-channels.ogg
related:
  - architecture/importers.md
  - flows/sync-points.md
 
  - testing/test-scripts.md
last_verified: 2026-12-25 @ d41d0f6 (+ uncommitted: CON Import takes an open .mogg, Unlicense); before: 2026-12-24 @ d41d0f6 (+ uncommitted: CON Import in batches, files known by their first letters); before: 2026-12-24 @ d41d0f6 (+ uncommitted: CON Import, new)
---

# CON Import

**When:** turning a song of a Rock Band 3 CON / LIVE package (mostly custom songs) into a new editor project, in Light and Full.
**Prerequisites:** the **CON Import** importer (`architecture/importers.md`). Not published yet. It works in Song Editor 1.0.2 too, without **Many CON**: there it asks for the file in its own window.

> [!NOTE] Tried on 23 real custom songs, 2026-12-24 (§ Real packages). Nobody has listened to one in the game yet.

The importer's texts name no other product (game ADR 0117, 0145); the folder is `conpack` because Windows keeps the name `con` for itself.

## Steps

1. Start page → **Import** → **One CON**, choose the package, or drop it on the window. Its name often has no ending: the editor knows it by its first letters (`CON `, `LIVE`, `PIRS`; `startsWith` in the manifest).
2. With several songs in the package, choose one.
3. Switch off the parts you do not want. **Keep the notes for a second bass drum pedal** shows when the chart has such notes.
4. When the recording is locked, or there is none, add your own audio (one file or up to 8 stems; one recording can be split into stems), or the song's own recording as a `.mogg` file that is not locked.
5. **Import**.

## Many files

**Many CON** takes a folder or several files (`flows/batch-import.md`). Its one option for all songs is the second bass drum pedal.

- Only a song with a locked recording asks, at the end: it needs the author's own audio. **Default for all** cannot give one, so such songs end as "no answer yet" and come again at the next start.
- Of a package with several songs, the ones with an open recording are taken first, then the locked ones, then those without real notes, which the report names. The editor learns how many songs there are only from the first draft, so a first song that asks or fails would hide the others.
- Songs that come with stems stay as they are; one Full song is split when the batch splits.
- Measured in the hidden Light editor with another test beside it: about 25 s a song (Yoshimi, one track; curious/furious, five stems, 19.8 MB).

## What comes along

| From the package | Becomes |
|---|---|
| `PART REAL_KEYS_X` | A piano part. The original is a two-octave keyboard, so it is often one hand and not the whole piano part |
| `PART DRUMS`, expert | A drum part: pads with a tom marker (110–112) are toms, the others cymbals; open hi-hat; ghost notes and accents when the chart says it has them; swapped red and yellow undone |
| `PART REAL_GUITAR(_22)`, `PART REAL_BASS(_22)` | Guitar and bass with strings, frets, tuning, mutes, hammer-ons |
| `PART GUITAR`, `PART BASS`, `PART KEYS` | Nothing: five colours are not notes |
| `PART VOCALS` | Lyrics by syllables, with pitches |
| `EVENTS` | Section names |
| The song list (`songs/songs.dta`) | Title, artist, album, year, author, tuning, key |
| `.mogg`, version `0x0A` | Stems: Drums, Bass, Vocals, Guitar, Piano, Other, mixed with the package's own levels and pans; crowd and silent channels left out |
| `.mogg`, any other version | Nothing: it is encrypted, and the importer does not open such files |
| A separate `.mogg`, version `0x0A`, that the author adds | The same stems: the package says what is on which channel. A locked one, or one with another number of channels, is refused with the reason |
| `_keep.png_xbox` | The cover |

## How it reads

`container.js` (the STFS container) → `songList.js` (the list) → `midiFile.js` (notes, tempos, bars) → `chart.js` (parts, lyrics, sections) → `importers/shared/notation.js` (a Guitar Pro file, shared with FeedPak Import) → the song draft in `importer.js`; `oggVorbis.js` and `sound.js` make the stems, `cover.js` the cover.

- **Time.** The chart's clock is the recording's clock, so each bar start is given to the editor in seconds and nothing needs syncing. With the author's own audio the sync may be off by a constant: the editor's sync points fix it.
- **Notation.** Each quarter (an eighth in 6/8, 9/8, 12/8) takes the plainest grid its notes stand on, down to 64ths and triplets of them. Notes struck almost together may land as one chord; only two strokes of the same key, string or drum are kept apart. 128,000 random notes in mixed meters: none lost, 15.6 ms off at most; quantized charts under 5 ms.
- **Sound.** Chromium's `decodeAudioData` refuses more than 8 Vorbis channels (tried with 9 to 16) and reorders 3 and 5 to 8, and packages usually have 10 to 14. So the importer decodes the file itself with libvorbis in WebAssembly (`@wasm-audio-decoders/ogg-vorbis`, MIT; libvorbis BSD-3-Clause). A 5 minute, 14 channel recording takes 7 s and about 400 MB in Node.

> [!GOTCHA] The decoder's package also brings `codec-parser` (LGPL-3.0). The importer goes around it with its own Ogg reader and a relative path into `node_modules`; `tests/importer-con.js` fails if it gets into the package.

## Real packages

23 custom songs for Xbox 360 from RhythmVerse, 2026-12-24: 10 of the most downloaded ones, the rest mostly recent; no official songs. The files stay outside the repository.

- All are read; of 72,229 notes none is missing or extra, the largest shift is 23.6 ms (Kashmir's bass), most songs 0.0.
- **8 recordings are locked** (versions `0x0B` and `0x0D`), all among the popular songs, mostly by the C3 group; none among the recent ones. So for the best-known customs the author's own audio is the normal case.
- Notes against the sound, by the strokes heard in the recording (15 open ones): kick and snare within 10 ms in 13 songs, 25 and 35 ms in two. The bass of Lost (72 notes) gives no clear answer.
- Songs with double pedal come as a separate package "(2x Bass Pedal)" with the notes already in the chart, so the switch for them did not show once.
- 8 of the 15 open packages carry one recording on one pair of channels: they come as Full song, with the offer to split it.

## Licence

The importer's own code is in the public domain (the Unlicense, since 2026-12-25: the owner wants the freest licence, without a name in it). The code of others inside keeps its licences, in `third-party-notices.txt`.

## Limits

- A chart made for four pads only, without tom markers, comes with cymbals where toms are played.
- Sources of the format's facts: `TheNathannator/GuitarGame_ChartFormats` (CC0). No code was taken from other readers (YARG.Core and LibForge are LGPL-3.0).

## Verification

`node tests/importer-con.js`: containers whole and in pieces, with one and two hash tables; the packed importer in a bare worker; every note of the chart at its time in what the editor reads; drums, tuning, lyrics, stems by their tones, a locked recording, an open `.mogg` beside it (and a locked one, and one of another song), a chart without real notes; the file given by the editor and the batch give the same draft as the window. The 23 real packages were read both ways, 2026-12-24. Tried the same day in the built Light editor: a folder with three packages and three other files, two songs saved, the locked one asked about. Run by hand once, 2026-12-24, in the built Light editor in a hidden Chromium: window, cover, import with four stems, and the locked package.
