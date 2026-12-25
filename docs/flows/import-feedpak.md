---
title: FeedPak Import
type: workflow
status: in-progress
code:
  - importers/feedpak/
  - importers/shared/notation.js
  - tests/importer-feedpak.js
  - tests/importer-harness.mjs
related:
  - architecture/importers.md
  - formats/sngzip.md
  - formats/notes-json.md
  - flows/import-con.md
  - flows/batch-import.md
  - testing/test-scripts.md
last_verified: 2026-12-25 @ d41d0f6 (+ uncommitted: FeedPak Import, new)
---

# FeedPak Import

**When:** turning a `.feedpak` song package into a new editor project, in Light and Full.
**Prerequisites:** the **FeedPak Import** importer (`architecture/importers.md`). Not published yet. Song Editor 1.0.2 takes it too, without **Many FeedPak**.

FeedPak is an open format: a ZIP with `manifest.yaml`, JSON notes, lyrics and ordinary audio files, nothing encrypted. The specification is CC0; the version read is 1.19. The importer takes every package of major version 1 and refuses a newer major version by name.

> [!NOTE] Tried on two real songs, 2026-12-25 (§ Real packages). Nobody has played one in the game yet.

## Steps

1. Start page → **Import** → **One FeedPak**, choose the file, or drop it on the window.
2. Switch off the parts you do not want. Parts that could not be read are named.
3. With both a full mix and stems in the package, choose whether the stems come along (on by default). With one recording only, the editor's own split into stems is offered.
4. **Import**.

**Many FeedPak** takes a folder or several files (`flows/batch-import.md`). It has no options and asks nothing.

## What comes along

"Our field" is where it ends up in a `.sngzip` (`formats/sngzip.md`).

### In full

| In the package | Our field |
|---|---|
| `title`, `artist`, `album`, `year` | The same fields of `manifestMeta` |
| `cover` | `cover.png`, 512 × 512. Without one the editor looks the cover up by title and artist |
| `preview` | `preview.mp3` (longer than 60 s: 30 s of it) |
| `stems` | `audios`: named after their instruments, two of a kind get numbers. Tracks that are switched off beside others that are on (the voice in another language), clicks and count-ins stay out |
| Part name and type | `instruments[].name`, `type`: guitar, bass, piano, drums |
| `tuning`, `capo` | `tuning` (4 to 8 strings), `capo`; frets are counted from the capo, as ours are (§ Rules) |
| `centOffset` | `hz` (A4). Exactly an octave down goes into the tuning |
| Beats, time signatures, tempos | Bars with their own seconds: uneven tempo, pickup, 3/4, 6/8 |
| `sections` | `section` of the note groups; the editor makes stage lights from them |
| Notes: time, length, string, fret | `notes`, a few ms off at most |
| Bends with their curve, slides, hammer-ons, pull-offs, taps, slap, pop, palm mute, dead notes, vibrato, tremolo, harmonics, accents, pick direction, ties | The same techniques |
| Fingers of the fretting hand, of a note or of its chord shape | `leftFingering` |
| Chord names | `chordName`; where there is none the editor finds the chord from the notes |
| Keys with both hands (`notation_*.json` or `keys` in the wire notes) | One piano part with hands |
| Drums: pieces, open / closed / pedal hi-hat, side stick, ride bell, choke, ghost, flam, accent | `piece`, `hihat`, `art`, `ghost`, `flam`, `accent` |
| Moments of a tone change | `presets[].timestamps` |
| Lyrics: words, syllables, lines, languages, transliteration, translation, sung pitch, the stem of the voice | `lyrics.json`, up to 8 tracks, `audioIds` |
| Key signatures (`keys.json` or the staves) | The sheet music only |

### In part

| In the package | What happens |
|---|---|
| Sounds (`tones`, `rigs.json`) | The kind of sound, by its words or General MIDI number → the editor's own preset of that kind. Amps, pedals, knobs, NAM models, impulse responses and automation do not come along: they describe other programs' devices |
| `authors` | Their names go to `credits`. Roles and addresses are dropped; our `author` field ("Chart by …") cannot be set by an importer |
| Loudness of a drum hit | Three steps (ghost, normal, accent), because it goes through a Guitar Pro file |
| Palm mute on one note of a chord | The whole chord |
| Slide to no particular pitch | Our slide out, up or down, of a fixed size |
| Bend with many points | Ours keeps the start, the top, the end and when they are reached |
| Cymbals and toms | One crash for left, right, china, splash and stack; toms on three lanes |
| Difficulty levels inside a part | The fullest one. Our `difficulty` (0 to 4) is estimated from the notes |
| Instruments with staff notation only (a violin) | A piano part |
| Grace notes of staff notation | Played when they have a time of their own, dropped when they are only ink |
| A tempo map for one part | The song has one grid: the package's timeline, or the first part's |
| Stems that do not add up to the mix | What is missing becomes the track **Other**; for stems that do not belong to the mix the full mix comes instead, with a notice |

### Not at all

- **We have no place for:** album artist, track and disc number, genres, `mbid`, `isrc`, provenance, hand positions (`anchors`), hand shapes and arpeggio frames, CAGED shapes and guide tones, scale degrees and chord functions, `harmony.json`, the pitch contour of the voice, sustain pedal, dynamics, slurs, fermatas, the easier levels of a part, the mark "not scored" on a note (it becomes an ordinary note), the length of a choked cymbal, the plucking hand's finger (the specification does not say what its numbers mean).
- **The package has no such data, the editor makes it:** stage lights (cover colours and sections), loudness curve, volumes, loudness of the presets, sheet music, sync points, difficulty.
- **The package has no such data, the author sets it:** note speed, loudness trim, exact effect chains, the expression pedal, slide-in, rimshot, half-open hi-hat, project version, and which track a part turns down (**Parts and their tracks**).

## Rules

- **Capo.** The specification leaves open whether frets count from the nut or the capo. A part with a note between the nut and the capo can only count from the capo; otherwise its frets are taken from the nut and moved.
- **Bars.** They follow the numbered downbeats. Real packages repeat a number or leave one out, so a bar is what lies between two downbeats, not what the number says. A song without beats gets bars from its tempos, or 120 with a notice.
- **A mistake in the notes** (a time far behind the end, a string that is not there) is left out; it does not make the song longer.
- **Stems against the mix.** Both are decoded, the stems are subtracted from the mix, and what is left decides: silence (the stems are the whole song), music (a track of its own), or louder than before (the stems do not belong to this mix).
- **Sounds.** The surest words win: the name of the tone, then its description, then the names of amps and pedals, then the part's name.

## How it reads

`pack.js` (the ZIP or folder, YAML, JSON with comments) → `parts.js` (which files are parts, their notes) and `timeline.js` (bars, sections, keys) → `importers/shared/notation.js` (a Guitar Pro file) → the song draft in `importer.js`; `audio.js` chooses the tracks, `sounds.js` the presets, `lyrics.js` the words.

`importers/shared/notation.js` is shared with CON Import. It writes a bend's points after alphaTab has finished the score.

> [!GOTCHA] alphaTab's `Note.finish()` drops the middle points of ordinary bends: "up, then held" became a slow rise over the whole note. The points are set after `score.finish()` with `BendType.Custom`, just before the export.

## Real packages

Two songs, 2026-12-25; the files stay outside the repository.

| | Song A | Song B |
|---|---|---|
| Notes | 107 + 288 + 261 | 1185 + 2405 + 784, drums 1147 |
| Missing, extra | 0 | 0 |
| Off at most | 0.9 ms | 0.1 ms |
| Lyric lines | 59 | 25 |
| Audio | One mix, 10.7 s of silence first | Four stems and a mix; they do not add up, so **Other** is computed |
| Import in the editor | 8 s | 12 s |

Bar numbers repeat in both. Both were imported and saved as `.sngzip` in the built Light editor in a hidden window.

## Limits

- Parts and tracks are not linked: the checklist asks for it when the song has stems.
- Different parts of song A enter a new section up to 0.3 s apart. The editor joins section starts only within 0.1 s (`src/utils/songSections.js`), so stage lights get a few very short blocks. This is so for every import.
- The format also allows a song as a folder that is not zipped. The importer takes one file, so such a folder has to be zipped first.

## Licence

The importer's own code is in the public domain (the Unlicense). The packages inside keep theirs: alphaTab MPL-2.0, JSZip MIT, yaml ISC. No code was taken from other readers of the format.

## Verification

`node tests/importer-feedpak.js [packages]` builds the importer, writes a made-up song with every technique and compares every note, bar, key, word, stem and preset with what the editor reads. With real packages it prints missing, extra and shifted notes.
