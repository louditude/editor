---
title: UI Theme, Layout & Song Checklist
type: system
status: stable
code:
  - src/styles/louditude.css
  - src/plugins/vuetify.js
  - src/assets/fonts/
  - src/App.vue
  - src/components/AppHeader.vue
  - src/components/AppContent.vue
  - src/components/lanes/LaneWaveform.vue
  - src/components/lanes/LaneNotes.vue
  - src/components/lanes/LaneLyrics.vue
  - src/components/lanes/LaneLights.vue
  - src/components/lanes/LightBlockPanel.vue
  - src/components/lanes/LanePresets.vue
  - src/components/lanes/PresetBlockPanel.vue
  - src/components/lanes/SyncPointLayer.vue
  - src/components/lanes/laneCanvas.js
  - src/components/SongChecklist.vue
  - src/components/LyricsPanel.vue
  - src/components/LyricsPreview.vue
  - src/components/TabularText.vue
  - src/components/AdvancedSection.vue
  - src/components/Modals/SplitStems.vue
  - src/components/Modals/MergeTracks.vue
  - src/components/Modals/IntroModal.vue
  - src/components/Modals/QuestionDialog.vue
  - src/services/askQuestion.js
  - src/composables/useWaveform.js
  - src/constants/instrumentTypes.js
  - src/components/GuitarTuningSelector.vue
  - src/utils/partTuning.js
related:
  - architecture/process-model.md
  - flows/sync-points.md
  - flows/lighting-authoring.md
last_verified: 2026-12-24 @ d41d0f6 (+ uncommitted: sync points by the line, removed one by one, undone); before: 2026-12-22 @ d359bda (+ uncommitted: the Lyrics panel); before: 2026-12-22 @ d359bda (+ uncommitted: the song player instead of an audio element); before: 2026-12-21 @ d359bda (+ uncommitted: GitHub and Full links on the start page); before: 2026-12-19 @ 81f054d (+ uncommitted: the built-in imports are gone, importers replace them)
---

# UI Theme, Layout & Song Checklist

Since 2026-10-29 (game `T-261`, owner) the editor looks like the game: the look of the Louditude Synth VST (`../tools/keys-vst/Source/Theme.*`, itself a copy of the game's preset editor), the main screen as DAW-style track lanes, and a song checklist for beginners. Before, it was stock light Vuetify with a track list on the left.

Owner decisions (2026-10-29 Q&A): lanes like a DAW; the atmosphere of the VST; **no paint stroke** behind controls (the VST's focus stroke); **buttons in the paint colour only**; a song checklist as the guide. Not picked by the owner: how much animation (short fades and slides, ≤ 0.25 s, were the agent's choice).

## Theme

| Piece | Where | What |
|---|---|---|
| Colours, backdrop | `src/styles/louditude.css` `:root` | `--lt-paint` = the piano's paint `#820082` → `#CF0031`; page `#0E0B0A`; `--lt-room` = the VST's `DrawBackground` (warm light above, the paint colours at the sides, 25 % black), drawn by `body::before` and by the start page; cards `rgba(39,39,39,.7)` (the VST's unit, `Lin(0.02)` at 70 %) |
| Part colours | `instrumentColor(type)`, `src/constants/instrumentTypes.js` | The game's instrument colours (owner, 2026-11-02): guitar `#FD6F00`, bass `#10A5B5`, piano `#820082`, drums `#CF0031`, a type not set `#717171`. A copy of `FMusicThemeInstrumentColors` / `FMusicThemePalette` in the game's `MusicUITheme.h`: change both together. Vocals (`#D4DB07`) and ukulele have no part type in the editor |
| Fonts | `src/assets/fonts/` (OFL, `README.md` there), `@font-face` in `louditude.css` | Oswald Medium / Bold for everything, Dela Gothic One for the logo (the game's Body / Title / Display roles). Bundled, so the desktop editor needs no network (Roboto came from Google Fonts through `webfontloader`, removed) |
| Vuetify | `src/plugins/vuetify.js` | Dark theme `louditude` (`primary` = `#CF0031`), outlined fields, sliders / checkboxes / switches in `primary` |
| Buttons | `louditude.css` | A `color="primary"` button is filled with the paint gradient (hover brightens it); other buttons are text or outlined. No stroke |
| Dialogs | `louditude.css` | Dark glass (`rgba(24,21,20,.92)`, blur 18 px) over a 55 % scrim; titles uppercase. Dialogs and menus live in Vuetify's overlay container outside `.v-application`, so the font is set on `body` and `.v-overlay-container` too |
| Menus, dropdowns | `louditude.css` | `.v-list` is transparent, so a list inside a dialog sits on its glass. A list in a menu or a `v-select` (`.v-menu > .v-overlay__content > .v-list`) gets an opaque `surface-bright` and a line, since nothing else paints under it. Without that rule the text under a dropdown shows through (0.2.4, 2026-11-03) |
| Digits | `src/components/TabularText.vue` | Oswald has no tabular figures (no `tnum`; "1" is 0.38 em, "0" 0.53 em), so `font-variant-numeric` does nothing: running numbers (the transport time, the split screen's percent and time left) put each digit in a 0.54 em cell. The time used to change width between 46.5 and 59.9 px and shake the transport |
| Motion | `--lt-fast` 0.18 s, `--lt-ease`; `lt-fade-in` | Hover / active transitions, the checklist slide, lane waveforms fading in. `prefers-reduced-motion` turns them off |

## Layout

`App.vue`: `AppHeader` (sticky), then the **workspace** (only with a song open): `AppContent` and, when open, `SongChecklist` in a 300 px column (sticky); while the lyrics are edited the wider `LyricsPanel` stands in its place (since 2026-12-22, `formats/lyrics.md` § Editing). With no song the start page (`IntroModal`, a full-screen dialog over its own room backdrop) says under the logo which edition runs, "SONG EDITOR · LIGHT 0.4.0" or "· FULL" (`EDITION_NAME`, in Latin in every language; owner 2026-12-08), and shows Open / New / Import as cards (the same three in both editions since 2026-12-19) and takes a dropped `.sngzip`; under the cards a link to the source on GitHub (`SOURCE_CODE_URL` in `src/platform/edition.js`) and, in Light only, one to the free Full download (`FULL_EDITOR_URL`; owner 2026-12-21), then the licences link; any other file goes to the Import window (`architecture/importers.md`); New (here or in the header) opens the New song dialogs over it (`NewSong.vue`, `flows/new-song.md`).

`AppHeader`: logo + version, the song's title and artist (click = Song info), New, Open, Song info, Checklist (the Lights button is gone since 2026-11-13: the lights are the LIGHTS lanes; the checklist's lights step brings them into view) (toggle), **Save** (paint), the language button (`LanguageMenu`, also on the start page; `architecture/localization.md`), the website link (Light) or a debug menu (Full). When the buttons do not fit (a narrow window, a long language) they show only their icons, the label as a tooltip; Save keeps its label.

`AppContent`, top to bottom:

1. **Transport** (sticky under the header, so play and sync stay at hand while the sheet scrolls): play / pause (also **Space**, ignored while typing or with a dialog open), time `m:ss.s / length`, zoom, **Add sync** (always; without a part picked it says to pick one, `flows/sync-points.md`), **Trim end** (since 2026-11-13: cut the song at the cursor, `flows/trim-end.md`), the Audio / Part / Click volumes, and at the far right **Clear sync (n)** (only with sync points; asks first). Removed 2026-10-29 (owner): Undo / Redo (never worked, `architecture/project-store.md`), "Simplify notes" (skipped chord notes to draw faster; the notes canvas draws only the visible window with plain numbers now) and "Reload the waveform" (a workaround from before the waveform cache). Time and the play button follow the song player's events (`src/playback/songPlayer.js`) (a seek while paused, a pause from the lyrics panel), the playback loop updates them faster while playing.
2. **Lanes**: a CSS grid, a 210 px header column and the time column. Sections AUDIO (+ Add track, at most 8), PARTS (+ Import part), LYRICS (Add / Edit), LIGHTS (three lanes, one per channel, since 2026-11-13; no pencil; the header has **By song sections**). Under every part with presets a 30 px **Presets** lane (since 2026-11-14, `flows/preset-lanes.md`): its head indented with a small dot in the part's colour and a By song sections icon button; blocks tinted per preset (`PRESET_COLORS`), white outline when picked, section starts as thin lines; its panel (`PresetBlockPanel`) shows above the light panel while blocks are picked, the presets as round buttons in their colours. A lane's header shows its name (parts: type and note count) and an edit pencil; the active audio lane's tall head has **Split** (since 2026-12-06 for every track: into stems or by notes, `architecture/stem-engine.md` § Split on an audio lane; Full, Light shows the Full-only dialog) and, with 2+ tracks, **Merge tracks** and the hint "Shift + drag on the waveform…" (outlined small buttons; dialogs `SplitStems.vue` and `MergeTracks.vue` are plain Vuetify dialogs in the theme). A Shift + drag on the waveform shows the picked fragment as a band of `--lt-paint-right` at 18 % with 1 px edges, and a bar in `--lt-card-solid` with a `--lt-line-strong` border at its start (time, **Move to**, ✕; § Move a fragment of the stem engine page); a click on a lane only picks it (owner, 2026-10-29, option A): audio → the waveform moves there; part → it becomes the picked part, and a second click no longer un-picks it (sync needs a part); lyrics have nothing to pick, so a click opens the Lyrics dialog. A **double click** opens the lane's settings like its pencil (Audio track / Part). On an audio lane that is not active, double-click its name: the first click puts the waveform into that lane, where a click seeks. **Every lane shows the time window of the waveform on screen**, and one playhead runs across them (`viewStart` / `viewEnd` from the zoomview, updated once a frame on `zoomview.update` / `zoom.update` / resize).
   - The **active audio track is the Peaks waveform** (262 px with its scrollbar): one element placed into that lane's grid row (`activeAudioRow`), so switching tracks never remounts it. **Switching tracks keeps the place in the song** (owner 2026-10-29: it jumped to the start): `rerenderFull` takes the play position, the view's left edge and whether it plays (`currentPlace`) before the new waveform is built, and `restorePlace` puts them back once it is up (the zoom was already kept); a track picked while the previous one still loads takes the same place (`pendingPlace`). Opening a song starts at 0: loading picks no track first, which drops the old waveform. Its colours: light waveform, the paint for the played part, white playhead, grid and labels in white alpha, Oswald; sync points `#3EE08F`: a line and a flag at the top with the bar in dark Oswald, on the picked or pointed one a cross (`SyncPointLayer`, `flows/sync-points.md`).
   - Other audio lanes: `LaneWaveform`, min / max per pixel from the cached peaks (`getLaneWaveform` in `useWaveform.js`: the 32-sample base plus copies at 256 and 2048 samples a pixel; the coarsest copy that still has a point per pixel is read). A lane waits (a moving line) until its track is decoded.
   - Part lanes: `LaneNotes`, a small piano roll fitted to the part's pitch range (drums: one row per `DRUM_PIECES` piece, kick at the bottom), in the part's colour (Theme above): at 80 % when not picked, solid when picked. The lane's dot always has the colour (`--lane-color`, set on the lane's cells); the picked part also has a glow on the dot and a 12 % tint behind the lane. The part's notes over the waveform use the same colour at 65 %. Audio lanes keep the paint. `notesRevision` (bumped by `rerenderInstrument`) redraws them after sync moves.
   - Lyrics lanes: `LaneLyrics`, each line with a time as a block with its text. A click opens the Lyrics panel with that line; while it is open its lane is 48 px high and right under the active waveform, the blocks can be dragged, and the picked one shows its words with borders to drag (`formats/lyrics.md` § Editing).
   - Light lanes: `LaneLights`, each channel drawn per pixel as the game lights it (a canvas, three samples per pixel), the picked blocks outlined white, the head's dot = the light at the playhead; drag to make / move / resize, double click or S to split, Delete. Under the lanes `LightBlockPanel` (a `lt-panel`): the palette swatches and the picked blocks' source, option, brightness and fade (`flows/lighting-authoring.md`).
3. **Sheet**: the part's sheet images on the dark panel. Sheet v2 is white ink on transparent and is shown as is (it was inverted to black for the white page before); older sheets are inverted. The cursor is the paint at 45 %.

Extended guitar and bass counts appear beside type labels on import and beside tuning names in the part lanes and settings. The part dialog has a read-only Strings field. It filters presets to the original string count and lets the author edit the tuning of each string.

## Track waveforms: decode queue

`useWaveform.js` decodes **one file at a time** (`_buildQueue`; a decode holds the whole song as float samples, which the player keeps for the track that plays, `flows/sync-points.md` § Playback), except the waveform on screen, which starts at once (`buildWaveformData(file, { urgent: true })`, also lifting a file already waiting in the queue). The lanes ask for every track when a project opens, so all waveforms are built in the background in lane order. Results are cached per `Blob` (see `flows/sync-points.md` § Waveform cache).

## Words and dialogs

Owner, 2026-10-29: one word per thing. **Part** = a playable part for one instrument (the game says "Your Part"; the code still says instrument), **Score** = the Guitar Pro / MusicXML file a part comes from, **Track** = an audio file, **Song** = what is open (not "project"). Dialog titles: Part (was Edit Instrument), Import part, Audio track (Edit Audio), Add audio track (Import Audio), Song info (Edit Project), Lights (Edit Lighting Effects); the start page's Open song / New song.

**Questions name their answers** (owner, 2026-11-09: people could not tell what OK and Cancel meant). No browser `confirm()`: `askQuestion({ title, message, confirm, cancel })` (`src/services/askQuestion.js`) shows `QuestionDialog.vue`, mounted once in `App.vue`, and resolves `true` for the action button. `confirm` is the action in words (Start a new song, Delete part, Remove sync points), `cancel` is what the other answer leaves you with (Keep editing, Keep part, Don't import). Esc or a click outside is the `cancel` answer. The desktop app's native close question has the same kind of buttons (Close the editor / Keep editing). `alert()` stays for messages with a single button.

**Switches** (`louditude.css`, 2026-11-18, owner: "off you cannot tell on from off until you hover") look like the game's preset editor switch (`MusicUITheme` Presets|Switch): off = a grey track (`#6f6f6f`, rim `#a0a0a0`) with a small white thumb, on = the switch's colour with a full white thumb. Vuetify's own off state (surface-variant at 60 % under a surface-bright thumb) disappeared on the dark cards.

Settings most songs never need sit under a closed **Advanced** (`AdvancedSection.vue`, `v-show`, so a canvas inside stays drawable): the CDLC importer's "Cut the silence before the music" and "Start beat shift" (its `group`); Import part's "Hide dynamics marks"; "YouTube cookies" of audio from a link. The Part dialog is the exception (owner, 2026-11-18): its **Advanced** (audio track references, loudness curve, level) opens with the window (`default-open`), and its presets (timing player, preset cards, Add preset) sit in a closed **Presets** section whose toggle names them (`summary`); both start that way at every opening (`:key` on the window's opening count).

## Song checklist

`SongChecklist.vue`, open by default; the header's Checklist button toggles it and the choice is kept in `localStorage` (`louditude-editor.checklist-open`, read in a `try`: blocked storage just opens it again). The steps, their order and rules: `flows/new-song.md` § The checklist. They are read from `projectStore` every render (`revision`, bumped by `App.vue` whenever a dialog closes, covers what the store does not report reactively).

The counter counts the required items; the bar all of them. **Save song** at the bottom saves like the header's Save. Each item opens to a hint and its button; the next required step left is open until the user picks another.

## Gotchas

> [!GOTCHA] A dialog's text not in Oswald: Vuetify teleports overlays out of `.v-application`. Style overlay content through `.v-overlay-container`, not `.v-application`.

> [!GOTCHA] The lane grid places items by explicit `grid-row` (`laneRows[].row`). A new lane kind must get its row from `laneRows`, or it lands on top of another lane; the playhead layer spans `1 / span laneRowCount`.

> [!GOTCHA] Peaks' default point marker writes its label in black (`fill: '#000'`, not configurable without a custom marker): keep point labels empty on the dark waveform.

## Tests

No automated UI tests. Checked 2026-10-29 in the Light build in headless Chrome (scratch scripts, Do I Wanna Know, 7 tracks): start page, opening a project, lanes, waveform, zoom, play, Song info dialog (screenshots); switching audio lanes: waveform shown 8–18 ms after the click, the page frozen ≈ 25 ms at most after the first switch. The owner has not seen it.

Part colours, checked 2026-11-02 on the dev server in headless Chrome (Insignificant Other: guitar, bass, piano, drums), each part picked in turn: the lane's dot, its canvas pixels and the notes over the waveform read back as the colours above.

## New language dependencies (2026-11-11)

Vuetify built-in messages now include Portuguese, Japanese and Simplified Chinese (`pt`, `ja`, `zhHans`, registered as `zh-Hans`), and since 2026-11-19 Italian, Polish, Turkish, Korean and Traditional Chinese (`it`, `pl`, `tr`, `ko`, `zhHant` as `zh-Hant`), in the shared language order. Korean wraps between words (`:lang(ko) { word-break: keep-all }`, `src/styles/louditude.css`); CJK and Hangul come from the system font after Oswald. CJK glyph fallback/layout is not visually verified; styles/font files were not changed in this source-only task. See `architecture/localization.md`.
