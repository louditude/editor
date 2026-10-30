/**
 * Song length rules (game T-259, 2026-10-28), without the browser: the length of a song is the length of its audio,
 * the longest track. `manifestMeta.seconds` is where the game ends the song, so a Songsterr clip's last bar point
 * (It's My Life: 274 s on a 224.5 s recording, ~50 s of silence) or a typed value never decides it.
 * The decoding side is src/services/SongLengthService.js.
 */
// Relative and dependency-free: tools/song-length-refresh and tests/song-length.js run this module in plain Node.
import { t } from "../i18n/t.js";

/** Tracks further apart than this are reported: stems of one recording match to the sample. */
export const TRACK_LENGTH_MISMATCH_SECONDS = 1;

/** Seconds as the manifest stores them: a number, millisecond precision. */
export function roundSongSeconds(seconds) {
  return Math.round(Number(seconds) * 1000) / 1000;
}

/**
 * @param {Array<{ seconds: number|null }>} tracks
 * @returns {number|null} the longest track, null when none was measured
 */
export function songSecondsFromTracks(tracks) {
  const lengths = (tracks || []).map((track) => track?.seconds).filter((value) => Number.isFinite(value) && value > 0);
  return lengths.length ? roundSongSeconds(Math.max(...lengths)) : null;
}

/** 224.514 -> "3:44.5" (`decimal`: the language's separator in the editor); anything else -> "unknown". */
export function formatSongLength(seconds, decimal = ".") {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) {
    return "unknown";
  }
  const tenths = Math.round(value * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0").replace(".", decimal)}`;
}

/**
 * Notes of one part that start at or after `seconds` (the game stops the song before them).
 *
 * @param {object} instrument - project store instrument (`notes` = note groups, `g` = their notes)
 * @param {number} seconds
 * @returns {{ count: number, first: number|null }}
 */
export function notesAfterEnd(instrument, seconds) {
  let count = 0;
  let first = null;
  for (const group of instrument?.notes || []) {
    for (const note of group?.g || []) {
      const time = Number(note?.time ?? group.time);
      if (Number.isFinite(time) && time >= seconds) {
        count++;
        first = first === null ? time : Math.min(first, time);
      }
    }
  }
  return { count, first };
}

/**
 * English warnings for plain Node (the CLI, the tests), where `t` returns the key; the editor shows
 * songInfo.lengthWarnings.* in its language.
 */
const ENGLISH_WARNINGS = {
  unreadable: ({ name, error }) => `Audio "${name}" could not be read (${error}).`,
  unknownError: () => "unknown error",
  notMeasured: () => "The song length could not be measured from the audio: it was left as it was.",
  tracksDiffer: ({ list }) => `The audio tracks differ in length (${list}): the song ends with the longest one.`,
  notesAfterEnd: ({ part, count, from, end }) => `Part "${part}": ${count} note(s) from ${from} start after `
    + `the audio ends (${end}), the game stops the song before them. Check the sync points.`,
};

function warningText(id, params = {}, count) {
  const key = `songInfo.lengthWarnings.${id}`;
  const text = count === undefined ? t(key, params) : t(key, params, count);
  return text === key ? ENGLISH_WARNINGS[id](params) : text;
}

/**
 * What a save reports about the length (the save still goes on): unreadable tracks, tracks of different lengths,
 * parts with notes after the end of the audio.
 *
 * @param {{ seconds: number|null, tracks: Array<{ name: string, seconds: number|null, error?: string }> }} measured
 * @param {object[]} instruments - project store instruments
 * @returns {string[]}
 */
export function songLengthWarnings(measured, instruments) {
  const warnings = [];
  const tracks = measured?.tracks || [];
  const seconds = measured?.seconds ?? null;

  tracks
    .filter((track) => !Number.isFinite(track.seconds))
    .forEach((track) => warnings.push(warningText("unreadable", {
      name: track.name,
      error: track.error || warningText("unknownError"),
    })));
  if (seconds === null) {
    if (tracks.length) {
      warnings.push(warningText("notMeasured"));
    }
    return warnings;
  }

  const measuredTracks = tracks.filter((track) => Number.isFinite(track.seconds));
  const shortest = Math.min(...measuredTracks.map((track) => track.seconds));
  if (seconds - shortest > TRACK_LENGTH_MISMATCH_SECONDS) {
    const list = measuredTracks.map((track) => `${track.name} ${formatSongLength(track.seconds)}`).join(", ");
    warnings.push(warningText("tracksDiffer", { list }));
  }

  (instruments || []).forEach((instrument, index) => {
    const { count, first } = notesAfterEnd(instrument, seconds);
    if (count) {
      warnings.push(warningText("notesAfterEnd", {
        part: instrument?.name || index + 1,
        count,
        from: formatSongLength(first),
        end: formatSongLength(seconds),
      }, count));
    }
  });
  return warnings;
}
