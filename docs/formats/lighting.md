---
title: Lighting Data (manifestMeta.lights)
type: reference
status: stable
code:
  - src/utils/lights.js
  - src/store/project.js
  - src/types/project.d.ts
  - src/utils/colorExtractor.js
  - src/utils/songSections.js
related:
  - formats/sngzip.md
  - flows/lighting-authoring.md
  - integration/game-contract.md
last_verified: 2026-12-07 @ 16f0e8f (+ uncommitted: Split on any track, Merge into, Move a fragment)
---

# Lighting Data (manifestMeta.lights)

The song's stage light, stored in `manifest.json` → `manifestMeta.lights`: three channels (`primary`, `secondary`, `accent`), each a list of **blocks**. A block lights its channel from its start to its end with its own colour, source, brightness and fade; between blocks the channel is dark. The channels are independent: their blocks need not line up. Since 2026-11-13 (game ADR 0100); before, one colour per track and a `color_timeline` of cues.

**Producer:** the LIGHTS lanes and their panel (`flows/lighting-authoring.md`); PSARC import and the album lookup recolour from the cover (`recolorLights`). All writes go through `normalizeLights` (`src/utils/lights.js`, called by `projectStore.updateMeta`).
**Consumer:** game `FSongDataParser::ParseManifestLight` → `UEffectsSubsystem` (game `Systems/StageLighting.md`).
**Versioning:** none. Types: `ProjectLights`, `LightTrack`, `LightBlock` in `src/types/project.d.ts`.

## Structure

`lights` = `{ primary: { blocks: LightBlock[] }, secondary: {...}, accent: {...} }`. All keys are always written.

- The song's colours are not stored: they are the colours of all blocks (`usedLightColors`: each once, primary's first, in time order). A `palette` key from a save of 2026-11-13 is dropped on load.

### LightBlock

| Field | Type | Meaning |
|---|---|---|
| `start` | number | Seconds, ≥ 0. A block without a finite start ≥ 0 is dropped |
| `end` | number or null | Seconds; `null` = to the end of the song. Cut to the next block's start; a block with `end <= start` is dropped |
| `color` | string | `#RRGGBB`. **Only the hue counts**: the game scales it so its brightest channel is full (`#5E1769` lights like `#BF2ED6`); how bright is `brightness` |
| `source` | string | Modulation (below). Unknown / empty → `"disabled"` |
| `source_param` | string | The source's option. **Always a string** (`"0"`) |
| `brightness` | number | 0–1, clamped. Missing / NaN → 0.75 |
| `fade` | number | Seconds the block takes to come in, 0 = a cut. From the block right before it when that one ends where this starts (1 ms), which keeps its own source while it fades out; after a gap from dark. At most the block's length and `MAX_LIGHT_FADE` (8 s) |

### `source` values

| `source` | Meaning | `source_param` |
|---|---|---|
| `disabled` | Light off | `"0"` |
| `constant` | Steady | `"0"` |
| `puls` | Free-running sine pulse on the song time | `"0"` very slow (12 s) … `"6"` very fast (0.34 s), `PULS_PERIODS` |
| `puls_bpm` | A flash on the beat grid (`_beats`) that dies away until the next | `"0"` every beat, `"1"` odd beats, `"2"` even beats, `"3"` the downbeat |
| `audio_channel` | Follows the level of one audio track | Index into `manifest.audios` (`"0"`, `"1"`, …) |

`output_volume` is gone (2026-11-13: it never worked in the game).

## Defaults

`createDefaultLights(colors)` (a new song, `lights` missing, or a channel without `blocks`, also the old cue format): one block per channel over the whole song, brightness 0.75:

| Channel | Colour | Source |
|---|---|---|
| `primary` | colour 1 (`#F6C68D`, `DEFAULT_LIGHT_PALETTE`) | `puls "0"` |
| `secondary` | colour 2 (`#FFFFFF`) | `puls "3"` |
| `accent` | colour 3 (`#CF0031`) | `puls_bpm "3"` |

An empty `blocks` array is a channel that stays dark, not the default.

> [!GOTCHA] The game's own defaults (a mod without `lights`) are the same sources but a white accent. The editor always writes `lights`.

## Example

```json
{
  "primary": { "blocks": [
      { "start": 0, "end": 45.2, "color": "#EEDD22", "source": "puls_bpm", "source_param": "0", "brightness": 0.75, "fade": 0 },
      { "start": 45.2, "end": null, "color": "#FF00AA", "source": "constant", "source_param": "0", "brightness": 1, "fade": 2 } ] },
  "secondary": { "blocks": [
      { "start": 0, "end": null, "color": "#FFFFFF", "source": "puls", "source_param": "3", "brightness": 0.5, "fade": 0 } ] },
  "accent": { "blocks": [] }
}
```

## Validation & edge cases

- `normalizeLightBlocks` sorts by start, cuts overlaps, drops empty blocks and shortens a fade to its block, the same rules as the game's parser.
- `audio_channel` indices follow the audio tracks (`remapLightAudioIds`): a delete shifts later tracks down and points blocks on the deleted track at `"0"`; Merge tracks, Merge into, Split by notes and a track split into stems move them too (`projectStore.remapAudioIds`; a split track's blocks follow its first new track).
- Stems are added in the order Drums, Bass, Vocals, Guitar, Piano, Other (`architecture/stem-engine.md`), so `audio_channel "0"` = drums in a split song.
- Trim end (`trimLightBlocks`, `flows/trim-end.md`): blocks that start at or after the end go, an open block or one past the end ends there.
- `lightsFromSections(lights, sections)`: one block per song section on every channel with the light it has there (a section in a gap takes the block before, else the first, else the default), cuts; in a chorus primary and secondary swap the colours of the last section before it that is not a chorus. The same lights when there are no sections (`flows/lighting-authoring.md`).
- A sync-point move maps the starts and ends through the notes' warp (`mapLightTimes`, `flows/sync-points.md`); open ends stay open, fades stay inside their blocks.
- New colours for the song (`recolorLights`, Colours from the cover, PSARC import, album lookup): the song's n-th colour becomes the cover's n-th, in every block; colours past the cover's list stay. `replaceLightColor(lights, from, to)` changes one colour in every block.
