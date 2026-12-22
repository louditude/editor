/**
 * Which audio tracks each part plays over, guessed from the names: the first answer of "Which part plays over
 * which track" (src/components/Modals/PartTracks.vue, game ADR 0084). The game turns a part's tracks down while
 * the part is played. Pure; tests/song-checklist.js.
 */
import { INSTRUMENT_TYPE } from "../constants/instrumentTypes.js";

/** Track roles by name, checked in this order ("Bass guitar" is bass, "Lead vocals" is vocals). */
const TRACK_ROLES = [
  ["drums", /drum|perc|kit\b|batter|schlag|ударн|бараб/i],
  ["bass", /bass|basse|bajo|бас/i],
  ["vocals", /voc|voice|vox|sing|chant|stimme|voz|вокал|голос/i],
  ["keys", /piano|key|synth|organ|rhodes|клав|пиан|фортеп/i],
  ["guitar", /guit|gtr|gitar|гит/i],
];

const PART_ROLE = {
  [INSTRUMENT_TYPE.DRUMS]: "drums",
  [INSTRUMENT_TYPE.BASS]: "bass",
  [INSTRUMENT_TYPE.PIANO]: "keys",
  [INSTRUMENT_TYPE.GUITAR]: "guitar",
};

/** Words that do not tell two guitars apart. */
const GENERIC_WORDS = new Set(["guitar", "guitars", "gtr", "gt", "git", "track", "part", "the", "and", "stem"]);

/** @returns {string|null} drums | bass | vocals | keys | guitar */
export function trackRole(name) {
  const text = String(name || "");
  const found = TRACK_ROLES.find(([, pattern]) => pattern.test(text));
  return found ? found[0] : null;
}

function words(name) {
  return String(name || "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !GENERIC_WORDS.has(word));
}

/** Part roles by the stem engine's names, as the "song has no ..." choices use them (src/stemEngine/stemMoves.js). */
const ROLE_STEM = { drums: "drums", bass: "bass", keys: "piano", guitar: "guitar" };

/**
 * guessPartTracks for a song the editor split: a part whose instrument the song "does not have" plays over the
 * track that took its sound.
 * @param {{ type: number, name?: string }[]} parts
 * @param {string[]} trackNames
 * @param {Record<string, string>} [stemMoves] { guitar: "bass" }
 * @returns {number[][]}
 */
export function guessSplitPartTracks(parts, trackNames, stemMoves = {}) {
  return guessPartTracks(parts, trackNames).map((tracks, index) => {
    const target = stemMoves[ROLE_STEM[PART_ROLE[parts[index]?.type]]];
    return tracks.length || !target ? tracks : stemTracks(trackNames, target);
  });
}

/**
 * The track the lyrics of a song the editor split are sung on: Vocals, or the one that took its sound.
 * @param {string[]} trackNames
 * @param {Record<string, string>} [stemMoves]
 * @returns {number[]}
 */
export function splitLyricsTracks(trackNames, stemMoves = {}) {
  return stemTracks(trackNames, stemMoves.vocals || "vocals");
}

/** The track with a stem's name ("bass" -> Bass). */
function stemTracks(trackNames, stem) {
  const track = trackNames.findIndex((name) => String(name || "").toLowerCase() === stem);
  return track >= 0 ? [track] : [];
}

/**
 * @param {{ type: number, name?: string }[]} parts
 * @param {string[]} trackNames audio track names, in track order
 * @returns {number[][]} per part, the indices of the tracks it plays over ([] = none found)
 */
export function guessPartTracks(parts, trackNames) {
  const roles = (trackNames || []).map(trackRole);
  const tracksOf = (role) => roles.map((r, index) => (r === role ? index : -1)).filter((index) => index >= 0);
  const result = (parts || []).map((part) => {
    const role = PART_ROLE[part?.type];
    return role && role !== "guitar" ? tracksOf(role) : [];
  });

  // Guitars: a word both names share ("Lead", "Rhythm", "1"), else one track each in order, else all of them.
  const guitarTracks = tracksOf("guitar");
  const guitarParts = (parts || []).map((part, index) => (PART_ROLE[part?.type] === "guitar" ? index : -1)).filter((index) => index >= 0);
  if (!guitarTracks.length || !guitarParts.length) return result;
  if (guitarTracks.length === 1) {
    guitarParts.forEach((index) => (result[index] = [...guitarTracks]));
    return result;
  }
  // The tracks sharing the most words ("electric guitar (lead)" has one word with "electric guitar (arpeggios)").
  const matches = guitarParts.map((partIndex) => {
    const partWords = words(parts[partIndex].name);
    const scores = guitarTracks.map((track) => words(trackNames[track]).filter((word) => partWords.includes(word)).length);
    const best = Math.max(...scores);
    return best > 0 ? guitarTracks.filter((_, k) => scores[k] === best) : [];
  });
  const anyMatch = matches.some((tracks) => tracks.length > 0);
  guitarParts.forEach((partIndex, k) => {
    if (matches[k].length) result[partIndex] = matches[k];
    else if (!anyMatch && guitarParts.length === guitarTracks.length) result[partIndex] = [guitarTracks[k]];
    else result[partIndex] = [...guitarTracks];
  });
  return result;
}
