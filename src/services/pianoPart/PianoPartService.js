/**
 * "Generate piano part" in Edit Part (guitar parts): flows/piano-from-guitar.md.
 *
 * The guitar part's score track gets a piano twin (guitarToPiano.js), the guitar's own score
 * file (the song keeps one per source, game T-363) is replaced by the Guitar Pro 7 export of
 * that score with the track appended, and the new part is made by the regular import
 * (ScoreService.calculateData) from that file. Its notes are moved
 * onto the project's timing through the guitar part's own synced groups, so sync points stay.
 */
import { scoreService } from "@/services/ScoreService";
import { projectStore } from "@/store/project";
import { INSTRUMENT_TYPE } from "@/constants/instrumentTypes";
import { detectScoreTracks } from "@/services/sheet/sheetLayout";
import { suggestDifficultyLevel } from "@/services/difficulty/DifficultyEstimator";
import { generateInstrumentLoudnessCurve } from "@/utils/loudnessAnalysis";
import { t } from "@/i18n/t";
import { applyImportChords, extraCapoFromProject } from "@/services/chords/ProjectChordService";
import {
  appendPianoTrack,
  applyTimeMap,
  countGuitarTechniques,
  exportScoreGp7,
  timeMapFromGroups,
} from "./guitarToPiano";

/** Same trust threshold as the sheet re-render (sheetRebuild.js). */
const MIN_TRACK_COVERAGE = 0.6;

function codedError(code, params) {
  return Object.assign(new Error(t(`pianoPart.errors.${code}`, params)), { code });
}

function guitarInstrument(instrumentIndex) {
  const instrument = projectStore._instruments[instrumentIndex];
  if (!instrument || instrument.type !== INSTRUMENT_TYPE.GUITAR) throw codedError("notGuitar");
  return instrument;
}

/** Loads the guitar part's own score file with every track and finds the part's track in it. */
async function loadGuitarTrack(instrument) {
  const entry = projectStore.getPartScore(instrument);
  if (!entry?.file) throw codedError("noScore");

  await scoreService.loader.loadScore(entry.file, [-1]);
  const score = scoreService.loader.getScore();
  const tickCache = scoreService.loader.getApi()?.tickCache;
  if (!score || !tickCache) throw codedError("noScore");

  const count = score.tracks?.length || 0;
  const linked = Array.isArray(instrument.scoreTracks) ? instrument.scoreTracks : [];
  if (linked.length && linked.every((index) => Number.isInteger(index) && index >= 0 && index < count)) {
    return { score, trackIndex: linked[0], scoreName: entry.name };
  }

  // Parts imported before their tracks were recorded, or whose score was replaced: find the track by the notes.
  const ticksToSeconds = (tick, cache) => scoreService.extractor.ticksToSeconds(tick, cache);
  const groups = instrument.notesOriginal?.length ? instrument.notesOriginal : instrument.notes;
  const detected = detectScoreTracks(score, tickCache, groups, INSTRUMENT_TYPE.GUITAR, ticksToSeconds);
  if (!detected.trackIndexes.length || detected.coverage < MIN_TRACK_COVERAGE) throw codedError("trackNotFound");
  return { score, trackIndex: detected.trackIndexes[0], scoreName: entry.name };
}

/**
 * Which guitar techniques the part uses (the dialog asks what to do with them).
 *
 * @param {number} instrumentIndex
 * @returns {Promise<{ techniques: Record<string, number> }>}
 */
export async function inspectGuitarPart(instrumentIndex) {
  const instrument = guitarInstrument(instrumentIndex);
  try {
    const { score, trackIndex } = await loadGuitarTrack(instrument);
    return { techniques: countGuitarTechniques(score.tracks[trackIndex]) };
  } finally {
    scoreService.loader.clear();
  }
}

/**
 * Adds the piano part after the project's parts.
 *
 * @param {number} instrumentIndex - the guitar part
 * @param {{ octaveShift: number, techniques: 'map'|'remove' }} options
 * @returns {Promise<{ instrumentIndex: number, stats: object, chords: object }>} `chords`: the chord pass
 *   summary (the new part gets the song's chord names in concert pitch, src/services/chords)
 */
export async function generatePianoPart(instrumentIndex, options) {
  const guitar = guitarInstrument(instrumentIndex);
  const name = t("pianoPart.partName", { name: guitar.name || t("editPart.types.guitar") });

  let result;
  let stats;
  let scoreBytes;
  let chords;
  let scoreName;
  try {
    const loaded = await loadGuitarTrack(guitar);
    const { score, trackIndex } = loaded;
    scoreName = loaded.scoreName;
    // A Songsterr part keeps its capo on the part, not in the score: the piano plays the sounding pitch.
    const extraCapo = extraCapoFromProject(score, scoreName);
    const appended = appendPianoTrack(score, trackIndex, { ...options, name, pitchOffset: extraCapo.get(trackIndex) || 0 });
    stats = appended.stats;
    // The song's chord names on the new track (concert pitch), before the export the part is made from.
    chords = applyImportChords(score, [{ trackIndexes: [appended.trackIndex], type: INSTRUMENT_TYPE.PIANO }], {
      extraCapoByTrack: extraCapo,
    }).summary;
    scoreBytes = exportScoreGp7(score);

    const buffer = scoreBytes.buffer.slice(scoreBytes.byteOffset, scoreBytes.byteOffset + scoreBytes.byteLength);
    await scoreService.loader.loadScore(buffer, [-1]);
    result = await scoreService.calculateData(null, appended.trackIndex, INSTRUMENT_TYPE.PIANO, { useLoadedScore: true });
  } finally {
    scoreService.loader.clear();
  }

  const syncPoints = projectStore.getMultiSyncPoints().slice();
  const audioIds = Array.isArray(guitar.audioIds) ? guitar.audioIds.slice() : [];
  projectStore.addInstrument(
    INSTRUMENT_TYPE.PIANO,
    result.notes,
    result.sheets,
    [],
    JSON.parse(JSON.stringify(guitar.measures || result.measures || [])),
    440,
    0,
    name,
    [],
    audioIds,
    { sheetLayout: result.sheetLayout, scoreTracks: result.scoreTracks, scoreFile: guitar.scoreFile }
  );
  // addInstrument starts a fresh sync; this part follows the guitar's instead.
  projectStore.setMultiSyncPoints(syncPoints);

  const index = projectStore._instruments.length - 1;
  const piano = projectStore._instruments[index];
  piano.notes = applyTimeMap(result.notes, timeMapFromGroups(guitar.notes));
  piano.difficulty = suggestDifficultyLevel({ type: INSTRUMENT_TYPE.PIANO, notes: result.notes, beats: result.beats });

  // The guitar's score file now holds the new track (a Guitar Pro 7 file: `score.gp5` becomes `score.gp`, the parts
  // follow the name); the parts of that file keep their track numbers (the track is appended), other files stay.
  projectStore.replaceScoreFile(scoreName, new File([scoreBytes], "score.gp", { type: "application/octet-stream" }));

  try {
    const { loudnessCurve, loudnessCurveSource } = await generateInstrumentLoudnessCurve(audioIds, projectStore._audios);
    if (loudnessCurve) {
      piano.loudnessCurve = loudnessCurve;
      piano.loudnessCurveSource = loudnessCurveSource;
    }
  } catch (error) {
    console.warn("Loudness curve generation failed for the piano part:", error);
  }

  return { instrumentIndex: index, stats, chords };
}
