---
title: Game Integration Contract
type: reference
status: stable
code:
  - src/EditorService.js
  - src/store/project.js
  - src/services/ScoreDataExtractor.js
  - src/services/chords/chordAttach.js
  - src/services/drums/drumHits.js
  - src/constants/instrumentTypes.js
  - src/utils/rocksmithGearToPresetChain.js
  - src/utils/loudnessAnalysis.js
  - src/utils/loudnessAdjust.js
  - src/utils/noteSpeed.js
  - src/utils/presetLoudness.js
  - docs/effects.json
  - docs/rocksmith_effects_mapping.json
related:
  - formats/sngzip.md
  - formats/notes-json.md
  - formats/lighting.md
  - formats/preset-chain.md
  - architecture/sheet-render.md
  - reference/chord-names.md
last_verified: 2026-12-22 @ d359bda (+ uncommitted: lyrics lines without a time); before: 2026-12-20 @ 3d76227 (+ uncommitted: the fixes of the bug hunt); before: 2026-12-16 @ b8a7db6 (+ uncommitted: manifestMeta.author, keys / drums without loudness curve); before: 2026-12-15 @ b8a7db6 (+ uncommitted: Smash Compressor, Bass Preamp and the Studio Chorus Level in effects.json, the PED4 rows of the mapping, game T-450 / ADR 0138); before: 2026-12-15 @ b8a7db6 (+ uncommitted: the amps' Bias / Sag knobs in effects.json, game T-450 / ADR 0136); before: 2026-12-15 @ b8a7db6 (+ uncommitted: folded cabinet IDs, game T-450 / ADR 0135); before: 2026-12-11 @ f2d17e0 (+ uncommitted game T-418: extended range imports, settings and package checks); before: 2026-12-08 @ f2d17e0 (+ uncommitted: part note speed, game ADR 0121)
---

# Game Integration Contract

The editor and the UE game (parent folder of this repo, separate git repo) share exactly one artifact: the **`.sngzip`** file. The editor writes it; the game scans `Mods/**/*.sngzip`, parses it, streams its audio and transfers it between lobby peers. There is no other runtime link (no IPC, no shared code).

This page is the **producer-side** view: what the editor writes and which of it the game consumes. The **game-side** canonical specs live in the game repo:

| Topic | Game repo page |
|---|---|
| Archive + manifest as parsed | [`Docs/Reference/SngzipFormat.md`](../../../Docs/Reference/SngzipFormat.md) |
| `notesN.json` as parsed | [`Docs/Reference/NotesJsonFormat.md`](../../../Docs/Reference/NotesJsonFormat.md) |
| Preset chain JSON | [`Docs/Reference/PresetChainFormat.md`](../../../Docs/Reference/PresetChainFormat.md) |
| Editor ↔ game overview | [`Docs/Reference/SongEditorIntegration.md`](../../../Docs/Reference/SongEditorIntegration.md) |

(Links are relative to `music-editor/docs/integration/` inside the game checkout.) If this page and a game-side page disagree, the **game parser code** decides what works; fix both pages.

## Game consumers

| Game symbol (game repo) | Reads |
|---|---|
| `FSongDataParser::ParseSongFromArchiveLight` → `ParseManifestLight` | Library scan: `manifestMeta` (incl. `lights`), `_beats`, `audios`, instruments (no notes), per-arrangement hash = MD5 of raw `notes{i}.json` bytes |
| `FSongDataParser::ParseSongFromArchive` → `ParseManifest`, `ParseNotes`, `ParseLyrics` | Full load for a performance: instruments, `_beats` → beats + measures, `notes{i}.json`, `lyrics.json` |
| `USongLibrarySubsystem` | `audio*.ogg` / `audio*.mp3` entries (`IsStemEntryName`), `preview.mp3`, cover image, `Mods/song-hash-aliases.json` |
| `UPresetManagerSubsystem::UnserializePresetChain` | preset `code` strings |
| `UEffectsSubsystem` | lighting cues + `_beats` + per-track levels |
| `UModTransferManager` | whole file bytes (MD5 = song hash) |

Paths: `Source/Louditude/Private/SongData/SongDataParser.cpp`, `Source/Louditude/Private/SongLibrarySubsystem.cpp`, `Source/Louditude/Private/PresetManagerSubsystem.cpp`, `Source/Louditude/Private/Effects/EffectsSubsystem.cpp`.

## Field map

Legend: **R** = game reads it, **—** = editor-only (game ignores), **G** = game reads it but the editor never writes it.

### Archive entries

| Entry | Game | Notes |
|---|:-:|---|
| `manifest.json` | R | Matched case-insensitively. |
| `audio{i}.ogg` / `audio{i}.mp3` | R | Any entry starting with `audio` and ending `.ogg` or `.mp3`, **in ZIP entry order**. The digit in the name is not parsed. The format comes from the content (`OggS` magic = Ogg Vorbis). Ogg Vorbis bytes become the MetaSound resource as they are (RuntimeAudioImporter local patch); MP3 is re-encoded to Vorbis at song start. The editor writes Ogg since 2026-09-29; the game's `tools/stem-converter` re-encoded the existing library. |
| `notes{i}.json` | R | Matched by exact index. |
| `sheet{i}_{j}.png` | R | File name derived from indices in `sheets[]`. Sheet v2 pages are white ink on transparent (the game tints them). |
| `sheet{i}.json` | planned | Sheet layout v2 (`formats/sheet-json.md`) for the game's native sheet view (`T-156`). Until then ignored. |
| `preview.mp3` | R | Optional. |
| `lyrics.json` | R | Optional. `FSongDataParser::ParseLyrics` reads `name`, `lang`, `audioIds`, syllable `text`/`join`/`time`/`duration`/`midi`; `timing`, `originalTime`, `originalDuration` are editor-only. A line the user has not given a time yet has syllables without `time`: the parser skips them and drops the line. `lines[].whole` = only the line's start and end are known: the overlay lights it up as a whole (game builds from 2026-12-22; older ones fill its even spread). Shown by the game's karaoke overlay. See `formats/lyrics.md`. |
| `cover.png` | R | `USongLibrarySubsystem` cover lookup: first `.png/.jpg/.jpeg` entry whose name contains `cover`, `album` or `art` (or the name in `manifestMeta.cover` / `coverFile` / `coverPath`, which the editor never writes). |
| score file (`score.gp5`, `music.xml`, …) | — | |

### manifest.json

| Field | Game | Game behavior |
|---|:-:|---|
| `manifestMeta.artist/title/album/year` | R | Strings. |
| `manifestMeta.seconds` | R | `TryGetNumberField` → `Duration`: the song list, setlist and career times. The editor writes the length of the longest audio track as a number (since 2026-10-28, game `T-259`; integer strings in older packages, UE's JSON string values convert when numeric). The song **end** is the longest decoded stem: `UPerformManagerSubsystem::FitSongLengthToTracks` sets the playback's `TrackLength` from the stems once they load and logs a warning when the manifest is off by more than 1 s. |
| `manifestMeta.author` | R | Since 2026-12-16: `ParseManifestLight` → `FSongDataLight::Author` (trimmed; a non-string value reads as none), shown as "Chart by …" on the song list's details panel (`UMusicSongSelectorScreen::SetAuthor`); hidden when empty. The game's song library cache slot went to `SongLibraryCache_v5` with it. |
| `manifestMeta.credits`, `version` | — | |
| `manifestMeta.lights` | R | See lighting below. |
| `audios[]` | R | Track names. A split project has six stems in the order Drums, Bass, Vocals, Guitar, Piano, Other (`STEM_AUDIO_ROLE_ORDER`, since 2026-10-23; four before: Drums, Bass, Vocals, Other). |
| `instruments[].name/difficulty/hz/capo` | R | `hz` is the song's A4 (float): `SongPitch::GetSongA4` takes the first guitar / bass part off 440 (by part hash), else any part; a song off 440 asks *Song Pitch* (Original / Retuned to 440 Hz) at every pick and plays retuned like a tape (game ADR 0088, `Docs/Systems/Tuning.md` § Song pitch). The editor writes one value to every part (Song info). |
| `instruments[].hands` | R | `FSongArrangementLight::bHasHands` (since 2026-11-07, game ADR 0080): a keys part with both hands, Play a Song and an online practice ask *Which Hands?*; a concert is always both hands. Sent to the lobby with the part. |
| `instruments[].type` | R | `0` Piano, `1` Guitar, `2` Bass, anything else → `Unknown`. The editor writes `4` for drum parts since 2026-10-09; the game reads them as `Unknown` until it plays drums (game `T-217`, `Docs/Systems/Drums.md`). |
| `instruments[].tuning` | R | Reversed to thick-first when `tuning[0] > tuning[last]` (the editor writes thin-first). |
| `instruments[].audioIds` | R | Legacy `audioId` also accepted. In a split project each part points at its stem (guitar parts → Guitar, keyboard parts → Piano; `resolveStemAudioIndexForInstrument`); the game mutes those while the part is played. |
| `instruments[].sheets[]` | R | `width`, `height`. |
| `instruments[].presets[]` | R | Objects `{name, code, timestamps}`; legacy strings `"Name;Priority;DATA"` also accepted. |
| `instruments[].presets[].autoGain/additionalGain` | G | Defaults: auto-gain on, +0 dB. |
| `instruments[].presets[].template/templateVersion/templatePedals/templateHash` | - | Editor / tools only: link of a Songsterr template preset (`tools/preset-refresh`). Kept by the Part dialog's Save since 2026-10-23 (it rebuilt each preset from name, code and times, so a save cut the link). |
| `instruments[].presets[].loudness` | R | Integrated loudness (LUFS) of the instrument's stems (`audioIds`; `loudnessCurveSource` until 2026-10-23, stale after a stem split) over the preset's zones (`formats/sngzip.md`), the one target of the game's guitar leveling per preset (owner 2026-10-03; parsed into `FDspPreset::LoudnessLufs` / `bHasLoudness`). Absent without a stem or a measurable zone. |
| `updatedAt` | - | ISO time of the last save, written by the editor and the Songsterr CLI on every save; the game writes it when it saves a preset into a package (game `T-155`). |
| `instruments[].loudnessCurve` | R | `step` (default 0.5), `t0`, `lufs[]` (null entries → previous value or −15). `durationSec`, `held` ignored. Written on guitar and bass parts only since 2026-12-16: the game levels only an audio-input player (`SessionAllowsLoudnessAutoLevel`), never keys (MIDI) or drums. |
| `instruments[].loudnessCurveSource` | — | |
| `instruments[].loudnessAdjust` | R | `offsetDb`, `manual`, `manualLufs`, `manualMix` (`formats/sngzip.md` § loudnessAdjust): target = (1 − m) · (the game's leveling target + `offsetDb`) + m · `manualLufs`, m = `manualMix` only while `manual`. Absent = no change. Written by the editor since 2026-11-11 (guitar and bass only since 2026-12-16); the game reads it since the same day (`FLoudnessAdjust`, applied in `UPerformanceSongPresetWatcher::ApplyLoudnessAutoLevel` after the presence offset, also on the idle target; values clamped to the dialog's ranges, `manual` only as a JSON `true`). |
| `instruments[].noteSpeed` | R | `FSongArrangement(Light)::NoteSpeed` (since 2026-12-08, game ADR 0121): the part's 3D highway speed, 1 = 100 %; absent or not positive = 1, clamped to 0.3 … 3. The game's note speed = the instrument's boost (1.75 guitar / bass, 1.8 3D piano) × the player's Note Speed setting (50–200 %) × this (`NoteSpeed::ForPlayer`, guitar, bass and 3D piano). Not sent to the lobby: each player reads it from their own copy of the song. |
| `volumes` | — | Written by the editor, not read by the game. |
| `_beats` | R | Each `data[k]` becomes an `FBeat`; `data[0]` is `bIsMainBeat`; array index = measure index, in playing order (repeats are written out at import, `flows/import-notation.md`). Effective tempo = beats/time span. |
| `_beatsOriginal`, `_multiSyncPoints`, `scoreFileName` | — | |
| `instruments[].scoreTracks` | — | Editor / tools only (re-rendering the sheet). |
| `instruments[].reviewed`, `instruments[].audioLinked`, `editor` | — | Editor only (the song checklist, `flows/new-song.md`). |

### notes{i}.json

| Field | Game |
|---|:-:|
| `notes[]` groups: `time`, `originalTime`, `chordName`, `weight`, `section`, `left`, `top`, `height`, `hidden`, `g[]` | R |
| group `chordName` (since 2026-11-06 also on keys parts, from Songsterr and found from the notes; `reference/chord-names.md`) | R: guitar chord label (`UStringInstrumentComponent`), piano chord label left of the chord's lowest note (`UMidiInstrumentComponent::AddChordLabel`, game `T-103`) |
| group `chordDetected` | — (written for a later "hide found chords" option) |
| group `cursorOnly`, `duration`, `fretMute` | — (cursor-only groups arrive as empty note groups) |
| note: `midi`, `time`, `originalTime`, `duration`, `originalDuration`, `string`, `fret`, `bend`, `vibrato`, `muted`, `tie`, `measure` | R |
| note: `bendValues[{position,step}]`, `maxBend`, `slide`, `slideType`, `slideTarget`, `slideId`, `slidePosition` | R (bend curve rules: `formats/notes-json.md`, game `Docs/Decisions/0022-bend-curve-semantics.md`; the game normalizes the curve at load) |
| note techniques: `tremolo`, `hopo`, `harmonic`, `pinchHarmonic`, `palmMuted`, `tapped`, `slapped`, `popped`, `accent` | R |
| note: `leftFingering`, `rightFingering` (≥ 0), `pickDirection` | R |
| note: `hand` (`"R"` / `"L"`, keys parts with `hands`) | R: `FMusicNote::Hand`; one-hand practice greys, skips and plays the other hand's notes (game ADR 0080) |
| note: `hidden`, per-note `left/top/height` | G |
| note: `slideInType`, `slideOutType` | — |
| drum hit: `piece`, `hihat`, `art`, `velocity`, `ghost`, `flam` | planned (game `T-217`; `formats/notes-json.md`, "Drum hits") |
| `notesOriginal`, `measures` | — |
| (the sheet layout is **not** here: `sheet{i}.json`; the file's bytes are the arrangement hash) | |

### Lighting

| Editor value | Game behavior |
|---|---|
| `<channel>.blocks[]` (since 2026-11-13, game ADR 0100) | `FLightBlock`s, sorted, overlaps cut, empty dropped (as `normalizeLightBlocks`). The block under the song time lights the channel; a gap is dark |
| block `color` `#RRGGBB` | Parsed with `FColor::FromHex` (6 or 8 hex digits, else white), then used as a hue only: `UEffectsSubsystem::NormalizeLightHue` scales the brightest channel to 1. Lamp intensity = `brightness` × the source |
| block `source` `disabled` / `constant` / `puls` / `puls_bpm` / `audio_channel` | Implemented. `puls` param clamped 0–6; `puls_bpm` 0–3 (`"3"` = downbeat). An unknown source = steady |
| block `fade` | Linear RGB crossfade from the touching block before (it keeps its source) or from dark, `LightBlockFadeIn`. The editor's lanes draw the same (`src/utils/lights.js`) |
| `start < 0`, `end <= start` | Block dropped |
| no `blocks` (also the old `color_timeline` format) | The game's default for that channel; an empty `blocks` = dark |

Seven- and eight-string guitar and five- and six-string bass use the existing manifest tuning and note string fields. For string parts, the game reverses the manifest array, then interprets note string 1 as the thickest.

## Identity & hashing

- **Song hash** = MD5 of the entire `.sngzip` file. Any re-save (even without changes) yields a new hash. Lobby song matching and mod transfer use this hash.
- **Arrangement hash** (library) = MD5 of the raw `notes{i}.json` bytes; missing file → `arr_<index>`.

> [!GOTCHA] The game also writes packages (game `T-155`, 2026-10-02): its preset editor's "Save into a Song File…" replaces one `instruments[i].presets[j].code` and sets `updatedAt`, a text edit of `manifest.json` (every other byte stays), and rebuilds the archive with every other entry byte-identical (miniz; OGG / PNG / MP3 stored, the rest deflated, no ZIP64 records, so JSZip reads it). The old file stays next to it as `<file>.sngzip.bak`; local songs only, never `Mods/Downloads`. A template preset written this way counts as edited for `tools/preset-refresh`. A new export from the editor replaces the change.

> [!GOTCHA] Audio tracks must be written densely and in index order. The game maps audio by ZIP entry order, while `instruments[].audioIds` and `audio_channel` use the `audios[]` index. The editor writes `manifest.json` first and `audio0…N` in order, so this holds unless a track has no file loaded (the save loop then skips it and every later index shifts).

> [!GOTCHA] Effect and param IDs in `docs/effects.json` / `docs/rocksmith_effects_mapping.json` must match the game's registered effects (`DspEffect_*` classes registered in `RegisterControllerEffects`, game repo `Source/Louditude/Private/UI/GameControllerEffectRegistration.cpp`). `npm run test:effects` checks `effects.json` against it when the game repo is around (since 2026-11-18). Since 2026-12-15 (game `T-450`, ADR 0135) the ten recorded guitar cabinets (`DspEffect_CabCaliforniaClosed412` …) are no longer registered: the game reads them as their Studio family with a `Model` (its alias table), so songs that name them keep their cabinet; new chains use the family IDs (`effects.json` `Aliases`).

## Change checklist

When changing anything the game reads:

1. Update the producer code here and the matching page under `docs/formats/`.
2. Update this field map.
3. Tell the game side: the game repo's `Docs/Reference/*.md` page and `SongDataParser.cpp` must agree. Old mods already in the wild stay unchanged, so keep readers tolerant (add fields; don't rename).
4. Add a line to `docs/CHANGELOG.md` (`[Format]` area).
