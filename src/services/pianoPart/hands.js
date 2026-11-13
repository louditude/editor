/**
 * Which hand plays each note of a keys part (game T-303, ADR 0080).
 *
 * A note's `hand` is "R" or "L". A keys part has hands when it has notes of both;
 * the manifest then says `hands: true` and the game asks which hands the player
 * plays (Play a Song only; a concert is always both hands).
 *
 * Sources of the hand:
 * - one score track with two staves (a grand staff, "Generate piano part"):
 *   staff 0 = right, staff 1 = left (ScoreDataExtractor.extractNotes);
 * - several tracks merged into one part (a Guitar Pro / MusicXML file's "Piano RH" + "Piano LH"):
 *   assignTrackHands, by the track names, else by the tracks' pitch;
 * - the Songsterr import: the hand the author picked per track (applyChosenHands; "no hand" by default,
 *   preset from a hand in the track's name).
 *
 * Source-neutral: used by the editor import (ScoreService) and the Songsterr CLI alike.
 */

import { INSTRUMENT_TYPE } from '../../constants/instrumentTypes.js';

export const HAND_RIGHT = 'R';
export const HAND_LEFT = 'L';

/** Middle C: the split for notes no staff or track places (pitch rule). */
export const HAND_SPLIT_MIDI = 60;

// Whole words only ("Rhodes" is not the right hand).
const LEFT_NAME = /(^|[^a-zа-яіїєґ])(lh|l\.h\.?|left|bass|links|gauche|izquierda|izq|sinistra|ліва|лівої|ліворуч)(?![a-zа-яіїєґ])/i;
const RIGHT_NAME = /(^|[^a-zа-яіїєґ])(rh|r\.h\.?|right|treble|rechts|droite|derecha|der|destra|права|правої|праворуч)(?![a-zа-яіїєґ])/i;

/** "R" / "L" from a track name, or null when the name does not say. */
export function handFromTrackName(name) {
  const text = String(name || '');
  const left = LEFT_NAME.test(text);
  const right = RIGHT_NAME.test(text);
  if (left === right) return null;
  return left ? HAND_LEFT : HAND_RIGHT;
}

function forEachNote(groups, fn) {
  // Only a list of note groups: a save must not fail on a part without one (tests build parts with `{ notes: [] }`).
  if (!Array.isArray(groups)) return;
  groups.forEach((group) => (Array.isArray(group?.g) ? group.g : []).forEach((note) => note && fn(note, group)));
}

function averageMidi(groups) {
  let sum = 0;
  let count = 0;
  forEachNote(groups, (note) => {
    if (Number.isFinite(note.midi)) {
      sum += note.midi;
      count += 1;
    }
  });
  return count ? sum / count : null;
}

/**
 * Gives the notes of each merged track a hand (in place), before mergeNoteGroups.
 * A track whose notes already carry hands (two staves) keeps them. Names first
 * ("Piano LH"); two tracks the names do not settle: the lower one is the left hand.
 *
 * @param {Array<Array<object>>} noteLists - one ScoreDataExtractor notes array per track
 * @param {Array<string>} trackNames - the tracks' names, same order
 */
export function assignTrackHands(noteLists, trackNames = []) {
  const lists = noteLists || [];
  if (lists.length < 2) return;

  const hands = lists.map((list, index) => {
    let tagged = false;
    forEachNote(list, (note) => { if (note.hand) tagged = true; });
    return tagged ? 'own' : handFromTrackName(trackNames[index]);
  });

  const open = hands.map((hand, index) => (hand === null ? index : -1)).filter((index) => index >= 0);
  const named = hands.filter((hand) => hand === HAND_LEFT || hand === HAND_RIGHT);
  if (open.length === 1 && named.length === lists.length - 1 && named.length > 0) {
    // The other track(s) named one hand: this one is the other hand.
    const usedLeft = named.includes(HAND_LEFT);
    const usedRight = named.includes(HAND_RIGHT);
    if (usedLeft !== usedRight) hands[open[0]] = usedLeft ? HAND_RIGHT : HAND_LEFT;
  } else if (open.length === 2 && lists.length === 2) {
    const [a, b] = open.map((index) => averageMidi(lists[index]));
    if (a !== null && b !== null && a !== b) {
      hands[open[0]] = a < b ? HAND_LEFT : HAND_RIGHT;
      hands[open[1]] = a < b ? HAND_RIGHT : HAND_LEFT;
    }
  }

  lists.forEach((list, index) => {
    const hand = hands[index];
    if (hand !== HAND_LEFT && hand !== HAND_RIGHT) return;
    forEachNote(list, (note) => { note.hand = hand; });
  });
}

/**
 * The hands the author picked per track (the Songsterr dialog's Hand column, owner 2026-11-12), in place, before
 * mergeNoteGroups; replaces assignTrackHands. "R" / "L" gives every note of the track that hand; anything else
 * ("no hand", the default) leaves the track's notes as they are: no guess by name or pitch. finalizeHands then keeps
 * hands only when both came out, and gives a note without one its hand by pitch.
 *
 * @param {Array<Array<object>>} noteLists - one ScoreDataExtractor notes array per track
 * @param {Array<string|null>} trackHands - "R" / "L" / null per track, same order
 */
export function applyChosenHands(noteLists, trackHands = []) {
  (noteLists || []).forEach((list, index) => {
    const hand = trackHands[index];
    if (hand !== HAND_LEFT && hand !== HAND_RIGHT) return;
    forEachNote(list, (note) => { note.hand = hand; });
  });
}

/** True when the part has notes of both hands. */
export function hasBothHands(groups) {
  let left = false;
  let right = false;
  forEachNote(groups, (note) => {
    if (note.hand === HAND_LEFT) left = true;
    else if (note.hand === HAND_RIGHT) right = true;
  });
  return left && right;
}

function stripHands(groups) {
  forEachNote(groups, (note) => { delete note.hand; });
}

/**
 * The last step of an import (in place): only keys parts with both hands keep `hand`;
 * a note left without one takes it by pitch (middle C and up = right). Returns the notes.
 *
 * @param {Array<object>} groups - note groups of one part
 * @param {number} instrumentType - INSTRUMENT_TYPE
 */
export function finalizeHands(groups, instrumentType) {
  if (instrumentType !== INSTRUMENT_TYPE.PIANO || !hasBothHands(groups)) {
    stripHands(groups);
    return groups;
  }
  forEachNote(groups, (note) => {
    if (note.hand !== HAND_LEFT && note.hand !== HAND_RIGHT) {
      note.hand = Number(note.midi) >= HAND_SPLIT_MIDI ? HAND_RIGHT : HAND_LEFT;
    }
  });
  return groups;
}

/** Right becomes left and left right (in place). */
export function swapHands(groups) {
  forEachNote(groups, (note) => {
    if (note.hand === HAND_LEFT) note.hand = HAND_RIGHT;
    else if (note.hand === HAND_RIGHT) note.hand = HAND_LEFT;
  });
  return groups;
}

/**
 * Every note by pitch: middle C and up = right, below = left (in place). For a keys
 * part made before hands were kept, or a one-staff part. Returns whether both hands came out.
 */
export function splitHandsByPitch(groups) {
  forEachNote(groups, (note) => {
    note.hand = Number(note.midi) >= HAND_SPLIT_MIDI ? HAND_RIGHT : HAND_LEFT;
  });
  if (!hasBothHands(groups)) {
    stripHands(groups);
    return false;
  }
  return true;
}

/** Notes per hand, for the part dialog. */
export function countHands(groups) {
  const counts = { right: 0, left: 0 };
  forEachNote(groups, (note) => {
    if (note.hand === HAND_RIGHT) counts.right += 1;
    else if (note.hand === HAND_LEFT) counts.left += 1;
  });
  return counts;
}
