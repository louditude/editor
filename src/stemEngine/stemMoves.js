/**
 * "No guitar: move its sound to Bass" (owner, 2026-10-30; every stem but Other since 2026-12-06). Pure: used by
 * the dialogs (src/components/StemMoveOptions.vue) and tests. A moves object uses the stem engine's names:
 * { guitar: 'bass' }; `demucs_sidecar/cli.py` adds the stem to its target and writes no file for it.
 */
import { STEM_MOVE_SOURCES, STEM_MOVE_TARGETS } from '../constants/stemAudio.js';

/** The target a newly ticked stem starts with: no part plays Other, so nothing else gets muted with it. */
const DEFAULT_TARGET = 'other';

const engineName = (role) => role.toLowerCase();

/** Stems the song can say it does not have, by engine name. */
export const STEM_MOVE_NAMES = Object.freeze(STEM_MOVE_SOURCES.map(engineName));

/** Where a stem's sound can go: not to itself, not to a stem that is gone as well. */
export function stemMoveTargets(stem, moves) {
  return STEM_MOVE_TARGETS.filter((role) => engineName(role) !== stem && !moves[engineName(role)]);
}

/**
 * Ticks or unticks "the song has no <stem>". A stem that goes away cannot take the sound of another:
 * those moves fall back to the default target.
 * @param {Record<string, string>} moves
 * @param {string} stem
 * @param {boolean} absent
 * @returns {Record<string, string>} new moves
 */
export function setStemAbsent(moves, stem, absent) {
  const next = { ...moves };
  if (!absent) {
    delete next[stem];
    return next;
  }
  next[stem] = DEFAULT_TARGET;
  for (const [source, target] of Object.entries(next)) {
    if (target === stem) next[source] = DEFAULT_TARGET;
  }
  return next;
}
