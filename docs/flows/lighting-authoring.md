---
title: Lighting Authoring
type: workflow
status: stable
code:
  - src/components/lanes/LaneLights.vue
  - src/components/lanes/LightBlockPanel.vue
  - src/components/AppContent.vue
  - src/utils/lights.js
  - src/utils/colorExtractor.js
  - src/utils/songSections.js
related:
  - formats/lighting.md
  - architecture/ui-theme.md
  - integration/game-contract.md
  - flows/preset-lanes.md
  - flows/sync-points.md
last_verified: 2026-11-14 @ 510595f (+ uncommitted light blocks, preset lanes and song sections)
---

# Lighting Authoring

**When:** setting the stage light the game plays with a song: three channels (primary, secondary, accent) the venue lamps are tied to.
**Prerequisites:** a song with audio (the lanes follow the timeline); a beat grid for beat flashes and snapping.

Since 2026-11-13 the lights are edited on the timeline (the **Lights** dialog, `EditLights.vue`, is gone). Owner: "no way to change the colour, the lights are awkward to control, the editor does not show how the lamps will change"; no stage preview ("a JS editor, keep it simpler"); game ADR 0100.

## The LIGHTS lanes

Under the parts and lyrics, the **LIGHTS** section has one lane per channel (`LaneLights.vue`). Each lane is drawn pixel by pixel with the game's own maths (`evalLightTrack` in `src/utils/lights.js`, the same as `UEffectsSubsystem`), so the lane is the preview: a pulse shows as light and dark stripes, beat flashes as strokes, a fade as a gradient, a gap as dark. Each block carries a caption (source · brightness). The dot in a lane's head is the channel's light at the playhead. `audio_channel` blocks are drawn at full (no level per track while drawing).

## Steps

1. The LIGHTS lanes are under the parts and lyrics; the checklist's lights step scrolls to them (`revealLights`). The header has no Lights button since 2026-11-13 (owner).
2. **Pick** a block: click it (Shift adds / removes). A click in a gap moves the playhead there and un-picks; so does Esc.
3. **Make** a block: drag in a gap. The new block takes the settings of the block before it (or the channel's default colour).
4. **Move / resize**: drag a block's body or an edge. Snaps to beats and to the other blocks' edges (8 px). Between two touching blocks the edge moves the boundary of both.
5. **Split**: double-click a block, or **S** / the panel's **Split** at the playhead (on the picked blocks' lanes, or on all three: "the chorus starts here"). **Delete** / Backspace / the panel's **Delete** removes the picked blocks (their time is dark).
6. **Panel** under the lanes (`LightBlockPanel.vue`), for every picked block:
   - **Song colours** (owner, 2026-11-13: "all the colours of all the lanes; change a colour in a lane and the palette changes; add a colour and the palette gets one more"): every colour any block wears, once, worked out from the blocks (nothing stored). With blocks picked a click on a colour gives it to them; with nothing picked it picks every block in that colour, so the eyedropper then changes that colour everywhere. The eyedropper (with blocks picked) opens the colour picker of the old Lights dialog (`v-color-picker` with its swatch grid): the picked blocks follow it as it moves (once a frame), and a new colour shows up in the row. **Colours from the cover**: the song's first colour becomes the cover's first, and so on (`recolorLights`).
   - **Light** (source) and its option: Steady, Pulse (seven speeds), On the beat (every / odd / even / downbeat), Follows a track (the audio list), Off.
   - **Brightness** (0–100 %) and **Fade in** (cut … 8 s, at most the block's length): from the block right before, or from dark after a gap.
7. **By song sections** (the button in the LIGHTS header, owner 2026-11-14: "light sections from the song's sections, intro, outro and so on; the same colours, except the chorus: there primary and secondary swap"): `lightsFromSections` cuts every channel into one block per song section (`songSections`, `flows/preset-lanes.md` § Song sections), each with the light the channel has there now (colour, source, brightness; cuts, no fades). In a chorus (`isChorusSection`) primary and secondary swap colours: the colours of the last section before it that is not a chorus, so pressing it twice gives the same. Off when the score has no section markers. The Songsterr and PSARC imports do it at the end (`SongsterrImportService`, `PsarcImportService`), after the cover colours.
8. Save the song as usual. Every change goes through `projectStore.updateMeta({ lights })` → `normalizeLights`.

Field meanings and game behaviour: `formats/lighting.md`.

## Old songs

A song saved before 2026-11-13 (`color` + `color_timeline`) opens with the default lights (one block per channel); its old cues are not converted (owner: regenerate). Save it again to give the game blocks.

## Verify

- `npm run test:lights` (`tests/lights.js`: normalize, find, fade, edits, trim, remap, recolor; the numbers match the game's `Louditude.Lighting.Blocks.*`); `npm run test:song-sections` (lights from sections, the sync warp).
- 2026-11-14, packaged Windows build over CDP on Creep (Songsterr): By song sections → 8 blocks per channel, "The lights are cut at 8 sections"; primary at 40 s orange and at 70 s (chorus) white, secondary the other way round; Clear all sync points (92) moved every boundary back with the notes; a new sync point dragged 70 → 74 s moved them all on; no page errors.
- In the game: the song in `Mods/`, a stage with lamps on all three channels; each channel changes at its blocks.

## Pitfalls

> [!GOTCHA] The lane drawing and the game are two copies of the same maths (`src/utils/lights.js` ↔ `UEffectsSubsystem`). A new source, a change of the fade or the hue rule goes into both, with both tests.

- The checklist's lights step counts blocks; it refreshes when a dialog closes, not on each lane edit.
- A sync-point move takes the blocks with the notes, Clear all sync points brings them back (`flows/sync-points.md`).
- Songs imported before 2026-11-14 got one block per channel: **By song sections** gives them sections in one click (when the score has markers).
