/**
 * What the score tracks of an imported notes file are (src/components/Modals/ImportInstrument.vue): the instrument
 * from the name, the MIDI program and the strings, and piano hands written as two tracks. The Songsterr import
 * decides from Songsterr's own data (src/songsterr/client.js, Full edition only). Pure; tests/song-checklist.js.
 */
import { INSTRUMENT_TYPE } from "../constants/instrumentTypes.js";

// Checked in this order: "Bass guitar" is a bass, "Synth bass" too, "Guitar synth" a guitar.
const NAME_ROLES = [
  ["vocals", /vocal|voice|\bvox\b|\bvoz\b|stimme|\bchant|lyric|вокал|голос|спів/i],
  ["bass", /\bbass\b|\bbajo\b|\bбас/i],
  ["guitar", /guit|gtr|gitar|гит|гіт/i],
  ["piano", /piano|\bkeys?\b|keyboard|organ|synth|rhodes|клав|пиан|піан|фортеп|орган|синт/i],
];

/**
 * @param {{ name?: string|null, isPercussion?: boolean, program?: number|null, stringCount?: number }} track
 *   program: General MIDI, 0-based. alphaTab reports a made-up tuning for keyboards, so strings come last.
 * @returns {"guitar"|"bass"|"piano"|"drums"|"vocals"|"other"}
 */
export function scoreTrackRole({ name, isPercussion, program, stringCount = 0 }) {
  if (isPercussion) return "drums";
  const named = NAME_ROLES.find(([, pattern]) => pattern.test(String(name || "")));
  if (named) return named[0];
  if (Number.isInteger(program) && program >= 0) {
    if (program >= 32 && program <= 39) return "bass";
    if (program >= 24 && program <= 31) return stringCount === 4 ? "bass" : "guitar";
    if (program <= 7 || (program >= 16 && program <= 23)) return "piano";
    return "other";
  }
  if (stringCount === 6) return "guitar";
  if (stringCount === 4) return "bass";
  return "piano";
}

/** The part type a role is imported as; a track the user ticks anyway plays as keys. */
export function typeForRole(role) {
  if (role === "guitar") return INSTRUMENT_TYPE.GUITAR;
  if (role === "bass") return INSTRUMENT_TYPE.BASS;
  if (role === "drums") return INSTRUMENT_TYPE.DRUMS;
  return INSTRUMENT_TYPE.PIANO;
}

/** Roles the game can play: only these are ticked at first. */
export function isPlayableRole(role) {
  return role === "guitar" || role === "bass" || role === "piano" || role === "drums";
}

const HAND_NAME = "l\\.?h\\.?|r\\.?h\\.?|left hand|right hand";
const HAND_MARKER = new RegExp(`\\(\\s*(${HAND_NAME})\\s*\\)|(?:^|[\\s\\-–—])(${HAND_NAME})\\s*$`, "i");

/** @returns {{ hand: "left"|"right"|null, base: string }} "Piano (LH)" -> left, "Piano" */
export function trackHand(name) {
  const text = String(name || "").trim();
  const marker = text.match(HAND_MARKER);
  if (!marker) return { hand: null, base: text };
  return {
    hand: /^l/i.test(marker[1] || marker[2]) ? "left" : "right",
    base: text.replace(HAND_MARKER, "").replace(/[\s\-–—]+$/, "").trim(),
  };
}

/**
 * Tracks with `trackIndexes`: a piano written as two tracks ("Piano (RH)", "Piano (LH)") becomes one entry, right
 * hand first (the part's two hands, like the Songsterr import); every other track stays alone.
 *
 * @param {{ value: number, title: string|null, role: string, noteCount: number }[]} tracks
 * @returns {object[]} the entries, in the order of their first track; merged ones have `bothHands`
 */
export function groupHandTracks(tracks) {
  const used = new Set();
  const out = [];
  for (const track of tracks) {
    if (used.has(track)) continue;
    const { hand, base } = trackHand(track.title);
    const partner = hand && track.role === "piano" && track.noteCount > 0
      ? tracks.find((other) => {
          if (other === track || used.has(other) || other.role !== "piano" || !other.noteCount) return false;
          const theirs = trackHand(other.title);
          return theirs.hand && theirs.hand !== hand && theirs.base.toLowerCase() === base.toLowerCase();
        })
      : null;
    if (!partner) {
      out.push({ ...track, trackIndexes: [track.value] });
      continue;
    }
    used.add(partner);
    const [right, left] = hand === "right" ? [track, partner] : [partner, track];
    out.push({
      ...track,
      title: base || track.title,
      trackIndexes: [right.value, left.value],
      noteCount: track.noteCount + partner.noteCount,
      bothHands: true,
    });
  }
  return out;
}
