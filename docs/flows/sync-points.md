---
title: Sync Points & Start-Beat Shift
type: workflow
status: stable
code:
  - src/components/AppContent.vue
  - src/composables/useWaveform.js
  - src/utils/timeScaling.js
  - src/utils/syncPointLimits.js
  - src/services/fit-to-recording.js
  - src/services/start-beat-shift.js
  - src/importers/SongDraftImportService.js
  - src/store/project.js
  - src/utils/songSections.js
related:
  - flows/import-psarc.md
  - formats/notes-json.md
  - formats/sngzip.md
  - testing/psarc-verify.md
last_verified: 2026-12-20 @ 2db74d5 (+ uncommitted: the public copy for GitHub); before: 2026-12-19 @ 81f054d (+ uncommitted: the built-in imports are gone, importers replace them)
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

`scaleAllInstrumentNotes` applies it to every instrument's group `time`, note `time`/`duration` (via start and end), and `measures`. `scaleBeats` applies it to every `_beats[].data` value. Both mutate in place. Manual sync (`AppContent.moveNotes`) also calls `scaleLyrics` (`src/services/LyricsService.js`), which moves only lyrics tracks with `timing: "score"`; PSARC lyrics are already in audio time and stay put (`formats/lyrics.md`). Since 2026-11-14 (owner: "if we move sync points, the light timing moves; and the preset switches") it also moves the light blocks' starts and ends (`mapLightTimes`) and every part's preset switches (`mapPresetTimes`, `projectStore.setInstrumentPresets`) with the same `rescaleTime`; a time at 0 stays at 0 (the first block, the first preset), an open end stays open. The imports' automatic sync (`fitToRecording`, Songsterr `computeSyncPoints`) does not: their switches and lights are already on the recording.

## Manual workflow (`AppContent.vue`)

1. Pick a part (its lane in PARTS) and play: the part's preview sounds with the audio, so the notes are heard against the recording. Seek to the moment a bar/note should start; **Add sync** in the transport (`placeSyncPoint`, always shown since 2026-10-29; before it appeared only with a part picked) adds a Peaks.js point `sync-<n>` (green handle and line, no label) at the current time and appends `{ start }`.
   With no part picked it adds nothing and says "Pick a part first: click it in PARTS. Sync lines its notes up with the audio, so play the song and listen to both." (owner: without the original notes there is nothing to sync by). Closer than 50 ms to another point it adds nothing and says "Sync points stay at least 50 ms apart." (§ Limits; before 2026-11-20 only a point at exactly the same time was refused, silently).
2. Drag the point. `pointMoved` finds its neighbour points (none before it: the first point, none after it: the last) and asks `syncPointDrop` (`src/utils/syncPointLimits.js`) where it lands: a drop past a neighbour goes back ("A sync point cannot move past its neighbours: it went back.", a snackbar; a bare "Wrong action" alert before 2026-10-29), a drop closer than 50 ms to a neighbour stops 50 ms from it, the first point dragged left stops where the earliest note, beat or lyric reaches 0:00 (§ Limits). The borders of the stretch are the neighbours, or `minNoteV` / `maxNoteV` (∓9999999, edge mode below) on a side without one.
3. Notes, measures and beats in both neighboring segments are rescaled; `start` is updated.
4. **Remove sync points** drops the anchors but keeps the current timing. **Clear all sync points** restores `notes ← notesOriginal` and `_beats ← _beatsOriginal`; the light blocks and the preset switches go back with the notes (`unsyncMap`: synced group `time` → `originalTime` of the part with the most groups, piecewise linear, shifted before the first and after the last group; since 2026-11-14). The confirm dialog names them.

The first point therefore shifts everything before/after it (dragged left, only as far as 0:00 for the earliest item, § Limits); each additional point divides the timeline into independently stretched segments.

## Automatic workflow (importers, `fitToRecording`)

Pure function in `src/services/fit-to-recording.js`, shared verbatim with `tools/psarc-verify` (do not fork it). Input: current `beats`, `instruments`, and `originalMeasureStarts` (true audio time of each bar: the `barStarts` of the song draft, already trimmed / shifted by the importer).

1. For bar `i` in `0 … min(importedBars, sourceBars) − 1`: add a sync point at the current bar start, then move it to `originalMeasureStarts[i]`, clamped to 50 ms inside its borders (the neighbour points, or the timeline's ends; `clampMove`, never past where it was in the other direction). Until 2026-11-20 the clamp was inclusive: a bar whose audio time equals the previous bar's (or comes before it) put its point on the neighbour and squeezed the bar before it to nothing.
2. Skip the move if any segment would be scaled by more than **3×** (**10×** in the last 8 bars). A segment squeezed to nothing counts as infinitely scaled (`calcSafeScale`; until 2026-11-20 it read as 1×, no stretch, and passed); an empty segment (the point on its border) still counts as 1×.
3. Add an end point after the last bar and move it to the source end (limit 20×) so the tail is stretched too.
4. Return `{ beats, instruments, syncPoints }`; the store adapter saves beats and sync points (`reg: null`).

## Limits (`src/utils/syncPointLimits.js`, 2026-11-20, game `T-355`)

A read-only code review found a sync point dropped exactly on its neighbour (the same pixel) accepted: the strict check let it through, and every note, beat, lyric, light block and preset switch between the two points went to one time. There is no undo, so only **Clear sync** (all sync work) got them apart. One pixel short squeezed them to a pixel (reversible by dragging back). The imports' automatic sync (`fitToRecording`, PSARC and Songsterr) could do the same. And the first point dragged left moved notes, beats and lyrics before 0:00 (lights and presets were already held at 0, `mapLightTimes` / `mapPresetTimes`).

| Rule | Where | What the author sees |
|---|---|---|
| Two points stay **50 ms** apart (`MIN_SYNC_POINT_GAP_SECONDS`): a few pixels at the usual zoom, far below a beat, so the stretch between them can always be dragged back | `syncPointDrop`, `placeSyncPoint`, `fitToRecording` (`clampMove`; the PSARC and the Songsterr import) | A drop on or near a neighbour stops 50 ms from it: "Sync points stay at least 50 ms apart." Add sync closer than 50 ms to a point adds nothing, same notice. Twin points can no longer come from a drag. |
| A drop past a neighbour is refused | `syncPointDrop` (`refused`) | As before: the point goes back, "A sync point cannot move past its neighbours: it went back." |
| The first point dragged left stops where the earliest note or score-timed lyric syllable reaches 0:00 (owner, 2026-11-20). The beat grid and empty groups (bar stops, section marks) do not hold it: the score's empty lead-in bars may go before 0:00 (owner, the same day: "the first bar can be moved out"; the game leaves those bars out and counts in to the first bar that starts at 0:00 or holds a note, `../Docs/Systems/PlaybackAndHighway.md`). Everything before the first point shifts with it (edge mode), so the stop is `oldStart − earliest`. Items after it stretch between the new place and the next point and stay after it, so they never limit it | `earliestMovedTime`, `syncPointDrop` (`stop: "zero"`) | The point stops there on release: "The first sync point stops here: any further left, a note or lyric would go before 0:00." |
| Items already before 0:00 (older edits) do not hold the point (one such item would lock it for good) and are not squeezed or moved, in the editor or in the game (owner) | `earliestMovedTime` leaves them out | The save counts the notes and syllables among them (any lyrics timing; beats before 0:00 are counted but not warned about) and still saves: "3 notes or lyric syllables are before 0:00, where the audio starts. Drag the first sync point right to bring them back." (`itemsBeforeZero`, `beforeZeroWarnings`, `flows/export.md`) |

The stop applies when the point is released: Peaks.js has no drag bound for one point (its `dragBoundFunc` is internal to the points layer), so the marker follows the mouse and snaps back to the limit on release. A point of an older project already closer than 50 ms to a neighbour stays where it is when dragged towards it, and moves freely away from it. A time up to 1 ms before 0:00 counts as 0:00 (`BEFORE_ZERO_TOLERANCE_SECONDS`, rounding).

Not chosen for items before 0:00 (owner, 2026-11-20): squeezing them into the start (dragged right again they stay squeezed), and moving them to 0:00 in the game at load (piles them into one moment, in the count-in before the music).

> [!GOTCHA] Until the evening of 2026-11-20 beats counted for the 0:00 stop. A score's beat grid usually starts at 0:00 (its first bar at 0 s), so the first point never went left of where it was added, and a score with a longer lead-in than the recording could not be shifted earlier at all. Now only notes and score-timed lyrics hold it (`tests/sync-point-limits.js` § Empty lead-in bars).

Tests: `npm run test:sync-points` (`tests/sync-point-limits.js`): the gap on both sides, refusal past a neighbour, the first point's 0:00 stop with notes and score lyrics (audio lyrics do not move; the beat grid and bar stops do not hold it: two empty lead-in bars go before 0:00 and are not warned about), items before 0:00 left alone and counted, a drop on a neighbour leaving the notes between apart and reversible, and the PSARC auto-sync with two bars on one audio time, a bar going back and a bar 10 ms after the previous one.

## Start-beat shift (`src/services/start-beat-shift.js`)

Some charts put bar lines a whole beat off the real downbeat; notes are still at the right audio time, but bars, metronome accents and the partitura are wrong. Fingerprint: the first (count-in) bar is **squeezed**.

| Function | Purpose |
|---|---|
| `detectStartBeatShiftFromStarts(starts)` | `ratio = firstBarDuration / median(bar 2–33 durations)`; `squeezed` when `ratio < 0.9`. Needs ≥ 5 starts. |
| `guessStartBeatShiftFromStarts(starts, firstNoteTime, 4)` | Beat phase of the first note inside its bar, rounded — a suggestion only (wrong for pickup starts). |
| `shiftSongEbeats(ebeats, n)` | Rotate which ebeats are bar starts (`Measure ≥ 0`) by `n` beats; bar lengths kept; the first `n` orphan beats become non-bar beats. |

The integer is not recoverable from the file, so it is a human decision: the importer's field **Start beat shift** or its question "Start bar is shifted". The same shift must be applied to the GP5 conversion and to the sync grid — see `flows/import-psarc.md`.

## Verify

- Metronome accents fall on the downbeats; the cursor on the sheet reaches each bar line as the audio does.

## Playback: metronome and part preview

While the song plays (`AppContent.initWatchLoop`, a 30 ms loop), the metronome (`useMetronome`) and the selected part's preview (`usePiano`: sines, the synthesized kit for drums) are scheduled up to 150 ms ahead on their Web Audio clock (`createSongScheduler`, `src/utils/playbackScheduler.js`): each sound at the context time that leaves the speakers together with its song time (`getOutputTimestamp`, so the two output paths' latencies cancel out). A sound found more than 50 ms late (the page stalled) is skipped. A pause or a seek (the element's `pause` / `seeking` events) silences what is already scheduled.

Measured 2026-10-23 on Windows (loopback recording of a click track against the metronome, Guns For Hands): **+72 ms late, 56–90 ms, before; +1.4 ms, spread 0.4 ms, after**; the drum preview against the kicks −1.4 ms, spread 1.5 ms. Before, a 30 ms timer played a sound once the song had passed it (0–30 ms late plus timer jitter) and on top of that the Web Audio output latency, while the waveform showed everything on the beat. Test: `tests/playback-scheduler.js`.

> [!GOTCHA] Sync points moved by ear against the metronome before 2026-10-23 may sit early (to meet the late clicks); the waveform was always right. Check such projects against the waveform peaks.
- For PSARC: `node tools/psarc-verify/verify.mjs` → the "sync (abs)" metric ≈ 0 ms.

## Waveform view and note overlay

The waveform (`createWaveform` in `src/composables/useWaveform.js`) is a Peaks.js zoomview plus its built-in scrollbar; the notes of the selected instrument and the beat lines (`AppContent.drawBeatsOnCanvas`, the first beat of each group darker) are drawn by `AppContent.drawNotesOnCanvas` on a separate canvas on top, mapped with the zoomview's visible time range. Only the sync points are Peaks points (they are dragged); until 2026-10-29 every beat was a Peaks point marker too, hundreds per song rebuilt on every track switch. Since 2026-10-29 it sits in the active audio track's lane, and every other lane follows its visible window (`architecture/ui-theme.md`). Peaks.js sizes its Konva stages once at init, so `AppContent.attachWaveformResizeObserver` watches `waveformWrapper` with a `ResizeObserver` and, once per animation frame, calls `fitToContainer()` on the zoomview and the scrollbar, then redraws the notes. The zoom (auto or seconds) is kept across a resize.

`createWaveform` waits (up to 3 s) for its container to have a size before `Peaks.init`, which refuses a hidden container; a newer `createWaveform` or a `destroyWaveform` drops a waveform still waiting. Each track switch reuses one `AudioContext` (`sharedAudioContext`); a new one per switch piled up until the browser's limit.

**Waveform cache (2026-10-29).** Peaks no longer decodes the audio itself: `buildWaveformData` decodes the file once and builds its peaks (8-bit, `BASE_SCALE` 32 samples a pixel, the finest zoom) in waveform-data's worker, and keeps the binary data per audio `Blob` in a `WeakMap`; `Peaks.init` gets it as `waveformData.arraybuffer`. Once the first waveform shows, `prefetchWaveforms` builds the other tracks' waveforms one at a time in the background. A replaced file (stems applied, a track edited) is a new `Blob` and is built again; a failed build is not cached. The zoom warm-up (up to 32 synchronous `setZoom` calls after every init, ≈ 120 ms of frozen UI) is gone: measured zoom changes cost the same without it. Measured on Do I Wanna Know (7 tracks, 4:30, Light build, headless Chrome, part selected): switching tracks showed the new waveform after 650–1230 ms with the page frozen 150–300 ms; now 47–72 ms and ≈ 25 ms. When the sync points are cleared outside the view (lyrics from the score, Import part), `AppContent` redraws the markers (`syncPointCount` watcher): the stale ones made the next **Add Sync** fail with Peaks' "duplicate id" until a reload (before 2026-10-23).

## Pitfalls

> [!GOTCHA] There is no undo (removed 2026-10-29; it never worked). A bad drag is fixed by dragging back (since 2026-11-20 a drop can no longer put everything between two points on one time, § Limits), or by **Clear sync (n)**: at the right end of the transport, away from Add sync, shown only with sync points, and it asks first ("Clear all sync points? … This cannot be undone.", Keep them / Clear sync).

> [!GOTCHA] **Clear all sync points** restores notes and beats but not `instrument.measures`, which stay at their synced values.

> [!GOTCHA] Importing another instrument while sync points exist forces a reset (confirm dialog) because `addInstrument` clears the anchors without undoing the stretch.
