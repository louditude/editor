/**
 * Sheet render + layout for one arrangement, shared by the editor import
 * (ScoreService), the Songsterr CLI, the test song builders and tools/sheet-render.
 */
import { attachSheetLayout, buildSheetLayout, detectScoreTracks } from './sheetLayout.js';
import { applySheetLyrics } from './sheetLyrics.js';

/** Below this share of notes found in the score, a detected track is not trusted. */
const MIN_TRACK_COVERAGE = 0.6;

/**
 * Renders the sheet of an arrangement and builds its layout (`sheet{i}.json`).
 * The notes are not changed: the match statistics come from a copy.
 *
 * @param {object} params
 * @param {object} params.score - alphaTab score
 * @param {object} params.tickCache - alphaTab MidiTickLookup of that score
 * @param {(tick: number, tickCache: object) => number} params.ticksToSeconds
 * @param {{ type: number, scoreTracks?: number[] }} params.instrument - manifest instrument
 * @param {Array<object>} params.notes - the arrangement's note groups (notesN.json `notes`)
 * @param {number[]} [params.trackIndexes] - score tracks; default instrument.scoreTracks, else detected
 * @param {(score: object, trackIndexes: number[], instrumentType: number) => Promise<{sheets: Array, boundsLookup: object}>} params.render
 * @param {Array<object>|null} [params.lyrics] - sheetLyricSyllables() of the song: drawn with the notes (sheetLyrics.js)
 * @returns {Promise<{ sheets: Array|null, layout: object|null, trackIndexes: number[], report: object }>}
 */
export async function rebuildArrangementSheet({
  score,
  tickCache,
  ticksToSeconds,
  instrument,
  notes,
  trackIndexes = null,
  render,
  lyrics = null,
}) {
  const trackCount = score?.tracks?.length || 0;
  const valid = (list) => Array.isArray(list) && list.length > 0
    && list.every((index) => Number.isInteger(index) && index >= 0 && index < trackCount);

  let tracks = valid(trackIndexes) ? trackIndexes : (valid(instrument?.scoreTracks) ? instrument.scoreTracks : null);
  const report = { detected: false, coverage: 1 };
  if (!tracks) {
    const detected = detectScoreTracks(score, tickCache, notes, instrument?.type, ticksToSeconds);
    report.detected = true;
    report.coverage = detected.coverage;
    if (!detected.trackIndexes.length || detected.coverage < MIN_TRACK_COVERAGE) {
      return {
        sheets: null,
        layout: null,
        trackIndexes: [],
        report: { ...report, skipped: `score tracks not found (best ${(detected.coverage * 100).toFixed(1)} %)` },
      };
    }
    tracks = detected.trackIndexes;
  }

  const lyricsOnSheet = applySheetLyrics(score, tracks, instrument?.type, lyrics, tickCache, ticksToSeconds);
  let rendered;
  try {
    rendered = await render(score, tracks, instrument?.type);
  } finally {
    lyricsOnSheet.restore();
  }
  const { sheets, boundsLookup } = rendered;
  const layout = buildSheetLayout(score, tracks, tickCache, boundsLookup, ticksToSeconds);
  const stats = attachSheetLayout(JSON.parse(JSON.stringify(notes || [])), layout, instrument?.type);

  return {
    sheets,
    layout,
    trackIndexes: tracks,
    report: { ...report, trackIndexes: tracks, pages: sheets.length, ...stats },
  };
}
