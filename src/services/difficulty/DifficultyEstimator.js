/**
 * Automatic difficulty of one arrangement (the manifest `instruments[].difficulty`, 0 Very Easy ... 4 Expert).
 *
 * score = calibration(intercept + sum w_i * z_i), z_i = (log1p(k_i * feature_i) - mean_i) / std_i, w_i >= 0.
 * The model (difficultyModel.js) is trained by tools/difficulty/train.py: guitar / bass on the official
 * Rocksmith 2014 ratings (SongDiffHard) plus Songsterr's track difficulty, piano on anchor pieces with
 * known pedagogical grades. `value` is on the Rocksmith SongDiffHard scale (about 0..1); `score` = value x 100.
 * Drums have their own model (difficultyModelDrums.js, tools/difficulty/train_drums.py: Songsterr's track
 * difficulty and the official Rock Band drum tier); their `value` is the share of the training parts the part is
 * harder than (0..1). Criteria and validation: docs/reference/difficulty-estimation.md.
 *
 * Relative imports only, so the module stays importable from plain Node (tools/).
 */
import { computeDifficultyFeatures } from './DifficultyFeatures.js';
import STRING_AND_PIANO_MODEL from './difficultyModel.js';
import DRUMS_DIFFICULTY_MODEL from './difficultyModelDrums.js';

/** Every kind's model: guitar / bass / piano from train.py, drums from train_drums.py. */
const DIFFICULTY_MODEL = {
  ...STRING_AND_PIANO_MODEL,
  models: { ...STRING_AND_PIANO_MODEL.models, drums: DRUMS_DIFFICULTY_MODEL.model },
};

/** The levels 0-4 in English, for the CLI tools; the editor shows them through its messages (editPart). */
export const DIFFICULTY_LEVEL_NAMES = ['Very Easy', 'Easy', 'Medium', 'Hard', 'Expert'];

/** Standardized features are clamped to this many standard deviations (one odd part must not dominate). */
const Z_CLAMP = 4;
/** Dimensions carrying less of the model's total weight are left out of the breakdown (their level is noise). */
const MIN_DIMENSION_SHARE = 0.05;

/** Human-readable names of the model dimensions (the "criteria"). */
export const DIFFICULTY_DIMENSIONS = {
  speed: 'Speed',
  fretting: 'Fretting hand',
  technique: 'Techniques',
  rhythm: 'Rhythm',
  chords: 'Chords',
  material: 'Amount of material',
  hands: 'Hands',
  feet: 'Feet',
  kit: 'Around the kit',
  coordination: 'Coordination',
};

/** Manifest `instruments[].type` (0 piano, 1 guitar, 2 bass, 4 drums) -> model kind. */
export function kindForInstrumentType(type) {
  if (Number(type) === 0) return 'piano';
  if (Number(type) === 2) return 'bass';
  if (Number(type) === 4) return 'drums';
  return 'guitar';
}

/** True when the model rates parts of this kind. */
export function hasDifficultyModel(kind, model = DIFFICULTY_MODEL) {
  return Boolean(model?.models?.[kind]);
}

const levelOf = (value, cuts) => cuts.filter((c) => value >= c).length;

/**
 * @param {{ notes: Array<object>, beats?: Array<object>, kind: 'guitar'|'bass'|'piano'|'drums' }} input
 *   notes - notes.json `notes[]` groups; beats - manifest `_beats` (or flat [{ time, downbeat }])
 * @param {object} [model]
 * @returns {null | {
 *   kind: string, level: number, levelName: string, score: number, value: number,
 *   dimensions: Array<{ id: string, name: string, level: number, contribution: number }>, (level 0-4 = where this
 *     dimension's contribution falls among the training parts; dimensions under MIN_DIMENSION_SHARE are omitted)
 *   reasons: Array<{ feature: string, dimension: string, contribution: number }>,
 *   features: Record<string, number>
 * }} null when the part has too few notes
 */
export function estimateDifficulty({ notes, beats = [], kind }, model = DIFFICULTY_MODEL) {
  const m = model.models[kind];
  if (!m) throw new Error(`No difficulty model for "${kind}"`);
  const features = computeDifficultyFeatures({ groups: notes, beats, kind });
  if (!features) return null;

  let linear = m.intercept;
  const byDimension = {};
  const reasons = [];
  for (const f of m.features) {
    const x = Math.log1p(Math.max(0, Number(features[f.name]) || 0) * f.k);
    const z = Math.max(-Z_CLAMP, Math.min(Z_CLAMP, (x - f.mean) / f.std));
    const contribution = f.weight * z;
    linear += contribution;
    byDimension[f.dimension] = (byDimension[f.dimension] ?? 0) + contribution;
    reasons.push({ feature: f.name, dimension: f.dimension, contribution });
  }
  const value = m.calibration.a + m.calibration.b * linear;
  const level = levelOf(value, m.levelCuts);

  const dimensions = Object.entries(byDimension)
    .filter(([id]) => (m.dimensionShare?.[id] ?? 1) >= MIN_DIMENSION_SHARE)
    .map(([id, contribution]) => ({
      id,
      name: DIFFICULTY_DIMENSIONS[id] ?? id,
      level: levelOf(contribution, m.dimensionCuts[id] ?? [0, 0, 0, 0]),
      contribution,
    }))
    .sort((a, b) => b.contribution - a.contribution);
  reasons.sort((a, b) => b.contribution - a.contribution);

  return {
    kind,
    level,
    levelName: DIFFICULTY_LEVEL_NAMES[level],
    score: Math.round(Math.max(0, Math.min(1, value)) * 100),
    value,
    dimensions,
    reasons: reasons.slice(0, 5),
    features,
  };
}

/**
 * Level (0-4) to preselect as `difficulty` for a freshly imported part. Returns 0 (the old default)
 * when the part is too short to rate, its kind has no model (drums) or the estimate throws: an import
 * must never fail because of it.
 *
 * @param {{ type: number, notes: Array<object>, beats?: Array<object> }} part - manifest type, notes.json groups, `_beats`
 * @returns {number}
 */
export function suggestDifficultyLevel({ type, notes, beats = [] }) {
  const kind = kindForInstrumentType(type);
  if (!hasDifficultyModel(kind)) return 0;
  try {
    return estimateDifficulty({ notes: notes ?? [], beats, kind })?.level ?? 0;
  } catch (error) {
    console.warn('Difficulty estimate failed, keeping Very Easy:', error);
    return 0;
  }
}

/**
 * Convenience wrapper for a project / manifest instrument ({ type, notes }) and the song's `_beats`.
 *
 * @param {{ type: number, notes: Array<object> }} instrument
 * @param {Array<object>} beats
 */
export function estimateInstrumentDifficulty(instrument, beats) {
  const kind = kindForInstrumentType(instrument?.type);
  if (!hasDifficultyModel(kind)) return null;
  return estimateDifficulty({ notes: instrument?.notes ?? [], beats, kind });
}
