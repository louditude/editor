---
title: Preset Lanes
type: workflow
status: stable
code:
  - src/components/lanes/LanePresets.vue
  - src/components/lanes/PresetBlockPanel.vue
  - src/components/AppContent.vue
  - src/utils/presetBlocks.js
  - src/utils/songSections.js
  - src/store/project.js
related:
  - formats/preset-chain.md
  - flows/lighting-authoring.md
  - flows/sync-points.md
last_verified: 2026-12-20 @ 3d76227 (+ uncommitted: the fixes of the bug hunt); before: 2026-11-14 @ e28d9f7 (+ uncommitted preset lanes and song sections)
---

# Preset Lanes

**When:** setting when a part switches its sound presets (clean verse, distorted chorus) on the timeline.
**Prerequisites:** a part with presets (made by an import or in the Part window, `EditInstrument.vue`); drum parts have none.

Since 2026-11-14 (owner: "on the parts' row the same sections, with the sound presets", "like the lights") every part with presets has a **Presets** lane under it in PARTS. Before, switch times were only a list of numbers per preset in the Part window (`editPart.timestamps`), which still shows them.

## Model

The song keeps `presets[].timestamps` (`formats/preset-chain.md`): each time is a switch to that preset. The lane shows blocks (`presetBlocks`, `src/utils/presetBlocks.js`): from one switch to the next, any preset's, the preset that plays; the last block runs to the end of the song. A part with presets and no switch at all is one block of its first preset (the game's rule: preset 0 at t = 0). Two switches within 1 ms are one, the later preset in the list wins. Every edit turns the blocks back into timestamps (`presetsFromBlocks`) and writes them with `projectStore.setInstrumentPresets` (`normalizePresetList`). Block colours by preset index (`PRESET_COLORS`).

## Steps

1. **Pick** a block: click it (Shift adds / removes, one part at a time). The light blocks are un-picked. A click before the first switch, Esc, a click in a light lane's gap, or a part deleted un-picks (the pick holds the part's number, which is another part's then).
2. **Move a switch**: drag a block's left edge. Snaps to the beats, the song's sections (thin lines on the lane) and the other switches (8 px); Alt turns the snap off. Kept 50 ms from its neighbours.
3. **Split**: double-click a block, or **S** / the panel's **Split** at the playhead (both halves play the same preset; give one another).
4. **Panel** under the lanes while blocks are picked (`PresetBlockPanel.vue`): the part, the block's time, the part's presets as buttons (the playing one outlined): a click gives it to every picked block. **Delete** / Backspace / the panel's **Delete** removes the picked blocks: the block before plays on over their time (a first block: the next one starts where it did); the last block left stays.
5. **By song sections** (the button in the lane head, `presetBlocksAtSections`): a switch at every section start (`songSections`, below), each keeping the preset that plays there, so every section is its own block to give a preset. Says how many switches it added.
6. Save as usual. `loudness` of each preset is measured again on save from the new zones (`formats/sngzip.md`).

## Song sections (`src/utils/songSections.js`)

`songSections(instruments)`: the score's section markers (`notes[].section`, `formats/notes-json.md`, from `masterBar.section.text`). The score marks every group of a section's first bar, so a section starts at a marked group whose group before is unmarked or has another name. A part marks only the sections it plays in (a lead that comes in at the chorus has no Intro), so the starts of all parts are merged, and starts within 0.1 s are one bar. The first section starts at 0, the last runs to the end. `isChorusSection`: "chorus" or "refrain", not "pre-chorus" / "post-chorus" (also the preview's chorus finder, `previewAudio.js`). Creep (the tab site): Intro 0, Verse 1 20.3, Chorus 61.5, Verse 2 82.5, Chorus 124.4, Bridge 145.5, Verse 3 186.7, Chorus 207.3. A song from a score without markers has no sections: the buttons are off.

## Sync points

A sync-point move takes the switches with the notes (`mapPresetTimes` with `rescaleTime`; a switch at 0 stays at 0), Clear all sync points brings them back with the notes (`unsyncMap`): `flows/sync-points.md`. The imports' own sync (the tab site bars, CDLC) does not move them: their switch times are already on the recording.

## Verify

- `npm run test:song-sections` (`tests/song-sections.js`: sections, blocks to timestamps and back, the edits, switches at sections, the sync warp and the way back).
- 2026-11-14, the packaged Windows build over CDP on Creep: four preset lanes; By song sections on Lead Guitar → 8 blocks ("7 new switches"); a click picks (panel "Lead Guitar"), S at 70 s splits, Delete merges it back; no page errors.

## Pitfalls

- The lane's blocks are worked out from the timestamps on every draw: a preset with no switch left stays in the part (unused) until it is removed in the Part window.
- Keys work while a notice is at the bottom (`.v-snackbar` is not counted as an open dialog since 2026-11-14): S right after a button that says what it did.
