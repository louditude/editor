/**
 * Sync points without the project (docs/flows/sync-points.md): the beat a point sits on, its neighbours, and where the
 * notes at a point go when only that point is taken away.
 *
 * Relative imports only: tests/sync-points.js runs it in plain Node.
 */
import { syncPointDrop } from "./syncPointLimits.js";
import { rescaleTime } from "./timeScaling.js";

/** A point this close to a beat sits on it (a point is put on a beat; older ones were put anywhere). */
export const ON_BEAT_SECONDS = 0.03;

/** The borders of a side without a neighbour: rescaleTime shifts that side instead of stretching it. */
export const SONG_MIN = -9999999;
export const SONG_MAX = 9999999;

const EPS = 1e-6;

/**
 * The beat grid (`_beats`, one `{ data }` per bar) as a flat list in time order.
 * @param {Array<{ data: number[] }>} bars
 * @returns {Array<{ time: number, bar: number, beat: number }>} `bar` and `beat` count from 1
 */
export function beatList(bars) {
  const beats = [];
  (Array.isArray(bars) ? bars : []).forEach((bar, barIndex) => {
    (Array.isArray(bar?.data) ? bar.data : []).forEach((value, beatIndex) => {
      const time = Number(value);
      if (Number.isFinite(time)) beats.push({ time, bar: barIndex + 1, beat: beatIndex + 1 });
    });
  });
  return beats.sort((a, b) => a.time - b.time);
}

/** Index of the last entry of a time-ordered list at or before `time`, -1 before the first. */
function lastAtOrBefore(list, time) {
  let lo = -1;
  let hi = list.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (list[mid].time <= time) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** The beat of `beatList` nearest to `time`, null without beats. */
export function nearestBeat(beats, time) {
  const at = lastAtOrBefore(beats, time);
  const before = beats[at] || null;
  const after = beats[at + 1] || null;
  if (!before || !after) return before || after;
  return time - before.time <= after.time - time ? before : after;
}

/** A point's name on its flag: "12" on a bar's first beat (and between beats), "12.3" on its third; "" without beats. */
export function syncPointLabel(beats, time) {
  const near = nearestBeat(beats, time);
  if (!near) return "";
  if (Math.abs(near.time - time) <= ON_BEAT_SECONDS) return near.beat > 1 ? `${near.bar}.${near.beat}` : String(near.bar);
  return String((beats[lastAtOrBefore(beats, time)] || near).bar);
}

/**
 * The points around `time`, the point at `index` left out.
 * @returns {{ left: number|null, right: number|null }} null: none on that side
 */
export function syncNeighbours(points, time, index = -1) {
  let left = null;
  let right = null;
  (points || []).forEach(({ start }, i) => {
    if (i === index) return;
    if (start < time && (left === null || start > left)) left = start;
    if (start > time && (right === null || start < right)) right = start;
  });
  return { left, right };
}

/** The stretch of a point going from `oldStart` to `newStart` between its neighbours, as rescaleTime takes it. */
export function syncBorders({ oldStart, left, right }, newStart) {
  return { leftBorder: left ?? SONG_MIN, rightBorder: right ?? SONG_MAX, oldStart, newStart };
}

/** `time` after the stretch `borders` (syncBorders); null: nothing is moving. */
export function movedSyncTime(time, borders) {
  return borders ? rescaleTime(time, borders, SONG_MIN, SONG_MAX) : time;
}

/**
 * Pairs of a time now and the same place on the score's own tempo, in time order: every beat, or the note groups of the
 * part with the most when the project has no original beats.
 * @returns {Array<{ time: number, score: number }>}
 */
export function scoreTimePairs({ beats, beatsOriginal, instruments } = {}) {
  const pairs = [];
  const add = (now, score) => {
    const pair = { time: Number(now), score: Number(score) };
    if (Number.isFinite(pair.time) && Number.isFinite(pair.score)) pairs.push(pair);
  };
  if (beats?.length && beats.length === beatsOriginal?.length) {
    beats.forEach((bar, i) => {
      const original = beatsOriginal[i]?.data;
      if (bar?.data?.length && bar.data.length === original?.length) bar.data.forEach((time, k) => add(time, original[k]));
    });
  }
  if (pairs.length < 2) {
    pairs.length = 0;
    const longest = (instruments || []).reduce((best, part) => ((part?.notes?.length || 0) > best.length ? part.notes : best), []);
    longest.forEach((group) => add(group?.time, group?.originalTime));
  }
  return pairs.sort((a, b) => a.time - b.time);
}

/**
 * `value` through the pairs `from` -> `to` (two keys of a pair list): linear between them, shifted past the ends.
 * @param {Array<object>} pairs - ordered by both keys
 */
export function mapThroughPairs(pairs, value, from = "time", to = "score") {
  if (!pairs.length) return value;
  const first = pairs[0];
  const last = pairs[pairs.length - 1];
  if (value <= first[from]) return value + first[to] - first[from];
  if (value >= last[from]) return value + last[to] - last[from];
  let lo = 0;
  let hi = pairs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pairs[mid][from] <= value) lo = mid;
    else hi = mid;
  }
  const [a, b] = [pairs[lo], pairs[hi]];
  const span = b[from] - a[from];
  return span > EPS ? a[to] + ((value - a[from]) / span) * (b[to] - a[to]) : a[to];
}

/** The score time of `time`, read from the stretch lo … hi: between two sync points now and score are one line. */
function scoreTimeIn(pairs, lo, hi, time) {
  const inside = pairs.filter((pair) => pair.time >= lo - EPS && pair.time <= hi + EPS);
  const [a, b] = [inside[0], inside[inside.length - 1]];
  if (!a || b.time - a.time <= EPS) return mapThroughPairs(pairs, time);
  return a.score + ((time - a.time) / (b.time - a.time)) * (b.score - a.score);
}

/**
 * Where the notes at a point go when the point is taken away: the place its neighbours alone give them, as if the point
 * had never been there. Between two neighbours that is on the line of the score's tempo; beside one neighbour the notes
 * follow it unstretched; the only point's notes go back to the score's times. The first point's notes stop where the
 * earliest note or lyric reaches 0:00 (`syncPointDrop`).
 *
 * @param {number} time - the point's place now
 * @param {{ left: number|null, right: number|null }} neighbours - syncNeighbours()
 * @param {Array<{ time: number, score: number }>} pairs - scoreTimePairs()
 * @param {number|null} [earliest] - earliestMovedTime(), for the first point
 */
export function timeWithoutPoint(time, { left, right }, pairs, earliest = null) {
  if (!pairs.length) return time;
  const lo = left ?? -Infinity;
  const hi = right ?? Infinity;
  // The point's own score time, from a side that has beats to read it from.
  const enough = (from, to) => pairs.filter((pair) => pair.time >= from - EPS && pair.time <= to + EPS).length > 1;
  const score = enough(lo, time) ? scoreTimeIn(pairs, lo, time, time) : scoreTimeIn(pairs, time, hi, time);
  const scoreLeft = left === null ? null : scoreTimeIn(pairs, left, time, left);
  const scoreRight = right === null ? null : scoreTimeIn(pairs, time, right, right);
  let target;
  if (left !== null && right !== null) {
    const span = scoreRight - scoreLeft;
    target = span > EPS ? left + ((score - scoreLeft) / span) * (right - left) : time;
    // Never onto a neighbour: everything between would share one time.
    if (!(target > left && target < right)) target = time;
  } else if (right !== null) target = right - (scoreRight - score);
  else if (left !== null) target = left + (score - scoreLeft);
  else target = score;
  return left === null ? syncPointDrop(target, { oldStart: time, right, earliest }).time : target;
}
