/**
 * A part's hand adjustment of the game's leveling target (owner 2026-11-11, formats/sngzip.md § loudnessAdjust).
 *
 * The game levels the player's instrument to a target loudness (one level per preset zone plus the presence
 * offset, game ADR 0029 / 0030). Three values of the part change that target:
 *   - `offsetDb`: added to it (the curve drawn higher or lower by as much);
 *   - `manual` + `manualLufs`: a constant level of the owner's choice (a second line on the graph);
 *   - `manualMix` (0..1): how much of the constant level is taken while `manual` is on.
 * Target = (1 − m) · (game target + offsetDb) + m · manualLufs, m = manual ? manualMix : 0.
 *
 * Pure: the store, the Part dialog and Node tests import it.
 */

export const LOUDNESS_ADJUST_OFFSET = { min: -12, max: 12, step: 0.5 };
export const LOUDNESS_ADJUST_MANUAL = { min: -40, max: -6, step: 0.5 };
/** The manual level a part starts from when it has no curve to take its average from. */
export const DEFAULT_MANUAL_LUFS = -16;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, digits) => {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
};
const finite = (v, fallback) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : fallback);

/**
 * Every field filled in, clamped and rounded. Anything missing or broken (old packages have no field) takes its
 * default, which leaves the game's target as it is.
 * @param {object|null|undefined} value
 * @returns {{ offsetDb: number, manual: boolean, manualLufs: number, manualMix: number }}
 */
export function normalizeLoudnessAdjust(value) {
  const v = value && typeof value === "object" ? value : {};
  return {
    offsetDb: round(clamp(finite(v.offsetDb, 0), LOUDNESS_ADJUST_OFFSET.min, LOUDNESS_ADJUST_OFFSET.max), 1),
    manual: v.manual === true,
    manualLufs: round(clamp(finite(v.manualLufs, DEFAULT_MANUAL_LUFS), LOUDNESS_ADJUST_MANUAL.min, LOUDNESS_ADJUST_MANUAL.max), 1),
    manualMix: round(clamp(finite(v.manualMix, 1), 0, 1), 2),
  };
}

/** True when the adjustment changes nothing (no offset, manual off). */
export function isNeutralLoudnessAdjust(value) {
  const n = normalizeLoudnessAdjust(value);
  return n.offsetDb === 0 && !n.manual;
}

/**
 * What goes into the manifest: the normalized object, or null when it changes nothing (the field is then left
 * out, so a part nobody adjusted is saved exactly as before).
 */
export function serializeLoudnessAdjust(value) {
  return isNeutralLoudnessAdjust(value) ? null : normalizeLoudnessAdjust(value);
}

/** The adjusted target for a base level (LUFS). */
export function adjustedLufs(baseLufs, value) {
  const n = normalizeLoudnessAdjust(value);
  const m = n.manual ? n.manualMix : 0;
  return (1 - m) * (baseLufs + n.offsetDb) + m * n.manualLufs;
}
