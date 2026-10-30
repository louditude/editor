/**
 * Sheet layout (sheet version 2): where every rendered beat, note head and bar
 * sits on the sheet pages, stored as `sheet{i}.json` next to `notes{i}.json`.
 *
 * The layout is keyed by score time, not by group index, so `notes{i}.json` is
 * never rewritten for it (its bytes are the game's arrangement hash) and editing
 * the notes does not invalidate it. A reader matches a group to its beat by the
 * group's `originalTime` (the time before audio sync) and a note to its head by
 * string + fret (by pitch for piano parts without strings and for drum hits, whose
 * `pitch` is the hit's GM key, the note's `midi`): `attachSheetLayout` here (editor
 * cursor, tool reports), `FSheetLayout` in the game.
 *
 *  - beat: `time` (score seconds), `row` (staff system, 0 = top), `x` (play
 *    position, where the cursor stands), `top` / `height` (the staff lines of its
 *    bar), `boxLeft` / `boxWidth` (the visible column, all staves at that time),
 *    `notes[]` (`string`, `fret`, `pitch`, `left`, `top`, `width`, `height`);
 *  - bar (`bars[]`): the bar's box in its row band.
 * All values are pixels on the sheet pages stacked in order.
 */

import { INSTRUMENT_TYPE } from '../../constants/instrumentTypes.js';
import { resolveDrumHit } from '../drums/drumHits.js';

/** `sheetVersion` of the layout (1 = the old boxes inside notes{i}.json groups). */
export const SHEET_LAYOUT_VERSION = 2;

/** Two score times closer than this (seconds) are the same beat. */
const TIME_EPSILON = 0.002;

const round1 = (value) => Math.round(Number(value) * 10) / 10;

/**
 * @param {object} score - alphaTab score
 * @param {number[]} trackIndexes
 * @param {object} tickCache - alphaTab MidiTickLookup
 * @param {object} boundsLookup - from the sheet render
 * @param {(tick: number, tickCache: object) => number} ticksToSeconds - ScoreDataExtractor.ticksToSeconds
 * @returns {{ sheetVersion: number, beats: Array<object>, bars: Array<object> }} - the `sheet{i}.json` content
 */
export function buildSheetLayout(score, trackIndexes, tickCache, boundsLookup, ticksToSeconds) {
  const systems = Array.isArray(boundsLookup?.staffSystems) ? boundsLookup.staffSystems : [];
  const rowOfSystem = new Map(systems.map((system, index) => [system, index]));

  const beatsByMs = new Map();
  for (const trackIndex of trackIndexes) {
    const track = score?.tracks?.[trackIndex];
    for (const staff of track?.staves || []) {
      for (const bar of staff?.bars || []) {
        for (const voice of bar?.voices || []) {
          for (const beat of voice?.beats || []) {
            const tick = tickCache.getBeatStart(beat);
            if (!Number.isFinite(tick) || tick < 0) continue;
            const beatBounds = boundsLookup.findBeat(beat);
            if (!beatBounds) continue;

            const masterBarBounds = beatBounds.barBounds?.masterBarBounds || null;
            const line = masterBarBounds?.lineAlignedBounds || beatBounds.realBounds;
            const visual = beatBounds.visualBounds || beatBounds.realBounds;
            const time = ticksToSeconds(tick, tickCache);
            const ms = Math.round(time * 1000);

            let entry = beatsByMs.get(ms);
            if (!entry) {
              entry = {
                time,
                row: rowOfSystem.get(masterBarBounds?.staffSystemBounds) ?? -1,
                x: beatBounds.onNotesX,
                top: line.y,
                height: line.h,
                boxLeft: visual.x,
                boxRight: visual.x + visual.w,
                notes: [],
              };
              beatsByMs.set(ms, entry);
            } else {
              entry.boxLeft = Math.min(entry.boxLeft, visual.x);
              entry.boxRight = Math.max(entry.boxRight, visual.x + visual.w);
            }

            for (const noteBounds of beatBounds.notes || []) {
              const note = noteBounds.note;
              const head = noteBounds.noteHeadBounds;
              if (!note || !head) continue;
              entry.notes.push({
                string: note.string,
                fret: note.fret,
                pitch: notePitch(note),
                left: head.x,
                top: head.y,
                width: head.w,
                height: head.h,
              });
            }
          }
        }
      }
    }
  }

  const bars = [];
  const masterBarCount = score?.masterBars?.length || 0;
  for (let index = 0; index < masterBarCount; index++) {
    const masterBarBounds = boundsLookup.findMasterBarByIndex(index);
    if (!masterBarBounds) continue;
    const system = masterBarBounds.staffSystemBounds;
    const band = system?.realBounds || masterBarBounds.realBounds;
    const real = masterBarBounds.realBounds;
    const line = masterBarBounds.lineAlignedBounds || real;
    bars.push({
      index,
      row: rowOfSystem.get(system) ?? -1,
      left: round1(real.x),
      width: round1(real.w),
      top: round1(band.y),
      height: round1(band.h),
      lineTop: round1(line.y),
      lineHeight: round1(line.h),
    });
  }

  const beats = Array.from(beatsByMs.values())
    .sort((a, b) => a.time - b.time)
    .map((beat) => ({
      time: Math.round(beat.time * 10000) / 10000,
      row: beat.row,
      x: round1(beat.x),
      top: round1(beat.top),
      height: round1(beat.height),
      boxLeft: round1(beat.boxLeft),
      boxWidth: round1(beat.boxRight - beat.boxLeft),
      notes: beat.notes.map((note) => ({
        string: note.string,
        fret: note.fret,
        pitch: note.pitch,
        left: round1(note.left),
        top: round1(note.top),
        width: round1(note.width),
        height: round1(note.height),
      })),
    }));
  return { sheetVersion: SHEET_LAYOUT_VERSION, beats, bars };
}

/**
 * Pitch a note head stands for: the MIDI pitch, or for a drum hit the GM key the notes
 * file stores as `midi` (alphaTab's `realValue` of a percussion note is its articulation index).
 */
function notePitch(note) {
  if (note?.isPercussion) {
    return resolveDrumHit(note)?.midi ?? -1;
  }
  return Number(note.realValue);
}

/** Notes of this type are matched to their heads by pitch, not by string + fret. */
function matchesByPitch(instrumentType) {
  return instrumentType === INSTRUMENT_TYPE.PIANO || instrumentType === INSTRUMENT_TYPE.DRUMS;
}

/**
 * A piano part's score tracks in staff order, the highest on top like a grand staff, whatever their order
 * in the score and however they are named (Songsterr keeps the left hand first). Other parts stay as given.
 *
 * @param {object} score
 * @param {number[]} trackIndexes
 * @param {number} instrumentType
 * @returns {number[]}
 */
export function sheetTrackOrder(score, trackIndexes, instrumentType) {
  if (instrumentType !== INSTRUMENT_TYPE.PIANO || trackIndexes.length < 2) return trackIndexes;
  const meanPitch = (index) => {
    let sum = 0;
    let count = 0;
    for (const staff of score?.tracks?.[index]?.staves || []) {
      for (const bar of staff?.bars || []) {
        for (const voice of bar?.voices || []) {
          for (const beat of voice?.beats || []) {
            for (const note of beat?.notes || []) {
              sum += Number(note.realValue);
              count++;
            }
          }
        }
      }
    }
    return count ? sum / count : -Infinity;
  };
  const pitches = new Map(trackIndexes.map((index) => [index, meanPitch(index)]));
  return trackIndexes.slice().sort((a, b) => pitches.get(b) - pitches.get(a));
}

/** Rendered beat at a score time (exact within TIME_EPSILON), or null. */
export function findBeatAt(beats, time) {
  let lo = 0;
  let hi = beats.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const delta = beats[mid].time - time;
    if (Math.abs(delta) <= TIME_EPSILON) return beats[mid];
    if (delta < 0) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}

/** Last rendered beat at or before a score time (the first one before the start). */
export function findBeatBefore(beats, time) {
  let result = beats[0] || null;
  for (const beat of beats) {
    if (beat.time > time + TIME_EPSILON) break;
    result = beat;
  }
  return result;
}

/**
 * Writes sheet coordinates into note groups (in place): the reference matching
 * (the game's FSheetLayout does the same). Used on copies only — for the editor
 * cursor and the tools' reports; notes{i}.json is not saved with them.
 *
 * @param {Array<object>} groups - notesN.json groups (`notes` or `notesOriginal`)
 * @param {{ beats: Array<object> }} layout - buildSheetLayout result / sheet{i}.json
 * @param {number} instrumentType - 0 = Piano (notes matched by pitch unless they have strings), 4 = Drums (by pitch), else string + fret
 * @returns {{ groups: number, matchedGroups: number, notes: number, matchedNotes: number }}
 */
export function attachSheetLayout(groups, layout, instrumentType) {
  const stats = { groups: 0, matchedGroups: 0, notes: 0, matchedNotes: 0 };
  if (!Array.isArray(groups) || !layout?.beats?.length) return stats;
  const byPitch = matchesByPitch(instrumentType);

  for (const group of groups) {
    if (!group) continue;
    stats.groups++;
    const scoreTime = Number.isFinite(Number(group.originalTime)) ? Number(group.originalTime) : Number(group.time);
    const exact = findBeatAt(layout.beats, scoreTime);
    const beat = exact || findBeatBefore(layout.beats, scoreTime);
    if (exact) stats.matchedGroups++;

    if (beat) {
      group.left = beat.x;
      group.top = beat.top;
      group.height = beat.height;
      group.boxLeft = beat.boxLeft;
      group.boxWidth = beat.boxWidth;
      group.row = beat.row;
    }

    const notes = Array.isArray(group.g) ? group.g : [];
    const used = new Set();
    for (const note of notes) {
      stats.notes++;
      let match = null;
      if (exact) {
        const candidates = exact.notes.filter((_, i) => !used.has(i));
        // Piano parts stored as stringed tracks (Songsterr) still carry string + fret.
        const byStringFret = !byPitch || (note.string > 0 && candidates.some((c) => c.string > 0));
        const pick = byStringFret
          ? candidates.find((c) => c.string === note.string && c.fret === note.fret)
          : candidates.find((c) => c.pitch === Number(note.midi));
        match = pick || (notes.length === 1 && exact.notes.length === 1 ? exact.notes[0] : null);
        if (match) used.add(exact.notes.indexOf(match));
      }
      if (match) {
        stats.matchedNotes++;
        note.left = match.left;
        note.top = match.top;
        note.width = match.width;
        note.height = match.height;
      } else {
        delete note.left;
        delete note.top;
        delete note.width;
        delete note.height;
      }
    }
  }
  return stats;
}

/**
 * Which score tracks an arrangement was made from, for files that do not record
 * it (`scoreTracks` in the manifest): the track (or, for piano, the pair of
 * tracks) whose beats hold the most of the arrangement's notes at the same score
 * time.
 *
 * @param {object} score
 * @param {object} tickCache
 * @param {Array<object>} groups - arrangement groups (with `originalTime`)
 * @param {number} instrumentType
 * @param {(tick: number, tickCache: object) => number} ticksToSeconds
 * @returns {{ trackIndexes: number[], coverage: number }}
 */
export function detectScoreTracks(score, tickCache, groups, instrumentType, ticksToSeconds) {
  const isPiano = instrumentType === INSTRUMENT_TYPE.PIANO;
  const byPitch = matchesByPitch(instrumentType);
  const keyOf = (ms, a, b) => (byPitch ? `${ms}:${a}` : `${ms}:${a}:${b}`);

  const wanted = [];
  for (const group of groups || []) {
    const time = Number.isFinite(Number(group?.originalTime)) ? Number(group.originalTime) : Number(group?.time);
    for (const note of group?.g || []) {
      const ms = Math.round(time * 1000);
      wanted.push(byPitch ? [ms, Number(note.midi)] : [ms, note.string, note.fret]);
    }
  }
  if (!wanted.length) return { trackIndexes: [], coverage: 0 };

  const trackKeys = (score?.tracks || []).map((track) => {
    const keys = new Set();
    for (const staff of track?.staves || []) {
      for (const bar of staff?.bars || []) {
        for (const voice of bar?.voices || []) {
          for (const beat of voice?.beats || []) {
            const tick = tickCache.getBeatStart(beat);
            if (!Number.isFinite(tick) || tick < 0) continue;
            const ms = Math.round(ticksToSeconds(tick, tickCache) * 1000);
            for (const note of beat.notes || []) {
              for (const m of [ms - 1, ms, ms + 1]) {
                keys.add(byPitch ? keyOf(m, notePitch(note)) : keyOf(m, note.string, note.fret));
              }
            }
          }
        }
      }
    }
    return keys;
  });

  const coverageOf = (sets) => {
    let hit = 0;
    for (const w of wanted) {
      const key = keyOf(...w);
      if (sets.some((set) => set.has(key))) hit++;
    }
    return hit / wanted.length;
  };

  let best = { trackIndexes: [], coverage: 0 };
  trackKeys.forEach((keys, index) => {
    const coverage = coverageOf([keys]);
    if (coverage > best.coverage) best = { trackIndexes: [index], coverage };
  });
  if (isPiano && best.coverage < 0.98) {
    for (let a = 0; a < trackKeys.length; a++) {
      for (let b = a + 1; b < trackKeys.length; b++) {
        const coverage = coverageOf([trackKeys[a], trackKeys[b]]);
        if (coverage > best.coverage + 0.01) best = { trackIndexes: [a, b], coverage };
      }
    }
  }
  return best;
}
