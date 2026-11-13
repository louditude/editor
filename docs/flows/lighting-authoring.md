---
title: Lighting Authoring
type: workflow
status: stable
code:
  - src/components/Modals/EditLights.vue
  - src/utils/colorExtractor.js
  - src/components/DebugColorExtractor.vue
  - src/store/project.js
related:
  - formats/lighting.md
  - flows/import-psarc.md
  - integration/game-contract.md
last_verified: 2026-11-12 @ 915441f
---

# Lighting Authoring

**When:** setting the stage-light behavior the game plays with a song (three tracks: primary, secondary, accent).
**Prerequisites:** a project with audio tracks (for the preview player and `audio_channel` sources).

## Steps

1. Header → **Lights** ("Edit Effects" until 2026-10-29), or the checklist's Edit lights → `EditLights.vue` ("Lights"; "Edit Lighting Effects" until 2026-10-29). It edits a deep copy (`localLights`) of `projectStore.getMetaSnapshot().lights`.
2. Per track:
   - **Color** — hex color picker; sanitized to `#RRGGBB`. A caption under it says only the hue counts: the game lights the color at full brightness, and each cue's Brightness sets the level (`formats/lighting.md`).
   - **Color timeline** — existing cues (time, source, param, brightness) are editable in place; a "new entry" row adds a cue. Parameter choices come from `STATIC_PARAM_OPTIONS` (or the audio track list for `audio_channel`) and snap to the first valid option when the source changes.
3. Use the audio preview player (any loaded audio track) to find cue times. A cue time must be within the song (`seconds` of the project, measured from the audio again when the dialog opens, `formats/sngzip.md`); a later one is refused (99999 s was accepted before 2026-10-23).
4. **Save** → `projectStore.updateMeta({ lights })` → `normalizeLights` (sort by time, clamp brightness, default empty source to `disabled`). **Cancel** discards the copy.

Source/param meanings and game behavior: `formats/lighting.md`.

## Automatic colors

PSARC import calls `extractAndAssignColors(coverDataUrl)` (`src/utils/colorExtractor.js`, ColorThief palette of the cover) and writes the three `color` values; cues keep their defaults. Manual projects keep the default colors unless edited. The header **Debug Colors** button (`DebugColorExtractor.vue`) shows the palette and the chosen primary/secondary/accent for a test image.

## Verify

- Save, reopen **Lights**: cues are sorted and values persisted.
- In the game: load the song and watch the venue lights (see the game repo's `Docs/Reference/MusicEditorIntegration.md`).

## Pitfalls

> [!GOTCHA] The UI does not offer `puls_bpm` `"3"` (downbeat), which the game supports. Edit `manifest.json` by hand if needed; the editor preserves it on re-save (normalize keeps any string param).

> [!GOTCHA] `output_volume` is shown in the UI but the game treats it as `constant`.

- The editor has no light simulation; the preview player only plays audio.
- Deleting an audio track (or a stem split replacing the mix) moves `audio_channel` cues along: a cue on a later track follows it, a cue on the deleted track falls back to `"0"` (`remapInstrumentAudioIdsAfterAudioDeleted`, since 2026-10-23; before, cues kept the old index and followed another track). Merge tracks and Split by notes move them too (since 2026-11-12, `architecture/stem-engine.md`).
