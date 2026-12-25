// Sync points as the editor changes them (src/utils/syncPoints.js, src/services/SyncPointService.js): the beat a new
// point goes to, dragging a beat, taking one point away as if it had never been there, and undo of every change.
// Run: node --import ./tests/alias-register.mjs tests/sync-points.js
import assert from "node:assert/strict";
import { projectStore } from "../src/store/project.js";
import { addSyncPoint, clearSyncPoints, moveSyncPoint, removeSyncPoint, syncPointAt, syncPointTarget, undoSync } from "../src/services/SyncPointService.js";
import { beatList, mapThroughPairs, nearestBeat, scoreTimePairs, syncPointLabel, timeWithoutPoint } from "../src/utils/syncPoints.js";

const near = (actual, expected, message, eps = 1e-6) => assert.ok(Math.abs(actual - expected) <= eps, `${message}: ${actual} is not ${expected}`);
const BARS = 12;
/** Bars of 2 s, then of 3 s from bar 7: the score's tempo changes on the way. */
const barStart = (bar) => (bar <= 6 ? bar * 2 : 12 + (bar - 6) * 3);
const grid = () => Array.from({ length: BARS }, (_, bar) => ({ data: [0, 1, 2, 3].map((beat) => barStart(bar) + (beat * (barStart(bar + 1) - barStart(bar))) / 4) }));

function openSong() {
  projectStore.clear();
  const beats = grid();
  // A note on every beat from bar 2 on.
  const notes = beats.slice(1).flatMap((bar) => bar.data.map((time) => ({ time, originalTime: time, g: [{ time, originalTime: time, duration: 0.25, midi: 40 }] })));
  projectStore.initializeBeatsIfEmpty(beats);
  projectStore.addInstrument(1, notes, [], [64, 59, 55, 50, 45, 40], beats.map((bar) => bar.data[0]), 440, 0, "Guitar", [{ name: "Clean", code: "clean", timestamps: [0, 8], chain: [] }]);
  projectStore.addLyricsTrack({ name: "Words", timing: "score", lines: [{ syllables: [{ text: "la", time: 4, duration: 0.5 }] }] });
  projectStore.updateMeta({ lights: { ...projectStore._manifestMeta.lights, primary: { blocks: [{ start: 0, end: 1, color: "#FF0000", brightness: 1, source: "constant", fade: 0 }, { start: 1, end: 8, color: "#00FF00", brightness: 1, source: "constant", fade: 0 }, { start: 8, end: null, color: "#0000FF", brightness: 1, source: "constant", fade: 0 }] } } });
}
const state = () => ({
  points: projectStore.getMultiSyncPoints().map((point) => point.start),
  beats: projectStore.getBeats().flatMap((bar) => [...bar.data]),
  notes: projectStore.getInstruments()[0].notes.flatMap((group) => [group.time, ...group.g.flatMap((note) => [note.time, note.duration])]),
  measures: [...projectStore.getInstruments()[0].measures],
  presets: [...projectStore.getInstruments()[0].presets[0].timestamps],
  lyrics: projectStore.getLyricsTracks()[0].lines[0].syllables.flatMap(({ time, duration }) => [time, duration]),
  lights: projectStore._manifestMeta.lights.primary.blocks.flatMap(({ start, end }) => [start, end ?? -1]),
});
const same = (actual, expected, message, eps = 1e-6) => Object.keys(expected).forEach((key) => {
  assert.equal(actual[key].length, expected[key].length, `${message}: ${key}, how many`);
  actual[key].forEach((value, i) => near(value, expected[key][i], `${message}: ${key}[${i}]`, eps));
});
const beatOf = (bar, beat = 1) => projectStore.getBeats()[bar - 1].data[beat - 1];

// ---- The beat a point sits on, and its name ----
{
  const beats = beatList(grid());
  assert.equal(beats.length, BARS * 4);
  assert.deepEqual(nearestBeat(beats, 4.2), { time: 4, bar: 3, beat: 1 });
  assert.deepEqual(nearestBeat(beats, 4.3), { time: 4.5, bar: 3, beat: 2 });
  assert.equal(nearestBeat(beats, -5).time, 0, "before the first beat");
  assert.equal(nearestBeat(beats, 999).time, beats[beats.length - 1].time, "after the last");
  assert.equal(nearestBeat([], 3), null);
  assert.equal(syncPointLabel(beats, 4), "3");
  assert.equal(syncPointLabel(beats, 5.01), "3.3");
  assert.equal(syncPointLabel(beats, 5.2), "3", "between two beats (an older point): the bar it is in");
  assert.equal(syncPointLabel([], 5), "");
}

// ---- Pairs of now and the score ----
{
  const pairs = [{ time: 1, score: 2 }, { time: 3, score: 6 }];
  near(mapThroughPairs(pairs, 2), 4, "between");
  near(mapThroughPairs(pairs, 0), 1, "before: shifted");
  near(mapThroughPairs(pairs, 5), 8, "after: shifted");
  near(mapThroughPairs(pairs, 4, "score", "time"), 2, "and back");
  assert.equal(scoreTimePairs({ beats: [{ data: [1] }], beatsOriginal: [], instruments: [{ notes: [{ time: 1, originalTime: 0 }, { time: 2, originalTime: 1 }] }] }).length, 2, "no original beats: the notes");
  assert.equal(timeWithoutPoint(5, { left: null, right: null }, []), 5, "nothing to go by: it stays");
}

// ---- Add sync: on the nearest beat, nothing moves ----
{
  openSong();
  const before = state();
  const time = syncPointTarget(4.15);
  near(time, 4, "the beat nearest to the playhead");
  assert.equal(addSyncPoint(time), 0);
  same({ ...state(), points: [] }, { ...before, points: [] }, "adding moves nothing");
  assert.equal(syncPointAt(4.02), 0, "a point is there already");
  assert.equal(addSyncPoint(4.02), -1, "no second one next to it");
  assert.equal(projectStore.newestUndo(), "sync");
  assert.ok(undoSync());
  same(state(), before, "undo of adding");
  assert.equal(undoSync(), false, "nothing more to undo");
}

// ---- A beat dragged onto its hit gets a point; the list stays in time order ----
{
  openSong();
  const before = state();
  assert.equal(addSyncPoint(beatOf(5), 9), 0, "bar 5 from 8 s to 9 s");
  near(beatOf(5), 9, "the beat is there");
  near(beatOf(1), 1, "the only point shifts everything");
  near(beatOf(12), before.beats[44] + 1, "on both sides", 1e-4);
  const one = state();
  assert.equal(addSyncPoint(beatOf(3), 4.4), 0, "bar 3, left of it");
  assert.deepEqual(projectStore.getMultiSyncPoints().map((point) => point.start), [4.4, 9]);
  near(beatOf(4), 6.7, "halfway between the two points");
  near(projectStore.getLyricsTracks()[0].lines[0].syllables[0].time, 4.4, "the lyrics went along");
  near(projectStore._manifestMeta.lights.primary.blocks[2].start, 9, "so did the lights");
  near(projectStore.getInstruments()[0].presets[0].timestamps[1], 9, "and the preset switch");
  assert.ok(undoSync());
  same(state(), one, "undo of the second drag");
  assert.ok(undoSync());
  same(state(), before, "undo of the first");
}

// ---- One point taken away: as if it had never been there ----
{
  const drags = [[2, 2.6], [5, 9.1], [7, 13.3], [10, 21.7]];
  const synced = (skip) => {
    openSong();
    drags.forEach(([bar, time], i) => { if (i !== skip) addSyncPoint(beatOf(bar), time); });
    return state();
  };
  drags.forEach((_, skip) => {
    const wanted = synced(skip);
    synced(-1);
    const before = state();
    removeSyncPoint(skip);
    // Presets are kept in whole milliseconds.
    same(state(), wanted, `without point ${skip}`, 2e-3);
    assert.ok(undoSync());
    same(state(), before, `undo of taking point ${skip} away`);
  });
  // Every point one by one: back at the score.
  openSong();
  const score = state();
  drags.forEach(([bar, time]) => addSyncPoint(beatOf(bar), time));
  while (projectStore.getMultiSyncPoints().length) removeSyncPoint(1 % projectStore.getMultiSyncPoints().length);
  same(state(), score, "all points taken away one by one", 3e-3);
}

// ---- The first point taken away never pushes a note before 0:00 ----
{
  openSong();
  // Bar 9 (18 s) heard at 5 s first, then bar 2 squeezed in front of it at 0.5 s.
  addSyncPoint(beatOf(9), 18 - 2);
  addSyncPoint(beatOf(2), 0.5);
  moveSyncPoint(1, 5);
  removeSyncPoint(0);
  const first = projectStore.getInstruments()[0].notes[0].g[0].time;
  assert.ok(first >= 0, `the first note at ${first}`);
}

// ---- A light block that had no time left at 0:00 comes back with undo ----
{
  openSong();
  const before = state();
  addSyncPoint(beatOf(2), 0.2);
  assert.equal(projectStore._manifestMeta.lights.primary.blocks.length, 2, "the first block has no time left before 0:00");
  assert.ok(undoSync());
  same(state(), before, "undo brings it back");
}

// ---- Clear sync and its undo ----
{
  openSong();
  const score = state();
  addSyncPoint(beatOf(4), 6.6);
  addSyncPoint(beatOf(8), 16.4);
  const synced = state();
  clearSyncPoints();
  same(state(), score, "cleared: the score's times, the bar starts too", 2e-3);
  assert.ok(undoSync());
  same(state(), synced, "undo of Clear sync");
  assert.ok(undoSync());
  assert.equal(projectStore.getMultiSyncPoints().length, 1, "the steps before it are still there");
}

// ---- Edits made after a change survive its undo ----
{
  openSong();
  const before = state();
  addSyncPoint(beatOf(5), 9);
  const lights = JSON.parse(JSON.stringify(projectStore._manifestMeta.lights));
  lights.primary.blocks[1].brightness = 0.5;
  projectStore.updateMeta({ lights });
  assert.ok(undoSync());
  assert.equal(projectStore._manifestMeta.lights.primary.blocks[1].brightness, 0.5, "the light edit stays");
  near(projectStore._manifestMeta.lights.primary.blocks[2].start, 8, "and its times went back");
  same({ ...state(), lights: [] }, { ...before, lights: [] }, "the rest");
}

// ---- Steps that no longer fit are dropped ----
{
  openSong();
  addSyncPoint(beatOf(5), 9);
  projectStore.clearAllSyncPoints(); // as an import does
  assert.equal(undoSync(), false, "the points are not the ones the step left");
  assert.equal(projectStore.newestUndo(), null);

  openSong();
  addSyncPoint(beatOf(5), 9);
  clearSyncPoints();
  projectStore.addInstrument(1, [], [], [], []);
  assert.equal(undoSync(), false, "a part was added");

  openSong();
  addSyncPoint(beatOf(5), 9);
  openSong();
  const other = state();
  assert.equal(undoSync(), false, "another song");
  same(state(), other, "it is left alone");
}

// ---- Ctrl+Z takes the newest step of the two lists ----
{
  openSong();
  assert.equal(projectStore.newestUndo(), null);
  addSyncPoint(beatOf(5));
  projectStore.pushAudioUndo({ changes: [] });
  assert.equal(projectStore.newestUndo(), "audio");
  projectStore.popAudioUndo();
  assert.equal(projectStore.newestUndo(), "sync");
}

console.log("sync-points: all tests passed");
