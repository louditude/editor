/**
 * What an importer hands back: a "song draft" (docs/architecture/importers.md), the parts a song is made of. The
 * editor builds the project from it (SongDraftImportService.js), the same way for every importer.
 *
 * The draft comes from code the editor does not trust, so this reads the known fields only, with their types and
 * limits, and throws a coded error on anything that cannot make a song. Files are checked by whoever opens them
 * (alphaTab, the browser's decoder), like the files a user picks.
 *
 * Pure: runs in Node (tests).
 */
import { INSTRUMENT_TYPE } from "../constants/instrumentTypes.js";
import { STEM_MOVE_NAMES, stemMoveTargets } from "../stemEngine/stemMoves.js";
import { cleanText, importerError } from "./packageFormat.js";

export const PART_TYPES = Object.freeze({
  guitar: INSTRUMENT_TYPE.GUITAR,
  bass: INSTRUMENT_TYPE.BASS,
  piano: INSTRUMENT_TYPE.PIANO,
  drums: INSTRUMENT_TYPE.DRUMS,
});

/** Score files alphaTab reads, by extension. */
const SCORE_NAME = /\.(gp|gp3|gp4|gp5|gpx|xml|musicxml|mxl|atex)$/i;
const MB = 1024 * 1024;
const LIMITS = Object.freeze({ audios: 24, audioBytes: 1024 * MB, dataChars: 32 * MB, scoreBytes: 64 * MB, coverBytes: 32 * MB, parts: 32, bars: 5000, presets: 400, lyrics: 8, songs: 1000 });

function bad(detail) {
  return importerError("badSong", `The importer returned a song the editor cannot use: ${detail}`, { detail });
}

function string(value, max = 300) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return cleanText(value).slice(0, max);
}

function list(value, field, max) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw bad(`${field} is not a list`);
  if (value.length > max) throw bad(`${field} has more than ${max} entries`);
  return value;
}

/** A Blob, or bytes made into one; null when there is none. */
function blob(value, field, max, type) {
  if (value === undefined || value === null) return null;
  const data = value instanceof Blob ? value
    : value instanceof ArrayBuffer || ArrayBuffer.isView(value) ? new Blob([value], { type })
      : null;
  if (!data) throw bad(`${field} is not a file`);
  if (!data.size) throw bad(`${field} is empty`);
  if (data.size > max) throw bad(`${field} is too big`);
  return data;
}

/**
 * What the stem options element (StemSplitOptions.vue) gave the importer, handed back in the draft.
 * @returns {{ split: boolean, guitars: boolean, moves: Record<string, string> }|null} null = it had none
 */
export function readStemOptions(raw) {
  if (!raw || typeof raw !== "object") return null;
  const asked = raw.moves && typeof raw.moves === "object" ? raw.moves : {};
  const moves = STEM_MOVE_NAMES.filter((stem) => stemMoveTargets(stem, asked).some((role) => role.toLowerCase() === asked[stem]));
  return { split: raw.split === true, guitars: raw.guitars === true, moves: Object.fromEntries(moves.map((stem) => [stem, asked[stem]])) };
}

/** Plain JSON data only: no functions, no prototypes, whatever the message carried. */
function plain(value, field) {
  let json;
  try {
    json = JSON.stringify(value ?? null);
  } catch {
    throw bad(`${field} is not plain data`);
  }
  if (json.length > LIMITS.dataChars) throw bad(`${field} is too big`);
  return JSON.parse(json);
}

/** What the player chose in an importer's own options for a batch, handed back to it with every song. */
export const readBatchOptions = (raw) => plain(raw, "the options");

/**
 * @param {object} raw - the importer's answer
 * @returns {object} the checked draft
 */
export function readSongDraft(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw bad("it is not an object");

  const audio = list(raw.audio, "audio", LIMITS.audios).map((entry, index) => {
    const file = blob(entry?.file, `audio[${index}].file`, LIMITS.audioBytes, "audio/mpeg");
    if (!file) throw bad(`audio[${index}].file is missing`);
    return { file, name: string(entry.name, 80) };
  });
  if (!audio.length) throw importerError("noAudio", "The song has no recording");
  if (audio.reduce((sum, { file }) => sum + file.size, 0) > LIMITS.audioBytes) throw bad("audio is too big");

  const scoreName = string(raw.score?.name, 120).replace(/^.*[\\/]/, "");
  const scoreFile = blob(raw.score?.file, "score.file", LIMITS.scoreBytes, "application/octet-stream");
  if (!scoreFile || !SCORE_NAME.test(scoreName)) throw bad("score is missing, or its name says no known format");

  const parts = list(raw.parts, "parts", LIMITS.parts).map((entry, index) => {
    const type = Object.hasOwn(PART_TYPES, entry?.type) ? PART_TYPES[entry.type] : undefined;
    if (type === undefined) throw bad(`parts[${index}].type is not guitar, bass, piano or drums`);
    const tracks = list(entry.tracks, `parts[${index}].tracks`, 16);
    if (!tracks.length || tracks.some((track) => !Number.isInteger(track) || track < 0 || track > 255)) {
      throw bad(`parts[${index}].tracks is not a list of track numbers`);
    }
    const hands = list(entry.hands, `parts[${index}].hands`, 16).map((hand) => (hand === "R" || hand === "L" ? hand : null));
    const capo = Number(entry.capo) || 0;
    const audioIds = list(entry.audioIds, `parts[${index}].audioIds`, LIMITS.audios).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
    return {
      name: string(entry.name, 60),
      type,
      tracks,
      hands: type === INSTRUMENT_TYPE.PIANO && hands.length === tracks.length ? hands : null,
      capo: Number.isInteger(capo) && capo > 0 && capo <= 24 ? capo : 0,
      presets: plain(list(entry.presets, `parts[${index}].presets`, LIMITS.presets), `parts[${index}].presets`),
      audioIds,
    };
  });
  if (!parts.length) throw bad("parts is empty");

  const barStarts = list(raw.barStarts, "barStarts", LIMITS.bars).map(Number);
  if (barStarts.some((time, index) => !Number.isFinite(time) || time < 0 || (index > 0 && time < barStarts[index - 1]))) {
    throw bad("barStarts is not a rising list of seconds");
  }

  const a4 = Number(raw.a4);
  return {
    title: string(raw.title),
    artist: string(raw.artist),
    album: string(raw.album),
    year: string(raw.year, 10),
    credits: string(raw.credits, 2000),
    author: string(raw.author, 60),
    cover: blob(raw.cover, "cover", LIMITS.coverBytes, "image/png"),
    preview: blob(raw.preview, "preview", LIMITS.coverBytes, "audio/mpeg"),
    audio,
    stems: readStemOptions(raw.stems),
    score: { file: scoreFile, name: scoreName },
    parts,
    barStarts,
    a4: Number.isFinite(a4) && a4 >= 380 && a4 <= 500 ? a4 : 440,
    lyrics: plain(list(raw.lyrics, "lyrics", LIMITS.lyrics), "lyrics"),
    findAlbum: raw.findAlbum === true,
    notice: string(raw.notice, 200),
    // For a batch (batch/batchImport.js): how many songs the file holds, and what is wrong with a badly made one.
    songs: Number.isInteger(raw.songs) && raw.songs > 1 ? Math.min(raw.songs, LIMITS.songs) : 1,
    broken: string(raw.broken, 200),
  };
}
