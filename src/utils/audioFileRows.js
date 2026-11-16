/**
 * Rules of the audio file list (src/components/AudioFileList.vue), shared by New song and the Songsterr import's
 * own audio. Pure; tests/audio-file-rows.js.
 *
 * A row: { id, file, name, autoName, seconds } — `seconds` is null while the file is measured, NaN when it cannot
 * be read.
 */

/** The file picker's filter. */
export const AUDIO_ACCEPT = ".mp3,.wav,.ogg,.flac,.m4a,audio/*";
const AUDIO_EXTENSIONS = /\.(mp3|wav|ogg|flac|m4a)$/i;

/** Tracks of one mix are the same length; more apart than this is worth a word. */
export const LENGTH_TOLERANCE_SECONDS = 2;

export function isAudioFile(file) {
  return Boolean(file) && (String(file.type).startsWith("audio/") || AUDIO_EXTENSIONS.test(String(file.name)));
}

/**
 * Whether each row gets a track name field: several tracks, or a list that needs several (New song's stems).
 * One file of the Songsterr import is the "Full song" and needs no name.
 */
export function showsTrackNames({ multiple, minTracks = 1, count }) {
  return Boolean(multiple) && (minTracks > 1 || count > 1);
}

/** The list can go on: every file read, between minTracks and maxTracks of them, each named when names show. */
export function audioRowsReady(rows, { multiple = false, minTracks = 1, maxTracks = 1 } = {}) {
  const list = rows || [];
  if (list.some((row) => row.seconds === null || Number.isNaN(row.seconds))) return false;
  const max = multiple ? maxTracks : 1;
  if (list.length < Math.max(1, minTracks) || list.length > max) return false;
  if (showsTrackNames({ multiple, minTracks, count: list.length }) && list.some((row) => !String(row.name).trim())) return false;
  return true;
}

/** The shortest and longest of the lengths read, when they are more than LENGTH_TOLERANCE_SECONDS apart; else null. */
export function lengthSpread(rows) {
  const lengths = (rows || []).map((row) => row.seconds).filter((seconds) => Number.isFinite(seconds));
  if (lengths.length < 2) return null;
  const shortest = Math.min(...lengths);
  const longest = Math.max(...lengths);
  return longest - shortest > LENGTH_TOLERANCE_SECONDS ? { shortest, longest } : null;
}

/** Moves the row at `from` to `to` in place (the list's order is the order of the audio tracks). */
export function moveRowInPlace(rows, from, to) {
  if (from === to || from < 0 || from >= rows.length) return;
  rows.splice(Math.max(0, Math.min(to, rows.length - 1)), 0, ...rows.splice(from, 1));
}

/** "3:07" */
export function formatLength(seconds) {
  if (!Number.isFinite(seconds)) return "";
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
