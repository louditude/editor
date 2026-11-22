// Sync point limits (src/utils/syncPointLimits.js, game T-355): the minimum gap between two points, the first point
// stopping where the earliest note or lyric reaches 0:00 (empty lead-in bars may go before it), the save's count of
// items before 0:00, and the same
// gap in the PSARC import's automatic sync (src/services/psarc-sync-points.js). docs/flows/sync-points.md § Limits.
// Run: npm run test:sync-points (plain Node, no fixtures)
import assert from "node:assert/strict";
import {
  BEFORE_ZERO_TOLERANCE_SECONDS,
  MIN_SYNC_POINT_GAP_SECONDS,
  beforeZeroWarnings,
  earliestMovedTime,
  itemsBeforeZero,
  syncPointDrop,
} from "../src/utils/syncPointLimits.js";
import { rescaleTime, scaleAllInstrumentNotes, scaleBeats } from "../src/utils/timeScaling.js";
import { scaleLyrics } from "../src/services/LyricsService.js";
import { applyPsarcSyncPoints } from "../src/services/psarc-sync-points.js";

const GAP = MIN_SYNC_POINT_GAP_SECONDS;
const near = (actual, expected, message, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${message}: ${actual} is not ${expected}`);

// AppContent's borders when a side has no neighbour (edge mode of timeScaling: that side shifts, not stretches).
const MIN_NOTE_V = -9999999;
const MAX_NOTE_V = 9999999;

/** A part with a note on every half second from `from` to `to`, plus a bar stop at `from`. */
const part = (from, to) => {
  const notes = [{ time: from, g: [], cursorOnly: true, duration: 1 }];
  for (let time = from; time <= to + 1e-9; time += 0.5) notes.push({ time, g: [{ time, duration: 0.25 }] });
  return { notes, measures: [from] };
};
/** Bars of four beats, `length` seconds each. */
const bars = (from, count, length = 2) =>
  Array.from({ length: count }, (_, bar) => ({ data: [0, 1, 2, 3].map((beat) => from + bar * length + (beat * length) / 4) }));
const scoreLyrics = (times) => ({ tracks: [{ timing: "score", lines: [{ syllables: times.map((time) => ({ time, duration: 0.2 })) }] }] });

/** What AppContent.pointMoved does with a drop: the limits, then the same rescaling of every item. */
function dragPoint(song, points, index, dropped) {
  const oldStart = points[index];
  let left = null;
  let right = null;
  points.forEach((start, other) => {
    if (other === index) return;
    if (start < oldStart && (left === null || start > left)) left = start;
    if (start > oldStart && (right === null || start < right)) right = start;
  });
  const drop = syncPointDrop(dropped, { oldStart, left, right, earliest: left === null ? earliestMovedTime(song) : null });
  if (!drop.refused && Math.abs(drop.time - oldStart) > 1e-9) {
    const borders = { leftBorder: left ?? MIN_NOTE_V, rightBorder: right ?? MAX_NOTE_V, oldStart, newStart: drop.time };
    scaleAllInstrumentNotes(song.instruments, borders, MIN_NOTE_V, MAX_NOTE_V);
    scaleBeats(song.beats, borders, MIN_NOTE_V, MAX_NOTE_V);
    scaleLyrics(song.lyrics, borders, MIN_NOTE_V, MAX_NOTE_V);
    points[index] = drop.time;
  }
  return drop;
}

const noteTimes = (song) => song.instruments[0].notes.filter((group) => group.g.length).map((group) => group.g[0].time);
const increasing = (times) => times.every((time, index) => index === 0 || time > times[index - 1]);

// ---- The gap between two points ----
{
  // On the neighbour: stops a gap after it (it collapsed everything between onto one time before).
  assert.deepEqual(syncPointDrop(10, { oldStart: 20, left: 10, right: 30 }), { time: 10 + GAP, refused: false, stop: "gap" });
  assert.deepEqual(syncPointDrop(30, { oldStart: 20, left: 10, right: 30 }), { time: 30 - GAP, refused: false, stop: "gap" });
  // Inside the gap, on either side.
  assert.equal(syncPointDrop(10.01, { oldStart: 20, left: 10, right: 30 }).time, 10 + GAP);
  assert.equal(syncPointDrop(29.99, { oldStart: 20, left: 10, right: 30 }).stop, "gap");
  // Past a neighbour: refused, as before.
  assert.deepEqual(syncPointDrop(9.9, { oldStart: 20, left: 10, right: 30 }), { time: 20, refused: true, stop: null });
  assert.equal(syncPointDrop(30.1, { oldStart: 20, left: 10, right: 30 }).refused, true);
  // A free drop lands where it was dropped.
  assert.deepEqual(syncPointDrop(14, { oldStart: 20, left: 10, right: 30 }), { time: 14, refused: false, stop: null });
  // The last point has nothing to its right.
  assert.deepEqual(syncPointDrop(80, { oldStart: 20, left: 10 }), { time: 80, refused: false, stop: null });
  // A point of an older project already closer than the gap never moves the wrong way.
  assert.deepEqual(syncPointDrop(10.005, { oldStart: 10.02, left: 10, right: 30 }), { time: 10.02, refused: false, stop: "gap" });
  assert.equal(syncPointDrop(15, { oldStart: 10.02, left: 10, right: 30 }).time, 15, "away from it is free");

  // The whole way: a point dropped on its neighbour keeps the notes, beats and lyrics between them apart, and
  // dragging it back puts every one where it was.
  const song = { instruments: [part(10, 30)], beats: bars(10, 10), lyrics: scoreLyrics([12, 14, 16, 18]) };
  const before = JSON.stringify(song);
  const points = [10, 20, 30];
  assert.equal(dragPoint(song, points, 1, 10).stop, "gap");
  near(points[1], 10 + GAP, "the point stops a gap after its neighbour");
  const squeezed = noteTimes(song).filter((time) => time > 10 && time < 10 + GAP + 1e-9);
  assert.equal(squeezed.length, 20, "the 20 notes after 10 s up to the point are squeezed, not collapsed");
  assert.ok(increasing(noteTimes(song)), "the notes keep their order, none on one time");
  assert.ok(increasing(song.beats.flatMap((bar) => bar.data)), "so do the beats");
  dragPoint(song, points, 1, 20);
  const back = JSON.parse(before);
  noteTimes(song).forEach((time, index) => near(time, noteTimes(back)[index], `note ${index} back in place`, 1e-6));
  song.beats.flatMap((bar) => bar.data).forEach((time, index) => near(time, back.beats.flatMap((bar) => bar.data)[index], `beat ${index} back`, 1e-6));
}

// ---- The first point stops where the earliest note or lyric reaches 0:00 ----
{
  // Notes from 2 s, the first point at 5 s: dragged to 1 s, it stops at 3 s (the note at 2 s reaches 0:00).
  assert.deepEqual(syncPointDrop(1, { oldStart: 5, right: 20, earliest: 2 }), { time: 3, refused: false, stop: "zero" });
  assert.deepEqual(syncPointDrop(4, { oldStart: 5, right: 20, earliest: 2 }), { time: 4, refused: false, stop: null });
  assert.equal(syncPointDrop(12, { oldStart: 5, right: 20, earliest: 2 }).time, 12, "to the right: no limit");
  assert.equal(syncPointDrop(0, { oldStart: 5, right: 20, earliest: 6 }).time, 0, "nothing before the point: nothing shifts");
  assert.equal(syncPointDrop(0, { oldStart: 5, right: 20, earliest: null }).time, 0, "an empty song");
  assert.deepEqual(syncPointDrop(4, { oldStart: 5, earliest: 0 }), { time: 5, refused: false, stop: "zero" }, "an item at 0:00 holds the point");

  const song = {
    instruments: [part(2.5, 12)],
    beats: bars(3, 5),
    lyrics: { tracks: [...scoreLyrics([2.2, 4]).tracks, { timing: "audio", lines: [{ syllables: [{ time: 0.1, duration: 0.2 }] }] }] },
  };
  assert.equal(earliestMovedTime(song), 2.2, "the earliest score-timed syllable; audio-timed lyrics do not move");
  const points = [5, 9];
  const drop = dragPoint(song, points, 0, 0.5);
  assert.equal(drop.stop, "zero");
  near(points[0], 5 - 2.2, "stops 2.2 s to the left");
  near(song.lyrics.tracks[0].lines[0].syllables[0].time, 0, "the earliest syllable is at 0:00");
  assert.deepEqual(itemsBeforeZero(song), { notes: 0, beats: 0, syllables: 0, total: 0 }, "nothing before 0:00");
  near(earliestMovedTime({ instruments: song.instruments }), 0.3, "without the lyrics the first note holds");
  near(song.lyrics.tracks[1].lines[0].syllables[0].time, 0.1, "the audio-timed syllable stays");
  near(song.instruments[0].notes[1].g[0].time, 0.3, "the first note shifted with the point");

  // Items already before 0:00 (older edits) do not hold the point; the others still do, and none is squeezed.
  const older = { instruments: [part(-1, 6)], beats: [], lyrics: { tracks: [] } };
  assert.equal(earliestMovedTime(older), 0, "-1 s is left out: the note at 0:00 is the earliest");
  near(earliestMovedTime({ instruments: [part(-BEFORE_ZERO_TOLERANCE_SECONDS / 2, 3)] }), 0, "a hair before 0:00 counts as 0:00");
  const olderPoints = [3];
  assert.equal(dragPoint(older, olderPoints, 0, 1).stop, "zero");
  assert.equal(olderPoints[0], 3, "the note at 0:00 holds the point");
  const first = older.instruments[0].notes[1].g[0].time;
  assert.equal(first, -1, "the note before 0:00 is not moved or squeezed");
}

// ---- Empty lead-in bars go before 0:00 (owner, 2026-11-20: "the first bar can be moved out") ----
{
  // A score with two empty bars (2 s each) from 0:00 and the first note at 4 s; the band starts at 0.5 s in the
  // recording. The first point at 6 s (a note of the third bar): dragged 3.5 s left, the two empty bars go before 0:00.
  const stops = [0, 2].map((time) => ({ time, g: [], cursorOnly: true }));
  const song = {
    instruments: [{ notes: [...stops, ...part(4, 10).notes.filter((group) => group.g.length)], measures: [0, 2, 4] }],
    beats: bars(0, 6),
    lyrics: { tracks: [] },
  };
  assert.equal(earliestMovedTime(song), 4, "the beats at 0:00 and the bar stops do not hold the point: the first note does");
  const points = [6, 9];
  const drop = dragPoint(song, points, 0, 2.5);
  assert.equal(drop.stop, null, "it lands where it was dropped");
  near(points[0], 2.5, "the point 3.5 s to the left");
  near(song.instruments[0].notes.find((group) => group.g.length).g[0].time, 0.5, "the first note at 0.5 s");
  near(song.beats[0].data[0], -3.5, "the first empty bar starts 3.5 s before 0:00");
  near(song.beats[2].data[0], 0.5, "the bar of the first note at 0.5 s");
  const counts = itemsBeforeZero(song);
  assert.equal(counts.beats, 7, "seven beats of the two empty bars are before 0:00 (the eighth is at 0:00)");
  assert.equal(counts.total, 0, "but they are not warned about");
  assert.deepEqual(beforeZeroWarnings(counts), [], "the save says nothing");
  // Further left the first note stops at 0:00.
  const further = dragPoint(song, points, 0, 1.5);
  assert.equal(further.stop, "zero");
  near(points[0], 2, "the point stops 0.5 s further left");
  near(song.instruments[0].notes.find((group) => group.g.length).g[0].time, 0, "the first note at 0:00");
}

// ---- The save counts what is before 0:00 ----
{
  const song = {
    instruments: [part(-1, 1), { notes: [{ time: -0.5, g: [], cursorOnly: true }] }],
    beats: [{ data: [-1, -0.5, 0, 0.5] }],
    lyrics: { tracks: [{ timing: "audio", lines: [{ syllables: [{ time: -0.2 }, { time: 0.3 }] }] }] },
  };
  // Notes at -1 and -0.5 (the stops are not notes), two beats (counted, not warned about), one syllable.
  assert.deepEqual(itemsBeforeZero(song), { notes: 2, beats: 2, syllables: 1, total: 3 });
  assert.deepEqual(beforeZeroWarnings(itemsBeforeZero(song)), [
    "3 notes or lyric syllables are before 0:00, where the audio starts. Drag the first sync point right to bring them back.",
  ]);
  assert.match(beforeZeroWarnings({ total: 1 })[0], /^1 note or lyric syllable is before 0:00/);
  assert.deepEqual(beforeZeroWarnings(itemsBeforeZero({ instruments: [part(0, 3)], beats: bars(0, 2) })), [], "from 0:00: nothing to say");
  assert.deepEqual(itemsBeforeZero({ instruments: [part(-BEFORE_ZERO_TOLERANCE_SECONDS / 2, 1)] }).total, 0, "rounding is not before 0:00");
}

// ---- The PSARC import's automatic sync keeps the gap too ----
{
  const importSong = (sourceStarts) => {
    const beats = bars(0, sourceStarts.length);
    const instruments = [{ notes: beats.flatMap((bar) => bar.data.map((time) => ({ time, g: [{ time, duration: 0.25 }] }))), measures: beats.map((bar) => bar.data[0]) }];
    return applyPsarcSyncPoints({ beats, instruments, originalMeasureStarts: sourceStarts });
  };
  const check = (sourceStarts, label) => {
    const { beats, instruments, syncPoints } = importSong(sourceStarts);
    const starts = syncPoints.map((point) => point.start).sort((a, b) => a - b);
    starts.forEach((start, index) => {
      if (index) assert.ok(start - starts[index - 1] >= GAP - 1e-9, `${label}: sync points ${starts[index - 1]} and ${start} closer than the gap`);
    });
    assert.ok(increasing(beats.flatMap((bar) => bar.data)), `${label}: no two beats on one time`);
    assert.ok(increasing(instruments[0].notes.map((group) => group.time)), `${label}: no two notes on one time`);
    return { beats, syncPoints };
  };
  // A clean feed: every bar on its audio time.
  const clean = check([1, 3, 5, 7, 9, 11], "clean");
  clean.beats.forEach((bar, index) => near(bar.data[0], 1 + 2 * index, `clean bar ${index}`, 1e-6));
  // Two bars on one audio time, and a bar before the previous one: each squeezed the bar before it to nothing.
  check([1, 3, 3, 7, 9, 11], "two bars at 3 s");
  check([1, 3, 2.5, 7, 9, 11], "a bar going back");
  check([1, 3, 3.01, 7, 9, 11], "a bar 10 ms after the previous one");
}

// rescaleTime is the one function both use; its anchor still maps exactly.
assert.equal(rescaleTime(20, { leftBorder: 10, rightBorder: 30, oldStart: 20, newStart: 12 }, MIN_NOTE_V, MAX_NOTE_V), 12);

console.log("sync-point-limits: all tests passed");
