/**
 * Hands of keys parts (src/services/pianoPart/hands.js, game ADR 0080).
 *
 *   node tests/piano-hands.js
 */
import assert from 'node:assert/strict';
import { INSTRUMENT_TYPE } from '../src/constants/instrumentTypes.js';
import {
  assignTrackHands,
  countHands,
  finalizeHands,
  handFromTrackName,
  hasBothHands,
  splitHandsByPitch,
  swapHands,
} from '../src/services/pianoPart/hands.js';
import { mergeNoteGroups } from '../src/utils/mergeNoteGroups.js';

const group = (time, ...midis) => ({ time, g: midis.map((midi) => ({ midi, time })) });
const hands = (groups) => groups.flatMap((g) => g.g.map((note) => note.hand ?? '-')).join('');

// Names
assert.equal(handFromTrackName('Piano LH'), 'L');
assert.equal(handFromTrackName('Piano (RH)'), 'R');
assert.equal(handFromTrackName('Left Hand'), 'L');
assert.equal(handFromTrackName('Keys - right'), 'R');
assert.equal(handFromTrackName('Piano'), null);
assert.equal(handFromTrackName('Rhodes'), null, 'a word starting with rh is not the right hand');
assert.equal(handFromTrackName('Flute'), null, 'lh inside a word is not the left hand');

// Merged tracks named by hand, given in either order
{
  const rh = [group(0, 72, 76)];
  const lh = [group(0, 48)];
  assignTrackHands([lh, rh], ['Piano LH', 'Piano RH']);
  const merged = finalizeHands(mergeNoteGroups([lh, rh]), INSTRUMENT_TYPE.PIANO);
  assert.equal(hands(merged), 'LRR');
}

// One named track: the other one is the other hand, whatever its pitch
{
  const a = [group(0, 40)];
  const b = [group(0, 36)];
  assignTrackHands([a, b], ['Piano LH', 'Piano']);
  assert.equal(hands(a) + hands(b), 'LR');
}

// Unnamed tracks: the lower one is the left hand
{
  const high = [group(0, 67), group(1, 71)];
  const low = [group(0, 43), group(1, 62)];
  assignTrackHands([high, low], ['Piano', 'Piano 2']);
  assert.equal(hands(high), 'RR');
  assert.equal(hands(low), 'LL', 'a left-hand note above middle C stays left');
}

// A track whose notes have hands from two staves keeps them
{
  const grand = [{ time: 0, g: [{ midi: 60, hand: 'R' }, { midi: 48, hand: 'L' }] }];
  const other = [group(0, 84)];
  assignTrackHands([grand, other], ['Piano', 'Strings']);
  assert.equal(hands(grand), 'RL');
  assert.equal(hands(other), '-', 'an unnamed track next to a two-staff track gets no hand');
}

// finalizeHands: only keys parts with both hands keep hands; missing hands come from pitch
{
  const keys = [{ time: 0, g: [{ midi: 64, hand: 'R' }, { midi: 40, hand: 'L' }, { midi: 59 }] }];
  finalizeHands(keys, INSTRUMENT_TYPE.PIANO);
  assert.equal(hands(keys), 'RLL');

  const oneHand = [{ time: 0, g: [{ midi: 64, hand: 'R' }] }];
  finalizeHands(oneHand, INSTRUMENT_TYPE.PIANO);
  assert.equal(hands(oneHand), '-', 'one hand only = no hands');

  const guitar = [{ time: 0, g: [{ midi: 64, hand: 'R' }, { midi: 40, hand: 'L' }] }];
  finalizeHands(guitar, INSTRUMENT_TYPE.GUITAR);
  assert.equal(hands(guitar), '--', 'not a keys part = no hands');
}

// Swap, split by pitch, counts
{
  const part = [group(0, 60, 59, 72)];
  assert.equal(splitHandsByPitch(part), true);
  assert.equal(hands(part), 'RLR');
  assert.deepEqual(countHands(part), { right: 2, left: 1 });
  swapHands(part);
  assert.equal(hands(part), 'LRL');
  assert.equal(hasBothHands(part), true);

  const high = [group(0, 70, 80)];
  assert.equal(splitHandsByPitch(high), false, 'all right = no hands');
  assert.equal(hands(high), '--');
}

console.log('piano-hands: all checks passed');
