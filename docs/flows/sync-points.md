---
title: Sync Points & Start-Beat Shift
type: workflow
status: stable
code:
  - src/components/AppContent.vue
  - src/components/lanes/SyncPointLayer.vue
  - src/services/SyncPointService.js
  - src/utils/syncPoints.js
  - src/composables/useWaveform.js
  - src/composables/useMetronome.js
  - src/composables/usePiano.js
  - src/playback/
  - src/utils/playbackScheduler.js
  - src/utils/timeScaling.js
  - src/utils/syncPointLimits.js
  - src/services/fit-to-recording.js
  - src/services/start-beat-shift.js
  - src/import/downbeat.js
  - the downbeat tool/
  - src/importers/SongDraftImportService.js
  - src/store/project.js
  - src/utils/songSections.js
related:
 
  - formats/notes-json.md
  - formats/sngzip.md
 
last_verified: 2026-12-24 @ d41d0f6 (+ uncommitted: sync points by the line, removed one by one, undone); before: 2026-12-24 @ d41d0f6 (+ uncommitted: the importer finds the downbeat); before: 2026-12-22 @ d359bda (+ uncommitted: the playback speed); before: 2026-12-22 @ d359bda (+ uncommitted: the song, the clicks and the notes on one clock, a new preview sound); before: 2026-12-20 @ 2db74d5 (+ uncommitted: the public copy for GitHub); before: 2026-12-19 @ 81f054d (+ uncommitted: the built-in imports are gone, importers replace them)
---

# Sync Points & Start-Beat Shift

Imported notes are timed by the score's tempo map; the audio rarely matches it exactly. **Sync points** are anchors on the waveform: moving one stretches all note times, note durations, measures and beats between its neighbors so the notation lands on the audio. An importer that knows the time of every bar (CDLC) places them automatically; manual projects place them by hand.

**When:** notes drift from the audio (manual imports), or after an import to fine-tune.

## Core math (`src/utils/timeScaling.js`)

`rescaleTime(value, { leftBorder, rightBorder, oldStart, newStart })`:

- `value == oldStart` → `newStart`.
- Outside `(leftBorder, rightBorder)` → unchanged.
- In `[leftBorder, oldStart)` → linearly mapped to `[leftBorder, newStart)`; in `(oldStart, rightBorder]` → to `(newStart, rightBorder]`.
- Edge mode: when a border equals the global min/max note time, that side is shifted instead of stretched.

`scaleAllInstrumentNotes` applies it to every instrument's group `time`, note `time`/`duration` (via start and end), and `measures`. `scaleBeats` applies it to every `_beats[].data` value. Both mutate in place. Manual sync (`SyncPointService.moveSong`) also calls `scaleLyrics` (`src/services/LyricsService.js`), which moves only lyrics tracks with `timing: "score"`; CDLC lyrics are already in audio time and stay put (`formats/lyrics.md`). Since 2026-11-14 (owner: "if we move sync points, the light timing moves; and the preset switches") it also moves the light blocks' starts and ends (`mapLightTimes`) and every part's preset switches (`mapPresetTimes`, `projectStore.setInstrumentPresets`) with the same `rescaleTime`; a time at 0 stays at 0 (the first block, the first preset), an open end stays open. The imports' automatic sync (`fitToRecording`, the tab site `computeSyncPoints`) does not: their switches and lights are already on the recording.

## Manual workflow (`SyncPointLayer.vue`, `SyncPointService.js`)

Since 2026-12-24 (game `T-496`; a player: "I can't move it after putting it, and to remove one I need to remove all of them"). Before, a point was a Peaks.js marker that could be dragged only by its 10 × 20 px handle in the middle, one point could not be removed, and nothing could be undone.

1. Pick a part (its lane in PARTS) and play: the part's preview sounds with the audio, so the notes are heard against the recording. Stop where they drift apart.
2. Put the beat on its hit, either way:
   - **Drag a beat line** on the waveform, anywhere on its height (`addSyncPoint(from, to)`): the beat gets a sync point and lands where it is dropped, in one step.
   - **Add sync** in the transport (`placeSyncPoint`) puts a point on the beat **nearest to the playhead** (`syncPointTarget`) and picks it; then drag it. Nothing moves until then. If the beat has a point already, that one is picked: "This beat already has a sync point." Without a part picked it says "Pick a part first…" (owner, 2026-10-29: without the notes there is nothing to sync by).
3. While the mouse holds a point or a beat, the notes, the beats and the part lanes are drawn where they would land (`syncDrag`, `movedSyncTime`); the song itself changes on release (`moveSyncPoint`). The waveform does not follow the playhead meanwhile. **Esc** lets go without a change. The limits hold during the drag (§ Limits).
4. **Take one away:** pick it (a click) and press **Delete**, or the cross on its flag, or a right click → Remove this sync point. The notes between its neighbours go where they would be if the point had never been there (§ One point less).
5. **Clear sync (n)** in the transport takes all away (it asks first): `notes ← notesOriginal`, `_beats ← _beatsOriginal`, the bars' starts (`measures`) through the same map; the light blocks and the preset switches go back with the notes (`unsyncMap`: synced group `time` → `originalTime` of the part with the most groups, piecewise linear, shifted before the first and after the last group).
6. **Ctrl+Z** (Cmd+Z) takes back the last of these changes (§ Undo).

The first point shifts everything before and after it (dragged left, only as far as 0:00 for the earliest item, § Limits); each further point divides the timeline into segments stretched on their own.

**What the mouse grabs.** A point: its flag, or within 7 px of its line (less when points stand close). A beat line: within 4 px, only with a part picked, the lyrics panel closed and the neighbour beats at least 14 px away, so a waveform zoomed out can still be clicked. Under the mouse the line turns green with two arrows, the cursor is `ew-resize` and the tooltip says what to do. A press that does not move 3 px is a click: the playhead goes there, a point is picked. Everything else on the waveform is as before: click = seek, drag = scroll, Shift + drag = a fragment. The layer listens on `.waveform-main` in the capture phase and stops only the presses it takes.

**The flag** names the beat the point sits on: `12` is the first beat of bar 12, `12.3` its third beat (`syncPointLabel`; an older point between two beats shows its bar). Points closer than 34 px show no number.

### One point less

`removeSyncPoint` moves the point to where its neighbours alone put its beat, then drops it; the ordinary stretch between the neighbours takes the notes along. The place comes from the score: `scoreTimePairs` gives (time now, time in the score) for every beat, `timeWithoutPoint` interpolates the point's score time between the two neighbours. The first or last point has one neighbour: the distance to it becomes the score's. The only point: its score time, so the song is back at the score. A song without original beats uses the notes' `originalTime`.

### Undo

`SyncPointService` keeps a step for each add, move, removal and Clear sync (up to 200, `projectStore._syncUndo`, never saved). A step runs the change **backwards** and does not put back a copy of the song, so what was edited since stays. Light blocks, preset switches and score-timed lyrics come back exactly as they were if nobody touched them since; edited ones keep the edit and move back with the notes. Clear sync keeps the notes as they were.

- Ctrl+Z takes the newest of the sync changes and the fragment moves (`projectStore.newestUndo`); the lyrics panel's own steps go first while it is open.
- The steps are dropped when the notes change under them: a part added, the end trimmed, another song. A step whose points are not the ones on screen does nothing.
- No redo.

## Automatic workflow (importers, `fitToRecording`)

Pure function in `src/services/fit-to-recording.js`, shared verbatim with the CDLC verification tool (do not fork it). Input: current `beats`, `instruments`, and `originalMeasureStarts` (true audio time of each bar: the `barStarts` of the song draft, already trimmed / shifted by the importer).

1. For bar `i` in `0 … min(importedBars, sourceBars) − 1`: add a sync point at the current bar start, then move it to `originalMeasureStarts[i]`, clamped to 50 ms inside its borders (the neighbour points, or the timeline's ends; `clampMove`, never past where it was in the other direction). Until 2026-11-20 the clamp was inclusive: a bar whose audio time equals the previous bar's (or comes before it) put its point on the neighbour and squeezed the bar before it to nothing.
2. Skip the move if any segment would be scaled by more than **3×** (**10×** in the last 8 bars). A segment squeezed to nothing counts as infinitely scaled (`calcSafeScale`; until 2026-11-20 it read as 1×, no stretch, and passed); an empty segment (the point on its border) still counts as 1×.
3. Add an end point after the last bar and move it to the source end (limit 20×) so the tail is stretched too.
4. Return `{ beats, instruments, syncPoints }`; the store adapter saves beats and sync points (`reg: null`).

## Limits (`src/utils/syncPointLimits.js`, 2026-11-20, game `T-355`)

A read-only code review found a sync point dropped exactly on its neighbour (the same pixel) accepted: the strict check let it through, and every note, beat, lyric, light block and preset switch between the two points went to one time. There was no undo then, so only **Clear sync** (all sync work) got them apart. One pixel short squeezed them to a pixel (reversible by dragging back). The imports' automatic sync (`fitToRecording`, CDLC and the tab site) could do the same. And the first point dragged left moved notes, beats and lyrics before 0:00 (lights and presets were already held at 0, `mapLightTimes` / `mapPresetTimes`).

| Rule | Where | What the author sees |
|---|---|---|
| Two points stay **50 ms** apart (`MIN_SYNC_POINT_GAP_SECONDS`): a few pixels at the usual zoom, far below a beat, so the stretch between them can always be dragged back | `syncPointDrop`, `addSyncPoint`, `fitToRecording` (`clampMove`; the CDLC and the the tab site import) | A drag onto a neighbour, or past it, stops 50 ms from it: "Sync points stay at least 50 ms apart." on release. Add sync on a beat closer than 50 ms to a point adds nothing and picks that point. Twin points can no longer come from a drag. |
| The first point dragged left stops where the earliest note or score-timed lyric syllable reaches 0:00 (owner, 2026-11-20). The beat grid and empty groups (bar stops, section marks) do not hold it: the score's empty lead-in bars may go before 0:00 (owner, the same day: "the first bar can be moved out"; the game leaves those bars out and counts in to the first bar that starts at 0:00 or holds a note, `../Docs/Systems/PlaybackAndHighway.md`). Everything before the first point shifts with it (edge mode), so the stop is `oldStart − earliest`. Items after it stretch between the new place and the next point and stay after it, so they never limit it | `earliestMovedTime`, `syncPointDrop` (`stop: "zero"`) | The point stops there: "The first sync point stops here: any further left, a note or lyric would go before 0:00." |
| Items already before 0:00 (older edits) do not hold the point (one such item would lock it for good) and are not squeezed or moved, in the editor or in the game (owner) | `earliestMovedTime` leaves them out | The save counts the notes and syllables among them (any lyrics timing; beats before 0:00 are counted but not warned about) and still saves: "3 notes or lyric syllables are before 0:00, where the audio starts. Drag the first sync point right to bring them back." (`itemsBeforeZero`, `beforeZeroWarnings`, `flows/export.md`) |

The stops hold while the mouse drags (until 2026-12-24 only on release, and a drop past a neighbour put the point back). A point of an older project already closer than 50 ms to a neighbour stays where it is when dragged towards it, and moves freely away from it. A time up to 1 ms before 0:00 counts as 0:00 (`BEFORE_ZERO_TOLERANCE_SECONDS`, rounding).

Not chosen for items before 0:00 (owner, 2026-11-20): squeezing them into the start (dragged right again they stay squeezed), and moving them to 0:00 in the game at load (piles them into one moment, in the count-in before the music).

> [!GOTCHA] Until the evening of 2026-11-20 beats counted for the 0:00 stop. A score's beat grid usually starts at 0:00 (its first bar at 0 s), so the first point never went left of where it was added, and a score with a longer lead-in than the recording could not be shifted earlier at all. Now only notes and score-timed lyrics hold it (`tests/sync-point-limits.js` § Empty lead-in bars).

Tests: `npm run test:sync-points`. `tests/sync-points.js`: the nearest beat, the names, adding, dragging a beat, removing each point = the song without it, Clear, undo of each, edits in between, dropped steps. `tests/sync-point-limits.js`: the gap on both sides, the same stop past a neighbour, the first point's 0:00 stop with notes and score lyrics (audio lyrics do not move; the beat grid and bar stops do not hold it: two empty lead-in bars go before 0:00 and are not warned about), items before 0:00 left alone and counted, a drop on a neighbour leaving the notes between apart and reversible, and the CDLC auto-sync with two bars on one audio time, a bar going back and a bar 10 ms after the previous one.

## Start-beat shift (`src/services/downbeat.js`, `src/services/start-beat-shift.js`)

Some charts put bar lines whole beats off the real downbeat; notes are still at the right audio time, but bars, metronome accents and the partitura are wrong. The file does not say so, the recording and the notes do. Only the CDLC importer uses this (game ADR 0161).

**`findDownbeat(sound, ebeats, parts)`** → `{ beats, share }`: move the bar lines `beats` later (0–3), and how sure it is (0–1). More than `SURE` (0.9): the importer turns the grid without asking and says so. Less: the author listens to 15 seconds with a metronome, one version per beat of the bar, `beats` chosen already ( step 4). `null` when it cannot judge: not 4/4, too short, no notes, no sound; then the older rule below decides whether to ask. Official songs are not judged at all: their bars are right.

**First: do the notes keep to the beats at all?** `beatsFit(ebeats, parts)` → 0 … 1. In a real chart the notes stand on halves, thirds or quarters of a beat; in some custom ones they fall anywhere: no beat map was ever made (Arctic Monkeys – 2013: a metronome of exactly 120 under a song of about 157), or the notes are out of time (Twenty One Pilots – My Blood). Below `FITS` (0.4) no version of the metronome can be right, so there is nothing to choose: the importer warns and offers to import as it is or to cancel. In groups of 60 notes, so a chart that drifts slowly still counts; fewer than 40 notes are not judged.

- **Per beat, 44 numbers:** how much starts on the beat and half a beat later in 8 bands (30 Hz – 11 kHz), the level in those bands, how much the harmony and the bass change against 1, 2 and 4 beats before, and 7 numbers each for the guitars and the basses of the chart (notes, chords, changes, long notes, rests).
- **Per song:** each number against the song's own mean and spread, then averaged for each beat of the bar: 4 × 44.
- **Model:** linear, 176 weights (`src/import/downbeat-model.js`), a softmax over the four ways to read the bar. Trained by `the downbeat tool` on official songs, whose grid is taken as right; the repository holds only the weights.
- **Cost:** about 1.2 s for a song of 4:44, in the importer's worker. The recording is decoded once, for this and for the silence.

Measured on the owner's library, 2026-12-24:

| Songs | Result |
|---|---|
| 962 official in 4/4, tried by a model that has not seen them (5 folds by song) | 98.6 % right; above 0.9 for 92.0 % of them, 1 of those wrong (Dr. Feelgood) |
| 179 custom in 4/4 | 116 surely right as written, 29 surely to turn, 26 to ask about (and 6 of the 13 not in 4/4, by the older rule), 8 with beats that do not fit |
| `beatsFit` on all 192 custom | 8 between 0.10 and 0.31, the next at 0.46. In none of the 8 do the beats stand on what is heard in the recording. Before the check all 8 were asked about |
| The same 179 by the squeezed first bar alone (the rule before) | asked about 53, 35 of them fine as written; missed 18 of the 29 |

The owner compared clips of 7 custom songs before and after the turn: the predicted beat was the one heard, and all were right after it.

> [!GOTCHA] One turn for the whole song. A chart whose downbeat changes on the way (a bar of 2/4 left out) stays wrong after that place; about 20 of the custom songs look so. Game `T-493`.

> [!GOTCHA] The numbers of `describeBar` and the weights belong together: after any change to them collect and train again ().

**The older rule.** Fingerprint: the first (count-in) bar is **squeezed**.

| Function | Purpose |
|---|---|
| `detectStartBeatShiftFromStarts(starts)` | `ratio = firstBarDuration / median(bar 2–33 durations)`; `squeezed` when `ratio < 0.9`. Needs ≥ 5 starts. |
| `guessStartBeatShiftFromStarts(starts, firstNoteTime, 4)` | Beat phase of the first note inside its bar, rounded — a suggestion only (wrong for pickup starts). |
| `shiftSongEbeats(ebeats, n)` | Rotate which ebeats are bar starts (`Measure ≥ 0`) by `n` beats; bar lengths kept; the first `n` orphan beats become non-bar beats. |

The importer's list **Start beat shift** (Auto, 0 … 7) overrules all of it. The same shift must be applied to the GP5 conversion and to the sync grid — see.

## Verify

- Metronome accents fall on the downbeats; the cursor on the sheet reaches each bar line as the audio does.

## Playback: metronome and part preview

The song, the metronome and the selected part's preview play on **one clock**: one `AudioContext` at 48 kHz, owned by `songPlayer` (`src/playback/songPlayer.js`). The active track is decoded once and its samples play from an `AudioBuffer`, started at a whole sample; `songPlayer.timeline()` says at which context time which song time sounds. The metronome (`useMetronome`) and the preview (`usePiano`) are scheduled on that same timeline up to 1.5 s ahead (`createSongScheduler`, `src/utils/playbackScheduler.js`), so nothing is estimated and a busy page cannot move a sound. `AppContent.initWatchLoop` (30 ms) only hands over the next sounds. A pause or a seek silences what is scheduled; moved notes or beats (a sync point dropped while playing) replace it at the next step, a note already sounding goes on from its middle.

- **Speed** (`songPlayer.setRate`, since 2026-12-22, only the Lyrics panel uses it): the samples play slower and lower, like a tape. The timeline carries the `rate`: clicks and notes come at their song times, the preview's notes get longer and lower by the same amount, so they stay in tune with the song. Another speed while playing is a new timeline from the same place, without a pause or seek event.
- The waveform on screen, the sound, the clicks and the notes come from the same decoded samples. Peaks.js gets the player as its `player` option (`songPlayer.peaksAdapter()`); there is no `<audio>` element. The place shown is what leaves the speakers (`heardContextTime`).
- Play starts 60 ms after the button. A track still being decoded (its waveform may be cached and up already) starts when its samples are there.
- **Another track while the song plays:** the old one sounds on until the new one is decoded, then the new one takes over in the same place with a 4 ms crossfade. The clock goes on, so the clicks and notes do too; Pause works meanwhile. Several switches in one frame build only the last one (`waveformTurn`).
- Decoded tracks are kept for switching back, up to about ten minutes of stereo (230 MB); the track that plays is always kept.

**Why not an `<audio>` element** (until 2026-12-22): after a seek it plays a compressed file from another place than its `currentTime` says, a different amount for each place, and right only from 0:00. Measured 2026-12-22 on the editor's own output (tab capture, click against the song, Play from 0:00 / 5.23 / 17.9 / 30.4 s):

| Song | Before | After |
|---|---|---|
| Test song, Ogg from the editor | +0.3 / −170 / +22 / +22 ms, +56 ms after sync point drags | within ±0.2 ms everywhere, during and after the drags too |
| Test song, VBR MP3 | +0.5 / −23 / −116 / +1 ms, −22 ms after the drags | within ±0.2 ms |
| Creep | +0.8 / −63 / +22 / +22 ms | +0.2 to +0.7 ms (means) |
| Don't Look Back in Anger, 17.9 and 30.4 s | +23 ms | +0.4 ms |

Three track switches while playing: every click there, +0.1 ms. The measurement ends inside Chromium; the speakers add the same delay to all three. Tests: `tests/song-player.js`, `tests/playback-scheduler.js`.

> [!GOTCHA] **Sync points set by ear before 2026-12-22 may be off** by the seek's error of that moment (tens of ms, either way), those before 2026-10-23 also early to meet the late clicks. The waveform was always right: check such projects against its peaks.

### What the preview plays

`buildPreviewSounds` (`src/playback/notePhrases.js`) turns a part's notes into sounds with the game's rules (`SongDataParser.cpp`), so the ear hears what the highway shows. Notes on one string that need no new pick are one phrase: the string rings on and its pitch moves.

| Written | Heard |
|---|---|
| Slide to the next note (`slide`, `slideOutType` 2 or none) | The first note holds, glides in its last half (at most 0.3 s) and arrives with the next note, which is not picked. `slidePosition` is not read: it is 0 in most songs, and the old preview played those slides backwards |
| Shift slide (`slideOutType` 1) | The same glide, the landing is picked |
| Slide off (`unpitchUp` / `unpitchDown`, `slideOutType` 3–6) | 12 frets that way (not past the nut or fret 24), or to a close next note that way, fading out |
| Slide in (`slideInType`) | From three frets away in 0.12 s |
| Hammer-on, pull-off (`hopo` right after `hopo`, same string, gap up to 0.15 s) | The pitch steps, no pick |
| `bendValues` | The curve from 0 to its first point, the last step held; a written jump takes 40 ms |
| Vibrato, tremolo picking, palm mute, dead note, harmonics | Each sounds; the old preview had none of them |

The sound is made in the editor, no samples: a plucked string (`stringVoice.js`, guitar and bass), a simple piano (`pianoVoice.js`), the synthesized kit for drums (`utils/drumVoice.js`). `noteVoices.js` renders each note once (about 4 to 6 ms per second of sound) and keeps it. A note of a chord is softer than one alone. It is a clean, plain sound for checking pitch and time, not the part's preset. Tests: `tests/note-phrases.js`, `tests/string-voice.js` (pitch in cents over slides and bends, loudness, sustain).
- For CDLC: `node the CDLC verification tool/verify.mjs` → the "sync (abs)" metric ≈ 0 ms.

## Waveform view and note overlay

The waveform (`createWaveform` in `src/composables/useWaveform.js`) is a Peaks.js zoomview plus its built-in scrollbar; the notes of the selected instrument and the beat lines (`AppContent.drawBeatsOnCanvas`, the first beat of each bar brighter since 2026-12-24) are drawn by `AppContent.drawNotesOnCanvas` on a separate canvas on top, mapped with the zoomview's visible time range. The sync points are drawn and dragged by `SyncPointLayer` over it (Peaks points until 2026-12-24); until 2026-10-29 every beat was a Peaks point marker too, hundreds per song rebuilt on every track switch. Since 2026-10-29 it sits in the active audio track's lane, and every other lane follows its visible window (`architecture/ui-theme.md`). Peaks.js sizes its Konva stages once at init, so `AppContent.attachWaveformResizeObserver` watches `waveformWrapper` with a `ResizeObserver` and, once per animation frame, calls `fitToContainer()` on the zoomview and the scrollbar, then redraws the notes. The zoom (auto or seconds) is kept across a resize.

`createWaveform` waits (up to 3 s) for its container to have a size before `Peaks.init`, which refuses a hidden container; a newer `createWaveform` or a `destroyWaveform` drops a waveform still waiting. Every decode goes through the player's one `AudioContext` (`songPlayer.decode`), so a track on screen is decoded once for its waveform and its sound.

**Waveform cache (2026-10-29).** Peaks no longer decodes the audio itself: `buildWaveformData` decodes the file once and builds its peaks (8-bit, `BASE_SCALE` 32 samples a pixel, the finest zoom) in waveform-data's worker, and keeps the binary data per audio `Blob` in a `WeakMap`; `Peaks.init` gets it as `waveformData.arraybuffer`. Once the first waveform shows, `prefetchWaveforms` builds the other tracks' waveforms one at a time in the background. A replaced file (stems applied, a track edited) is a new `Blob` and is built again; a failed build is not cached. The zoom warm-up (up to 32 synchronous `setZoom` calls after every init, ≈ 120 ms of frozen UI) is gone: measured zoom changes cost the same without it. Measured on Do I Wanna Know (7 tracks, 4:30, Light build, headless Chrome, part selected): switching tracks showed the new waveform after 650–1230 ms with the page frozen 150–300 ms; now 47–72 ms and ≈ 25 ms. When the sync points are cleared outside the view (lyrics from the score, Import part), `AppContent` redraws the notes (`syncPointCount` watcher).

## Pitfalls

> [!GOTCHA] Importing another instrument while sync points exist forces a reset (confirm dialog) because `addInstrument` clears the anchors without undoing the stretch.
