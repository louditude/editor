/**
 * Chord names in the editor (game T-299): the chord pass of src/services/chords on the imports and on an
 * open project. See docs/reference/chord-names.md.
 *
 * - Imports call `applyImportChords` on the score they just loaded, before the parts are extracted, so
 *   the notes (`chordName`) and the sheets get the names.
 * - `refreshProjectChords` redoes it on the open project (Song info: Find chords / Remove found chords;
 *   the question after an import): the score file gets the names, every guitar / keys part its
 *   `chordName`s and freshly drawn sheets. Sync is kept: names attach by score time (`originalTime`).
 */
import { projectStore } from '@/store/project';
import { scoreService } from '@/services/ScoreService';
import { INSTRUMENT_TYPE } from '@/constants/instrumentTypes';
import { exportScoreGp7 } from '@/services/pianoPart/guitarToPiano';
import { sheetLyricSyllables } from '@/services/sheet/sheetLyrics';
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
 */
export function extraCapoFromProject(score) {
  const capo = new Map();
  projectStore.getInstruments().forEach((instrument) => {
    const partCapo = Number(instrument?.capo) || 0;
    if (!partCapo || !Array.isArray(instrument?.scoreTracks)) return;
    instrument.scoreTracks.forEach((index) => {
      const staffCapo = Number(score?.tracks?.[index]?.staves?.[0]?.capo) || 0;
      if (partCapo > staffCapo) capo.set(index, partCapo - staffCapo);
    });
  });
  return capo;
}

/** Parts of the project that can show chords and know their score tracks. */
function chordParts(score) {
  const count = score?.tracks?.length || 0;
  return projectStore.getInstruments()
    .map((instrument, index) => ({ instrument, index, kind: chordKindOfType(instrument?.type) }))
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

/**
 * Chord names of the open project, done again: written names in each part's frame and, with `detect`,
 * chords found from the notes where nobody wrote any; without it found chords are removed.
 *
 * @param {{ detect: boolean }} options
 * @returns {Promise<{ summary: object, parts: number, skipped: number }>} `skipped`: guitar / keys parts
 *   whose tracks are not in the score file (left as they were, except found names go on `detect: false`)
 */
export async function refreshProjectChords({ detect }) {
  const scoreFile = projectStore.getScoreFile();
  if (!scoreFile) throw new Error(t('chords.errors.noScore'));

  try {
    await scoreService.loader.loadScore(scoreFile, [-1]);
    const score = scoreService.loader.getScore();
    const tickCache = scoreService.loader.getApi()?.tickCache;
    if (!score || !tickCache) throw new Error(t('chords.errors.noScore'));

    const parts = chordParts(score);
    // The sheets are drawn again: they keep the song's lyrics (a Songsterr import's).
    const sheetLyrics = sheetLyricSyllables(projectStore.getLyrics());
    const skipped = projectStore.getInstruments().filter((instrument) => chordKindOfType(instrument?.type)).length - parts.length;
    const summary = applySongChords(score, {
      targets: parts.map(({ instrument, kind }) => ({ trackIndexes: instrument.scoreTracks.slice(), kind })),
      extraCapoByTrack: extraCapoFromProject(score),
      detect,
    });

    for (const { instrument } of parts) {
      const marks = chordMarksOfTracks(score, tickCache, instrument.scoreTracks);
      // Score time: before sync, `originalTime` is the score's own time.
      attachChordNames(instrument.notes, marks, { useOriginal: true });
      if (Array.isArray(instrument.notesOriginal)) attachChordNames(instrument.notesOriginal, marks, { useOriginal: true });
      const sheet = await scoreService.renderSheet(score, instrument.scoreTracks.slice(), instrument.type, tickCache, {
        lyrics: sheetLyrics,
      });
      instrument.sheets = sheet.sheets;
      instrument.sheetLayout = sheet.sheetLayout;
    }

    if (!detect) {
      // Parts the score cannot redo still lose their found names (their sheets keep them until re-imported).
      const done = new Set(parts.map(({ index }) => index));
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

    if (summary.changed) projectStore.setScoreFile(scoreToFile(score), 'score.gp');
    console.log('[chords] refresh', { detect, written: summary.tab, detected: summary.detected, parts: parts.length, skipped });
    return { summary, parts: parts.length, skipped };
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
