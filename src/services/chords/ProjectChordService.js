/**
 * Chord names in the editor (game T-299): the chord pass of src/services/chords on the imports and on an
 * open project. See docs/reference/chord-names.md.
 *
 * - Imports call `applyImportChords` on the score they just loaded, before the parts are extracted, so
 *   the notes (`chordName`) and the sheets get the names.
 * - `refreshProjectChords` redoes it on the open project (Song info: Find chords / Remove found chords;
 *   the question after an import), one score file of the song at a time (each part keeps its own, game
 *   T-363): the score files get the names, every guitar / keys part its `chordName`s and freshly drawn
 *   sheets. Sync is kept: names attach by score time (`originalTime`).
 */
import { projectStore } from '@/store/project';
import { scoreService } from '@/services/ScoreService';
import { INSTRUMENT_TYPE } from '@/constants/instrumentTypes';
import { exportScoreGp7 } from '@/services/pianoPart/guitarToPiano';
import { t } from '@/i18n/t';
import { applySongChords } from './songChords.js';
import { attachChordNames } from './chordAttach.js';
import { isDetectedChordId } from './chordSources.js';

/** Which parts show chord names: guitars in their own shapes, keys in concert pitch. Bass and drums none. */
export function chordKindOfType(type) {
  if (type === INSTRUMENT_TYPE.GUITAR) return 'guitar';
  if (type === INSTRUMENT_TYPE.PIANO) return 'piano';
  return null;
}

/**
 * The chord pass on a score an import just loaded.
 *
 * @param {object} score - alphaTab score, every track loaded
 * @param {Array<{ trackIndexes: number[], type: number }>} parts
 * @param {{ extraSources?: Array<object>, extraCapoByTrack?: Map<number, number> }} [options]
 * @returns {{ summary: object, scoreFile: File|null }} `scoreFile`: the score with the names (GP7), when it changed
 */
export function applyImportChords(score, parts, { extraSources = [], extraCapoByTrack = null } = {}) {
  const targets = parts
    .map((part) => ({ trackIndexes: part.trackIndexes.filter(Number.isInteger), kind: chordKindOfType(part.type) }))
    .filter((target) => target.kind && target.trackIndexes.length);
  if (!targets.length && !extraSources.length) {
    return { summary: emptySummary(), scoreFile: null };
  }
  try {
    const summary = applySongChords(score, { targets, extraSources, extraCapoByTrack, detect: true });
    const scoreFile = summary.changed ? scoreToFile(score) : null;
    console.log('[chords] import', { written: summary.tab, shapes: summary.shape, detected: summary.detected, key: summary.key });
    return { summary, scoreFile };
  } catch (error) {
    // Chord names are extra: an import never fails on them.
    console.warn('[chords] chord pass skipped:', error);
    return { summary: emptySummary(), scoreFile: null };
  }
}

function emptySummary() {
  return { tab: 0, shape: 0, detected: 0, detectedNames: [], written: [], changed: false, key: null };
}

function scoreToFile(score) {
  const bytes = exportScoreGp7(score);
  return new File([bytes], 'score.gp', { type: 'application/octet-stream' });
}

/**
 * Capo the score's pitches lack, per score track: a Songsterr part keeps its capo on the part (frets
 * relative to the capo), a Guitar Pro file on the staff.
 *
 * @param {object} score - the loaded score file
 * @param {string} scoreName - its name in the song: only the parts made from it count
 */
export function extraCapoFromProject(score, scoreName) {
  const capo = new Map();
  partsOfScore(scoreName).forEach(({ instrument }) => {
    const partCapo = Number(instrument?.capo) || 0;
    if (!partCapo || !Array.isArray(instrument?.scoreTracks)) return;
    instrument.scoreTracks.forEach((index) => {
      const staffCapo = Number(score?.tracks?.[index]?.staves?.[0]?.capo) || 0;
      if (partCapo > staffCapo) capo.set(index, partCapo - staffCapo);
    });
  });
  return capo;
}

/** Parts made from the song's score file `scoreName`, with their index. */
function partsOfScore(scoreName) {
  return projectStore.getInstruments()
    .map((instrument, index) => ({ instrument, index }))
    .filter(({ instrument }) => projectStore.getPartScore(instrument)?.name === scoreName);
}

/** Parts made from the score file `scoreName` that can show chords and know their tracks in `score`. */
function chordParts(score, scoreName) {
  const count = score?.tracks?.length || 0;
  return partsOfScore(scoreName)
    .map(({ instrument, index }) => ({ instrument, index, kind: chordKindOfType(instrument?.type) }))
    .filter(({ instrument, kind }) =>
      kind &&
      Array.isArray(instrument.scoreTracks) &&
      instrument.scoreTracks.length &&
      instrument.scoreTracks.every((i) => Number.isInteger(i) && i >= 0 && i < count));
}

/** Chord names of score tracks with their score time (seconds of the score's own tempo). */
function chordMarksOfTracks(score, tickCache, trackIndexes) {
  const marks = [];
  trackIndexes.forEach((index) => {
    (score.tracks[index]?.staves || []).forEach((staff) =>
      (staff.bars || []).forEach((bar) =>
        (bar.voices || []).forEach((voice) =>
          (voice.beats || []).forEach((beat) => {
            // A blank name: a shape without a name (PSARC), nothing to show.
            const name = String(beat.chord?.name ?? '').trim();
            if (!beat.chordId || !name || beat.graceType) return;
            const tick = tickCache.getBeatStart(beat);
            if (!Number.isFinite(tick) || tick < 0) return;
            marks.push({
              time: scoreService.extractor.ticksToSeconds(tick, tickCache),
              name,
              detected: isDetectedChordId(beat.chordId),
              bar: bar.index,
            });
          })
        )
      )
    );
  });
  return marks;
}

/** Sums of the chord pass over several score files. */
function addSummary(total, summary) {
  total.tab += summary.tab;
  total.shape += summary.shape;
  total.detected += summary.detected;
  summary.detectedNames.forEach((name) => {
    if (!total.detectedNames.includes(name)) total.detectedNames.push(name);
  });
  total.written.push(...summary.written);
  total.changed = total.changed || summary.changed;
  total.key = total.key || summary.key;
}

/**
 * Chord names of the open project, done again: written names in each part's frame and, with `detect`,
 * chords found from the notes where nobody wrote any; without it found chords are removed. Each score
 * file of the song is loaded in turn with the parts made from it; a file that changed is replaced by its
 * Guitar Pro 7 export (`score.gp5` becomes `score.gp`, `projectStore.replaceScoreFile`).
 *
 * @param {{ detect: boolean }} options
 * @returns {Promise<{ summary: object, parts: number, skipped: number }>} `skipped`: guitar / keys parts
 *   whose tracks are not in their score file (left as they were, except found names go on `detect: false`)
 */
export async function refreshProjectChords({ detect }) {
  const scoreFiles = projectStore.getScoreFiles().slice();
  if (!scoreFiles.length) throw new Error(t('chords.errors.noScore'));

  const summary = emptySummary();
  summary.written = [];
  const done = new Set();
  try {
    for (const entry of scoreFiles) {
      if (!partsOfScore(entry.name).some(({ instrument }) => chordKindOfType(instrument?.type))) continue;
      await scoreService.loader.loadScore(entry.file, [-1]);
      const score = scoreService.loader.getScore();
      const tickCache = scoreService.loader.getApi()?.tickCache;
      if (!score || !tickCache) throw new Error(t('chords.errors.noScore'));

      const parts = chordParts(score, entry.name);
      if (!parts.length) continue;
      const fileSummary = applySongChords(score, {
        targets: parts.map(({ instrument, kind }) => ({ trackIndexes: instrument.scoreTracks.slice(), kind })),
        extraCapoByTrack: extraCapoFromProject(score, entry.name),
        detect,
      });
      addSummary(summary, fileSummary);

      for (const { instrument, index } of parts) {
        const marks = chordMarksOfTracks(score, tickCache, instrument.scoreTracks);
        // Score time: before sync, `originalTime` is the score's own time.
        attachChordNames(instrument.notes, marks, { useOriginal: true });
        if (Array.isArray(instrument.notesOriginal)) attachChordNames(instrument.notesOriginal, marks, { useOriginal: true });
        const sheet = await scoreService.renderSheet(score, instrument.scoreTracks.slice(), instrument.type, tickCache);
        instrument.sheets = sheet.sheets;
        instrument.sheetLayout = sheet.sheetLayout;
        done.add(index);
      }

      if (fileSummary.changed) projectStore.replaceScoreFile(entry.name, scoreToFile(score));
    }

    if (!detect) {
      // Parts the score cannot redo still lose their found names (their sheets keep them until re-imported).
      projectStore.getInstruments().forEach((instrument, index) => {
        if (done.has(index)) return;
        [instrument?.notes, instrument?.notesOriginal].forEach((groups) =>
          (groups || []).forEach((group) => {
            if (!group?.chordDetected) return;
            delete group.chordName;
            delete group.chordDetected;
          })
        );
      });
    }

    const skipped = projectStore.getInstruments().filter((instrument) => chordKindOfType(instrument?.type)).length - done.size;
    console.log('[chords] refresh', { detect, written: summary.tab, detected: summary.detected, parts: done.size, skipped, files: scoreFiles.length });
    return { summary, parts: done.size, skipped };
  } finally {
    scoreService.loader.clear();
  }
}

/** Chord names the project's parts show now: written by people and found from the notes. */
export function projectChordCounts() {
  let written = 0;
  let detected = 0;
  projectStore.getInstruments().forEach((instrument) => {
    (instrument?.notes || []).forEach((group) => {
      if (!group?.chordName) return;
      if (group.chordDetected) detected++;
      else written++;
    });
  });
  return { written, detected };
}
