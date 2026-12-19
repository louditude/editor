/**
 * A part's note speed on the game's 3D highway (owner 2026-12-08, game ADR 0121, docs/formats/sngzip.md § noteSpeed).
 *
 * 1 = 100 %. The game multiplies it with the player's own Note Speed setting: the notes fly faster or slower while the
 * highway keeps its length, so faster notes show up later. Packages without the field (older songs) play at 100 %.
 *
 * Pure: the store, the Part dialog and Node tests import it.
 */

export const NOTE_SPEED = { min: 0.3, max: 3, step: 0.05, default: 1 };

/**
 * Clamped to 30..300 % and rounded to whole percents; missing or broken = 100 %.
 * @param {unknown} value
 * @returns {number}
 */
export function normalizeNoteSpeed(value) {
  const n = Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(n) || n <= 0) {
    return NOTE_SPEED.default;
  }
  return Math.round(Math.min(NOTE_SPEED.max, Math.max(NOTE_SPEED.min, n)) * 100) / 100;
}

/**
 * The manifest field: `{ noteSpeed }`, or nothing at 100 % (the game reads a missing field as 100 %).
 * @param {unknown} value
 * @returns {{ noteSpeed?: number }}
 */
export function serializeNoteSpeed(value) {
  const speed = normalizeNoteSpeed(value);
  return speed === NOTE_SPEED.default ? {} : { noteSpeed: speed };
}
