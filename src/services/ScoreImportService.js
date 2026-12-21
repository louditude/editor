import { scoreService } from "@/services/ScoreService";
import { projectStore } from "@/store/project";
import { generateInstrumentLoudnessCurve } from "@/utils/loudnessAnalysis";
import { suggestDifficultyLevel } from "@/services/difficulty/DifficultyEstimator";
import { INSTRUMENT_TYPE, isLeveledInstrumentType } from "@/constants/instrumentTypes";
import { isPercussionTrack } from "@/services/drums/drumHits";
import { scoreTrackRole } from "@/utils/scoreTracks";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function resolveInstrumentTypeFromTrack(track, fallbackName = "") {
  if (isPercussionTrack(track)) return INSTRUMENT_TYPE.DRUMS;
  const role = scoreTrackRole({ name: track?.name || fallbackName, program: track?.playbackInfo?.program,
    tuning: track?.staves?.[0]?.tuning });
  return role === "bass" ? INSTRUMENT_TYPE.BASS : INSTRUMENT_TYPE.GUITAR;
}

/**
 * Adds one part to the project from a score track.
 *
 * `trackIndexes` (2+ entries) builds a single part out of several tracks, e.g.
 * a piano written as separate left-hand and right-hand tracks; their notes are
 * merged and the sheets show them together. It needs the score already loaded
 * with all tracks (`useLoadedScore: true`).
 *
 * Capo: the part gets the staff's capo (Guitar Pro) as it is; alphaTab keeps the open
 * strings in the staff tuning and the capo in the notes' pitches. `extraCapo` is a capo the score does
 * not carry (some tabs: frets relative to the capo, no staff capo); it is added to the part's capo and
 * lowers its open strings.
 *
 * `trackHands` ("R" / "L" / null per entry of `trackIndexes`): the hands the author picked for a keys part made of
 * several tracks (an importer's window); without it they come from the track names or the pitch.
 *
 * `sheetLyrics` (sheetLyricSyllables() of the song, from an importer): drawn on the part's sheet with the notes.
 */
export async function importTrackToProject({
  source,
  trackIndex,
  trackIndexes = null,
  trackHands = null,
  instrumentType,
  extraCapo = 0,
  trackName = "",
  presets = [],
  hz = 440,
  audioIds = [],
  useLoadedScore = false,
  sheetLyrics = null,
}) {
  const isMerged = Array.isArray(trackIndexes) && trackIndexes.length > 1;
  if (isMerged && !useLoadedScore) {
    throw new Error("Merging tracks needs the score loaded with all tracks (useLoadedScore).");
  }

  const result = isMerged
    ? await scoreService.calculateMergedData(trackIndexes, instrumentType, {
        trackHands: Array.isArray(trackHands) ? trackHands : undefined,
        sheetLyrics,
      })
    : await scoreService.calculateData(source, trackIndex, instrumentType, {
        useLoadedScore,
        sheetLyrics,
      });
  // A drum staff may still carry a default string tuning; drums have none.
  let tuning = Array.isArray(result?.tuning) && instrumentType !== INSTRUMENT_TYPE.DRUMS ? result.tuning : [];

  if (extraCapo > 0 && tuning.length > 0) {
    tuning = tuning.map((value) => Math.max(0, Number(value) - extraCapo));
  }
  const capo = (Number(result?.capo) || 0) + (Number(extraCapo) || 0);

  projectStore.addInstrument(
    instrumentType,
    result.notes,
    result.sheets,
    tuning,
    result.measures,
    hz,
    capo,
    trackName,
    presets,
    audioIds,
    {
      sheetLayout: result.sheetLayout,
      scoreTracks: result.scoreTracks,
    }
  );

  const instrumentIndex = projectStore._instruments.length - 1;

  // Preselect the difficulty from the notes (the author can change it in Edit Instrument).
  // The track's own score beats, not the project's: those may already be synced to audio.
  projectStore._instruments[instrumentIndex].difficulty = suggestDifficultyLevel({
    type: instrumentType,
    notes: result.notes,
    beats: result?.beats,
  });

  // The song's bars are its first part's. Bars left by parts deleted since may be another score's.
  if (instrumentIndex === 0) {
    projectStore.setBeats([]);
    projectStore.setBeatsOriginal([]);
  }
  projectStore.initializeBeatsIfEmpty(clone(result?.beats));

  // The curve is the game's leveling target: guitar and bass only (keys and drums are never leveled).
  if (isLeveledInstrumentType(instrumentType)) {
    try {
      const { loudnessCurve, loudnessCurveSource } = await generateInstrumentLoudnessCurve(
        audioIds,
        projectStore._audios
      );
      if (loudnessCurve) {
        projectStore._instruments[instrumentIndex].loudnessCurve = loudnessCurve;
        projectStore._instruments[instrumentIndex].loudnessCurveSource = loudnessCurveSource;
      }
    } catch (error) {
      console.warn("Loudness curve generation failed during import:", error);
    }
  }

  return {
    instrumentIndex,
    result,
  };
}
