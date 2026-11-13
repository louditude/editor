---
title: Lighting Data (manifestMeta.lights)
type: reference
status: stable
code:
  - src/store/project.js
  - src/components/Modals/EditLights.vue
  - src/types/project.d.ts
  - src/utils/colorExtractor.js
related:
  - formats/sngzip.md
  - flows/lighting-authoring.md
  - integration/game-contract.md
last_verified: 2026-11-12 @ 915441f
---

# Lighting Data (manifestMeta.lights)

Stage-light cues stored in `manifest.json` → `manifestMeta.lights`. Three fixed light tracks, each with a base color and a time-ordered list of cues.

**Producer:** `EditLights.vue` (`saveLights` → `projectStore.updateMeta({ lights })`); PSARC import sets the three colors from the cover (`extractAndAssignColors`). All writes go through `normalizeLights` in `src/store/project.js`.
**Consumer:** game `ParseProjectLightsFromManifestMeta` in `SongDataParser.cpp` (library/light parse) → `UEffectsSubsystem`.
**Versioning:** none. Types: `ProjectLights`, `LightTrack`, `LightTimelineEntry` in `src/types/project.d.ts`.

## Structure

`lights` = `{ primary: LightTrack, secondary: LightTrack, accent: LightTrack }`. All three keys are always written.

### LightTrack

| Field | Type | Meaning |
|---|---|---|
| `color` | string | Base color `#RRGGBB`. Missing/empty → `#FFFFFF` on normalize. **The game uses only its hue**: it scales it so the brightest channel is full, so `#5E1769` lights like `#BF2ED6`. How bright the lamps get is the cue's `brightness` (since game 2026-10-12). |
| `color_timeline` | entry[] | Cues, sorted ascending by `time` on normalize. |

### Timeline entry

A cue is active from its `time` until the next cue of the same track.

| Field | Type | Meaning |
|---|---|---|
| `time` | number | Start, seconds. Entries with a non-finite `time` are dropped. |
| `source` | string | Modulation mode (below). Empty → `"disabled"`. |
| `source_param` | string | Mode parameter. **Always a string**, also for numbers (`"0"`). |
| `brightness` | number | 0–1, clamped. Missing/NaN → `0.75`. |

### `source` values

| `source` | Meaning | `source_param` (UI options) |
|---|---|---|
| `disabled` | Light off | `"0"` |
| `constant` | Steady brightness | `"0"` |
| `puls` | Free-running pulse | `"0"` Very Slow, `"1"` Slower, `"2"` Slow, `"3"` Medium, `"4"` Fast, `"5"` Faster, `"6"` Very Fast |
| `puls_bpm` | Pulse on the beat grid (`_beats`) | `"0"` every beat, `"1"` odd beats (1, 3), `"2"` even beats (2, 4) |
| `audio_channel` | Follows the level of one audio track | Index into `manifest.audios` as a string (`"0"`, `"1"`, …) |
| `output_volume` | Follows total output volume | `"0"` |

Game-side semantics worth knowing when authoring:

- `puls_bpm` also accepts `"3"` = **downbeat** (first beat of each bar, from `_beats` `data[0]`). The game supports it; the editor UI does **not** offer it — enter it only by editing the JSON.
- `output_volume` is not implemented in the game; the parser rewrites it to `constant`.

## Defaults

`createDefaultLights()` in `src/store/project.js` (new project, or `lights` missing/invalid):

| Track | Color | Cue at `time: 0` |
|---|---|---|
| `primary` | `#F6C68D` | `puls`, `"0"`, 0.75 |
| `secondary` | `#FFFFFF` | `puls`, `"3"`, 0.75 |
| `accent` | `#FFFFFF` | `audio_channel`, `"0"`, 0.75 |

> [!GOTCHA] The game's own defaults (used when `lights` is absent from a mod) differ for `accent`: `constant` instead of `audio_channel`. The editor always writes `lights`, so this only matters for hand-made archives.

## Example

```json
{
  "primary":   { "color": "#EEDD22", "color_timeline": [
      { "time": 0,    "source": "puls_bpm",      "source_param": "0", "brightness": 0.75 },
      { "time": 45.2, "source": "audio_channel", "source_param": "0", "brightness": 1 } ] },
  "secondary": { "color": "#FFFFFF", "color_timeline": [
      { "time": 0, "source": "constant", "source_param": "0", "brightness": 0.5 } ] },
  "accent":    { "color": "#FF00AA", "color_timeline": [
      { "time": 10, "source": "puls_bpm", "source_param": "3", "brightness": 1 } ] }
}
```

## Validation & edge cases

- `audio_channel` indices are remapped when an audio track is deleted (`remapInstrumentAudioIdsAfterAudioDeleted`, since 2026-10-23): later tracks − 1, the deleted track → `"0"`. Merge tracks and Split by notes move them as well (`projectStore.remapAudioIds`, since 2026-11-12): a cue on a merged track follows the merged one, a cue on a split track the first new track. Packages saved before may still point at the wrong track: re-check their cues.
- Stems are added in the order Drums, Bass, Vocals, Guitar, Piano, Other (`STEM_AUDIO_ROLE_ORDER`, `architecture/stem-engine.md`), so `audio_channel "0"` = drums in a split project.
- A track whose timeline ends up empty falls back to the game default timeline for that track.
