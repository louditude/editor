/**
 * Sync points of the open song (docs/flows/sync-points.md): add, move, take one away, clear, and undo of each. A move
 * stretches everything that is in score time between the point and its neighbours: notes, bars, beats, score-timed
 * lyrics, light blocks and preset switches.
 *
 * Undo (Ctrl+Z) runs the last change backwards instead of putting a copy of the song back, so edits made since then
 * (another light block, a part's name) stay. The steps live in the store until the song is closed.
 */
import { projectStore } from "@/store/project";
import { LYRICS_TIMING_SCORE, isLineTimed, scaleLyrics } from "@/services/LyricsService";
import { LIGHT_CHANNELS } from "@/utils/lights";
import { mapLightTimes, mapPresetTimes } from "@/utils/songSections";
import { MIN_SYNC_POINT_GAP_SECONDS, earliestMovedTime } from "@/utils/syncPointLimits";
import {
  SONG_MAX,
  SONG_MIN,
  beatList,
  mapThroughPairs,
  movedSyncTime,
  nearestBeat,
  scoreTimePairs,
  syncBorders,
  syncNeighbours,
  timeWithoutPoint,
} from "@/utils/syncPoints";
import { scaleAllInstrumentNotes, scaleBeats } from "@/utils/timeScaling";

const SAME_TIME_SECONDS = 1e-9;
/** What starts with the song stays there. */
const AT_START_SECONDS = 0.001;

const points = () => projectStore.getMultiSyncPoints() || [];
const pointsKey = () => JSON.stringify(points().map((point) => point.start));
const sorted = (list) => [...list].sort((a, b) => a.start - b.start);

/** Where a point at `time` may be dragged: its neighbours, and for the first one the earliest note or lyric. */
export function syncLimits(time, index = -1) {
  const { left, right } = syncNeighbours(points(), time, index);
  const earliest = left === null ? earliestMovedTime({ instruments: projectStore.getInstruments(), lyrics: projectStore.getLyrics() }) : null;
  return { oldStart: time, left, right, earliest };
}

/** The parts of a song that only follow the notes and can be edited on their own: lights, preset switches, lyrics. */
function followers() {
  return {
    lights: JSON.stringify(projectStore._manifestMeta.lights),
    presets: JSON.stringify(projectStore.getInstruments().map((part) => (part.presets || []).map((preset) => preset.timestamps))),
    lyrics: JSON.stringify(projectStore.getLyrics()),
  };
}

function moveLightsAndPresets(move) {
  const kept = (time) => (time <= AT_START_SECONDS ? time : move(time));
  projectStore.updateMeta({ lights: mapLightTimes(projectStore._manifestMeta.lights, LIGHT_CHANNELS, kept) });
  projectStore.getInstruments().forEach((part, index) => {
    if (part.presets?.length) projectStore.setInstrumentPresets(index, mapPresetTimes(part.presets, kept));
  });
}

function moveSong(borders) {
  scaleAllInstrumentNotes(projectStore.getInstruments(), borders, SONG_MIN, SONG_MAX);
  const beats = projectStore.getBeats();
  scaleBeats(beats, borders, SONG_MIN, SONG_MAX);
  projectStore.setBeats(beats);
  scaleLyrics(projectStore.getLyrics(), borders, SONG_MIN, SONG_MAX);
  moveLightsAndPresets((time) => movedSyncTime(time, borders));
}

/** The followers exactly as they were before a change (moving back rounds, and stops at 0:00). `keys`: which of them. */
function restoreFollowers(before, keys) {
  if (keys.includes("lights")) projectStore.updateMeta({ lights: JSON.parse(before.lights) });
  if (keys.includes("presets")) {
    JSON.parse(before.presets).forEach((times, index) => {
      const presets = projectStore.getInstruments()[index]?.presets;
      if (presets?.length) projectStore.setInstrumentPresets(index, presets.map((preset, k) => ({ ...preset, timestamps: times[k] })));
    });
  }
  if (keys.includes("lyrics")) projectStore.setLyrics(JSON.parse(before.lyrics));
}

/**
 * Runs `change` and remembers how to take it back.
 * @param {() => { undo?: () => boolean|void }|void} change - its `undo` puts back the notes, beats and followers;
 *   false when the song is another one by now
 */
function undoable(change) {
  const list = points().map((point) => ({ ...point }));
  const before = followers();
  const undo = change()?.undo;
  projectStore.pushSyncUndo({ list, key: pointsKey(), before, after: followers(), undo });
}

/** Score-timed lyrics through `move`. */
function moveLyrics(move) {
  projectStore.getLyricsTracks().filter((track) => track.timing === LYRICS_TIMING_SCORE).forEach((track) => {
    track.lines.filter(isLineTimed).forEach((line) => line.syllables.forEach((syllable) => {
      const start = move(syllable.time);
      syllable.duration = Math.max(0, move(syllable.time + syllable.duration) - start);
      syllable.time = start;
    }));
  });
}

/** Moves the song from `oldStart` to `newStart` between its neighbours and returns the way back. */
function movedSong(limits, newStart) {
  const forward = syncBorders(limits, newStart);
  moveSong(forward);
  return () => moveSong({ ...forward, oldStart: newStart, newStart: limits.oldStart });
}

/** The beat a new point goes to: the nearest one to `time`, or `time` itself in a song without beats. */
export function syncPointTarget(time) {
  return nearestBeat(beatList(projectStore.getBeats()), time)?.time ?? time;
}

/** Index of a point closer to `time` than two points may be, -1 when there is none. */
export function syncPointAt(time) {
  let best = -1;
  points().forEach((point, index) => {
    const distance = Math.abs(point.start - time);
    if (distance < MIN_SYNC_POINT_GAP_SECONDS && (best < 0 || distance < Math.abs(points()[best].start - time))) best = index;
  });
  return best;
}

/**
 * A new point at `time`, moved to `newStart` in the same step when a beat was dragged there. Nothing in the song moves
 * without `newStart`.
 * @returns {number} the point's index, -1 when another point is there already
 */
export function addSyncPoint(time, newStart = time) {
  if (syncPointAt(time) > -1) return -1;
  const point = { start: newStart };
  undoable(() => {
    const undo = Math.abs(newStart - time) > SAME_TIME_SECONDS ? movedSong(syncLimits(time), newStart) : undefined;
    projectStore.setMultiSyncPoints(sorted([...points(), point]));
    return { undo };
  });
  return points().findIndex(({ start }) => start === newStart);
}

/** @returns {number} the point's index */
export function moveSyncPoint(index, newStart) {
  const point = points()[index];
  if (!point || Math.abs(newStart - point.start) <= SAME_TIME_SECONDS) return index;
  undoable(() => {
    const undo = movedSong(syncLimits(point.start, index), newStart);
    projectStore.setMultiSyncPoints(sorted(points().map((item, i) => (i === index ? { ...item, start: newStart } : item))));
    return { undo };
  });
  return points().findIndex(({ start }) => start === newStart);
}

/** Takes one point away; the notes around it go where the other points alone put them (timeWithoutPoint). */
export function removeSyncPoint(index) {
  const point = points()[index];
  if (!point) return;
  const limits = syncLimits(point.start, index);
  const pairs = scoreTimePairs({ beats: projectStore.getBeats(), beatsOriginal: projectStore.getBeatsOriginal(), instruments: projectStore.getInstruments() });
  const target = timeWithoutPoint(point.start, limits, pairs, limits.earliest);
  undoable(() => {
    const undo = Math.abs(target - point.start) > SAME_TIME_SECONDS ? movedSong(limits, target) : undefined;
    projectStore.setMultiSyncPoints(points().filter((_, i) => i !== index));
    return { undo };
  });
}

/** Every point goes and everything returns to the score's times. */
export function clearSyncPoints() {
  if (!points().length) return;
  undoable(() => {
    const parts = projectStore.getInstruments().map((part) => ({ part, notes: part.notes, measures: part.measures }));
    const beats = projectStore.getBeats();
    const pairs = scoreTimePairs({ beats, beatsOriginal: projectStore.getBeatsOriginal(), instruments: projectStore.getInstruments() });
    projectStore.clearAllSyncPoints();
    const cleared = projectStore.getInstruments().map((part) => part.notes);
    return {
      undo: () => {
        const now = projectStore.getInstruments();
        // The kept notes belong to these very parts as the clearing left them.
        if (now.length !== parts.length || now.some((part, i) => part !== parts[i].part || part.notes !== cleared[i])) return false;
        parts.forEach(({ part, notes, measures }) => Object.assign(part, { notes, measures }));
        projectStore.setBeats(beats);
        const synced = (time) => mapThroughPairs(pairs, time, "score", "time");
        moveLightsAndPresets((time) => Math.max(0, synced(time)));
        moveLyrics(synced);
        return true;
      },
    };
  });
}

/**
 * Ctrl+Z: takes the last change of the sync points back.
 * @returns {boolean} false when there is none, or the song's points are not the ones it left (its steps are dropped)
 */
export function undoSync() {
  const step = projectStore.popSyncUndo();
  if (!step) return false;
  if (step.key !== pointsKey()) {
    projectStore.clearSyncUndo();
    return false;
  }
  // Lights, preset switches or lyrics somebody edited since keep the edit and move back like the notes.
  const now = followers();
  const untouched = Object.keys(now).filter((key) => now[key] === step.after[key]);
  if (step.undo) {
    if (step.undo() === false) {
      projectStore.clearSyncUndo();
      return false;
    }
    restoreFollowers(step.before, untouched);
  }
  projectStore.setMultiSyncPoints(step.list);
  return true;
}
