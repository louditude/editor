/**
 * Which separation model a song gets, from the engine's speed probe. Pure: used by the
 * renderer dialog (src/components/StemSplit.vue) and the command-line import.
 */

export const STEM_MODEL_BEST = 'sw';
export const STEM_MODEL_FAST = 'htdemucs_6s';

/** Best quality runs without asking when this computer finishes the song within this time. */
export const BEST_QUALITY_AUTO_LIMIT_SECONDS = 20 * 60;

/**
 * @param {{ models?: Record<string, { estimateSeconds?: number }> }} probe result of `probe`
 * @param {number} [limitSeconds] tests: 0 always asks (`MUSIC_EDITOR_STEM_AUTO_LIMIT_SECONDS`)
 * @returns {string|null} the model to run without asking, or null when the user chooses
 */
export function autoStemModel(probe, limitSeconds = BEST_QUALITY_AUTO_LIMIT_SECONDS) {
  const best = probe?.models?.[STEM_MODEL_BEST]?.estimateSeconds;
  if (!Number.isFinite(best)) return STEM_MODEL_FAST;
  return best <= limitSeconds ? STEM_MODEL_BEST : null;
}

/** "about 2 h 30 min", "about 15 min", "under a minute". */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 60) return 'under a minute';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `about ${hours} h ${rest} min` : `about ${hours} h`;
}

/** "3.6 GB", "750 MB". */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}
