/**
 * Bend curves of notes.json (`bendValues`: `{ position, step }`, position 0..1 along the note, step in semitones).
 *
 * 1. Raw Guitar Pro points. alphaTab's `Note.finish()` turns 2-4 point bends into typed bends and, for Bend / Release /
 *    Hold / Prebend*, keeps only the first and the last point: "full at 30 % of the note, then hold" becomes a ramp over
 *    the whole note. `installRawBendCapture()` keeps the points as the file has them (on every note, before `finish()`).
 * 2. One note: `bendValuesFromPoints()` — offset / 60 -> position, quarter tones / 2 -> semitones, canonical order.
 * 3. A tied chain merged into one note: `mergeTieChainBend()` — alphaTab's GuitarPro-mode rules (the sheet shows them,
 *    the editor plays them), plus a continued bend starts where the string is.
 *
 * In the song file: `bendValues` (docs/formats/notes-json.md, game Docs/Decisions/0022-bend-curve-semantics.md).
 */
import * as alphaTab from '@coderline/alphatab';

/** alphaTab bend offsets run 0..60 over the note (BendPoint.MaxPosition). */
const BEND_POINT_MAX_OFFSET = 60;
/** Positions closer than this are one position (an instant move). */
const POSITION_EPSILON = 1e-4;
const STEP_EPSILON = 1e-6;
/** A point this close (semitones) to the line between its neighbours is dropped. */
const LINE_STEP_EPSILON = 1e-3;

const RAW_BEND_POINTS = Symbol('rawBendPoints');
const CAPTURE_MARK = '__musicEditorRawBendCapture';

const sameStep = (a, b) => Math.abs(a - b) < STEP_EPSILON;
const clamp01 = (value) => Math.min(1, Math.max(0, value));
const roundPosition = (value) => Math.round(clamp01(value) / POSITION_EPSILON) * POSITION_EPSILON;

/**
 * Wraps alphaTab's `Note.prototype.finish` once so every note keeps its bend points as read from the file.
 * Must run before a score is loaded; importing this module does it for the bundled alphaTab.
 * @param {object} [at] - the alphaTab module
 */
export function installRawBendCapture(at = alphaTab) {
  const proto = at?.model?.Note?.prototype;
  if (!proto || typeof proto.finish !== 'function' || proto[CAPTURE_MARK]) {
    return;
  }
  const finish = proto.finish;
  proto.finish = function finishKeepingRawBendPoints(...args) {
    if (Array.isArray(this.bendPoints) && this.bendPoints.length > 0 && !this[RAW_BEND_POINTS]) {
      this[RAW_BEND_POINTS] = this.bendPoints.map((point) => ({ offset: point.offset, value: point.value }));
    }
    return finish.apply(this, args);
  };
  proto[CAPTURE_MARK] = true;
}

installRawBendCapture();

/**
 * Bend points of an alphaTab note as the file has them (falls back to alphaTab's normalized points for notes
 * created before the capture was installed).
 * @param {object} note - alphaTab note
 * @returns {Array<{offset: number, value: number}>|null}
 */
export function getRawBendPoints(note) {
  return note?.[RAW_BEND_POINTS] ?? note?.bendPoints ?? null;
}

/** The file's bend points go along when a note is copied (scoreRepeats.js). */
export function copyRawBendPoints(from, to) {
  if (from?.[RAW_BEND_POINTS]) to[RAW_BEND_POINTS] = from[RAW_BEND_POINTS];
}

/**
 * Canonical curve: ascending positions (stable), positions rounded to 1e-4, at one position only the first and the
 * last step (an instant move; steps in between last no time), points on the line between their neighbours dropped.
 * @param {Array<{position: number, step: number}>} values
 * @returns {Array<{position: number, step: number}>}
 */
export function cleanBendValues(values) {
  if (!Array.isArray(values) || values.length === 0) {
    return [];
  }
  const sorted = values
    .map((value, index) => ({ position: roundPosition(Number(value.position) || 0), step: Number(value.step) || 0, index }))
    .sort((a, b) => a.position - b.position || a.index - b.index);

  const collapsed = [];
  for (let i = 0; i < sorted.length;) {
    let last = i;
    while (last + 1 < sorted.length && Math.abs(sorted[last + 1].position - sorted[i].position) < POSITION_EPSILON / 2) {
      last++;
    }
    collapsed.push({ position: sorted[i].position, step: sorted[i].step });
    if (last > i && !sameStep(sorted[last].step, sorted[i].step)) {
      collapsed.push({ position: sorted[i].position, step: sorted[last].step });
    }
    i = last + 1;
  }

  // Points on the straight line between their neighbours change nothing (holds included); instant moves stay
  const result = [];
  for (const value of collapsed) {
    while (result.length >= 2) {
      const a = result[result.length - 2];
      const b = result[result.length - 1];
      if (b.position - a.position < POSITION_EPSILON / 2 || value.position - b.position < POSITION_EPSILON / 2) {
        break;
      }
      const onLine = a.step + (value.step - a.step) * (b.position - a.position) / (value.position - a.position);
      if (Math.abs(onLine - b.step) > LINE_STEP_EPSILON) {
        break;
      }
      result.pop();
    }
    result.push(value);
  }
  return result;
}

/**
 * alphaTab / Guitar Pro points of one note -> its bendValues.
 * @param {Array<{offset: number, value: number}>} points - offset 0..60, value in quarter tones
 * @returns {Array<{position: number, step: number}>}
 */
export function bendValuesFromPoints(points) {
  if (!Array.isArray(points) || points.length === 0) {
    return [];
  }
  return cleanBendValues(points.map((point) => ({
    position: (Number(point.offset) || 0) / BEND_POINT_MAX_OFFSET,
    step: (Number(point.value) || 0) / 2
  })));
}

/** True when the curve bends at all (a curve of zeros is no bend). */
export function hasBendSteps(values) {
  return Array.isArray(values) && values.some((value) => !sameStep(value.step, 0));
}

/**
 * Bend curve of a tied chain (the pick and its tied notes, merged into one note).
 *
 * - A note with a bend whose next tied notes have no bend and no vibrato spans them too (alphaTab
 *   `extendBendArrowsOnTiedNotes`: the sheet draws the arrow to the end of the chain and the editor plays it that way).
 * - A continued bend (the tied note's origin has a bend too) starts where the string is: its opening value — the
 *   first point and the hold at that value after it — is the pitch the chain reached. Scores restate it, and a wrong
 *   restatement (a release that "starts at full" after the string was already released) would add a jump nobody plays.
 * - A tied bend after an unbent note is a new bend from the pitch the chain is at (an instant move is kept).
 * - Notes without a bend hold the pitch.
 *
 * @param {Array<{duration: number, hasBend: boolean, vibrato: boolean, values: Array<{position: number, step: number}>}>} fragments
 * @returns {Array<{position: number, step: number}>} curve over the whole chain, empty when nothing bends
 */
export function mergeTieChainBend(fragments) {
  if (!Array.isArray(fragments) || fragments.length === 0) {
    return [];
  }
  const durationOf = (fragment) => Math.max(0, Number(fragment?.duration) || 0);
  const total = fragments.reduce((sum, fragment) => sum + durationOf(fragment), 0);
  if (!(total > 0)) {
    return [];
  }

  const points = [];
  let pitch = 0;
  let time = 0;
  for (let i = 0; i < fragments.length;) {
    const fragment = fragments[i];
    if (!fragment?.hasBend) {
      time += durationOf(fragment);
      i++;
      continue;
    }

    let last = i;
    while (last + 1 < fragments.length && !fragments[last + 1]?.hasBend && !fragments[last + 1]?.vibrato) {
      last++;
    }
    let span = 0;
    for (let k = i; k <= last; k++) {
      span += durationOf(fragments[k]);
    }

    const values = (fragment.values || []).map((value) => ({ position: value.position, step: value.step }));
    if (i > 0 && fragments[i - 1]?.hasBend && values.length > 0) {
      const declared = values[0].step;
      for (let k = 0; k < values.length && sameStep(values[k].step, declared); k++) {
        values[k].step = pitch;
      }
    }
    if (i > 0) {
      points.push({ time, step: pitch });
    }
    for (const value of values) {
      points.push({ time: time + clamp01(value.position) * span, step: value.step });
    }
    if (values.length > 0) {
      pitch = values[values.length - 1].step;
    }
    time += span;
    i = last + 1;
  }

  const curve = cleanBendValues(points.map((point) => ({ position: point.time / total, step: point.step })));
  return hasBendSteps(curve) ? curve : [];
}

/**
 * Writes bendValues / maxBend / bend of a note record (removes them when the curve does not bend).
 * @param {object} noteData - notes.json note
 * @param {Array<{position: number, step: number}>} values
 */
export function applyBendValues(noteData, values) {
  if (hasBendSteps(values)) {
    noteData.bendValues = values;
    noteData.maxBend = Math.max(0, ...values.map((value) => value.step));
    noteData.bend = noteData.maxBend;
  } else {
    delete noteData.bendValues;
    delete noteData.maxBend;
    noteData.bend = 0;
  }
}
