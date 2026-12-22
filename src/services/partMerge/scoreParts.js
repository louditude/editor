/**
 * Which tracks of a score file become which parts of the song: the table of Import parts
 * (src/components/Modals/ImportInstrument.vue, docs/flows/import-notation.md § Parts of several tracks) and what
 * follows from it. Pure; tests/part-merge.js.
 *
 * A row is one track of the file: `{ value (track index), title, type, selected, part, hand, copyOf, imported,
 * noteCount, staffHands, ownSelected, ownPart }`. Rows with one part number become one part: guitars and basses bar by
 * bar (barPlan.js), keys and drums note by note.
 */
import { INSTRUMENT_TYPE } from '../../constants/instrumentTypes.js';
import { NEAR_FIT_CONFLICT_SHARE, losesMost, mergesByBars, planBarMerge, suggestBarMerges, tracksFit } from './barPlan.js';
import { trackHand } from '../../utils/scoreTracks.js';

const KIND_OF_TYPE = {
  [INSTRUMENT_TYPE.GUITAR]: 'guitar',
  [INSTRUMENT_TYPE.BASS]: 'bass',
  [INSTRUMENT_TYPE.PIANO]: 'piano',
  [INSTRUMENT_TYPE.DRUMS]: 'drums',
};

/** The hands picked in the table, as a part stores them; "staves" keeps the hands of a two-staff track. */
const HAND_CODE = { right: 'R', left: 'L' };

/** @param {number} type - INSTRUMENT_TYPE */
export function kindOfType(type) {
  return KIND_OF_TYPE[type] ?? 'piano';
}

/** "#5 Gtr 3": the track's number in the file, from 1, and its name. */
export function trackLabel(row, fallback = '') {
  return `#${row.value + 1} ${row.title || fallback}`.trim();
}

/**
 * The first state of the table: one part number per track, a piano written as two tracks ("Piano (RH)",
 * "Piano (LH)") one part with its hands, a track that only copies another one left out.
 *
 * @param {object[]} options - one per track: `{ value, title, role, type, noteCount, staffHands, imported, copyOf }`
 * @param {(option: object) => boolean} isTicked - which tracks start ticked (playable, with notes, not a part yet)
 * @returns {object[]} rows
 */
export function initialRows(options, isTicked) {
  const rows = options.map((option, index) => {
    const named = option.type === INSTRUMENT_TYPE.PIANO && !option.staffHands ? trackHand(option.title).hand : null;
    const selected = Boolean(isTicked(option)) && option.copyOf == null;
    const part = String(index + 1);
    return {
      ...option,
      hand: option.staffHands ? 'staves' : named || 'none',
      selected,
      part,
      ownSelected: selected,
      ownPart: part,
    };
  });

  // The two hands of one piano share a part, right hand first in its number.
  rows.forEach((row) => {
    if (row.type !== INSTRUMENT_TYPE.PIANO || row.copyOf != null || !['right', 'left'].includes(row.hand)) return;
    const { base } = trackHand(row.title);
    const partner = rows.find((other) => other !== row && other.type === INSTRUMENT_TYPE.PIANO && other.copyOf == null
      && other.ownPart === other.part && other.hand !== row.hand && ['right', 'left'].includes(other.hand)
      && trackHand(other.title).base.toLowerCase() === base.toLowerCase());
    if (!partner || row.ownPart !== row.part) return;
    partner.part = row.part;
    partner.ownPart = row.part;
  });
  return rows;
}

/**
 * The tracks as barPlan.js compares them, with the kind each row is imported as now.
 *
 * @param {object[]} rows
 * @param {Map<number, { tuning: number[], capo: number, bars: object[] }>} trackFacts - by track index
 */
export function comparedTracks(rows, trackFacts) {
  return rows
    .filter((row) => trackFacts.has(row.value))
    .map((row) => ({ partId: row.value, kind: kindOfType(row.type), ...trackFacts.get(row.value) }));
}

/**
 * The ticked rows as parts, in the order of their numbers.
 *
 * @param {object[]} rows
 * @param {Map<number, object>} trackFacts - by track index: `{ tuning, capo, bars }`
 * @param {Record<string, Record<number, number>>} choices - by a part's `key`: which track plays the bars from `startBar`
 */
export function partsOf(rows, trackFacts, choices = {}) {
  const facts = new Map(comparedTracks(rows, trackFacts).map((track) => [track.partId, track]));
  const playedBars = (row) => facts.get(row.value)?.bars.filter((bar) => bar.played).length ?? 0;
  const ticked = rows.filter((row) => row.selected && row.noteCount > 0);
  const numbers = [...new Set(ticked.map((row) => row.part))].sort((a, b) => Number(a) - Number(b));

  return numbers.map((number) => {
    const members = ticked.filter((row) => row.part === number);
    const kinds = [...new Set(members.map((row) => kindOfType(row.type)))];
    const byBars = members.length > 1 && kinds.length === 1 && mergesByBars(kinds[0]);
    // The first track names the part: the right hand (the upper staff), by bars the one that plays most.
    members.sort((a, b) => (b.hand === 'right') - (a.hand === 'right'));
    if (byBars) members.sort((a, b) => playedBars(b) - playedBars(a));

    const [head] = members;
    const trackIndexes = members.map((row) => row.value);
    const key = trackIndexes.join('+');
    const tracks = members.map((row) => facts.get(row.value)).filter(Boolean);
    const misfit = byBars && (tracks.length !== members.length || tracks.some((track) => !tracksFit(tracks[0], track)));
    const plan = byBars && !misfit ? planBarMerge(tracks, choices[key]) : null;
    const keys = head.type === INSTRUMENT_TYPE.PIANO;
    const hands = keys ? members.map((row) => HAND_CODE[row.hand] ?? null) : null;
    const handCount = new Set((hands ?? []).filter(Boolean)).size;
    // A keys part with both hands is named without the hand ("Piano (RH)" written on two staves is the whole piano).
    const handBase = keys && (members.length > 1 || head.staffHands) ? trackHand(head.title).base : '';

    return {
      number,
      key,
      name: handBase || head.title || '',
      type: head.type,
      kinds,
      trackIndexes,
      rows: members,
      byBars,
      misfit,
      plan,
      losesMost: Boolean(plan && losesMost(plan)),
      hands,
      // A part has hands only when both are there: one alone gives none.
      oneHandOnly: keys && handCount === 1 && !members.some((row) => row.hand === 'staves'),
    };
  });
}

/** Why the chosen parts cannot be imported: `{ reason: 'mixedKinds' | 'tracksDoNotFit', part }`, or null. */
export function problemOf(parts) {
  const mixed = parts.find((part) => part.kinds.length > 1);
  if (mixed) return { reason: 'mixedKinds', part: mixed };
  const misfit = parts.find((part) => part.misfit);
  return misfit ? { reason: 'tracksDoNotFit', part: misfit } : null;
}

/**
 * Tracks one player could play as one part: `fit` never play different things in one bar, `near` do in a few bars
 * (at most NEAR_FIT_CONFLICT_SHARE of the bars they play, owner 2026-12-21), each with `conflictBars`. Only tracks that
 * are imported as what they are and are not a copy or a part already.
 *
 * @returns {{ fit: object[], near: object[] }} each `{ rows, conflictBars, applied }`
 */
export function suggestionsOf(rows, trackFacts) {
  const rowOf = new Map(rows.map((row) => [row.value, row]));
  const open = rows.filter((row) => row.copyOf == null && !row.imported && row.noteCount > 0);
  const tracks = comparedTracks(open, trackFacts);
  const shape = (suggestion) => {
    const members = suggestion.partIds.map((partId) => rowOf.get(partId));
    return {
      rows: members,
      conflictBars: suggestion.conflictBars ?? 0,
      applied: members.every((row) => row.selected && row.part === members[0].part),
    };
  };
  const fit = suggestBarMerges(tracks).map(shape);
  const taken = new Set(fit.flatMap(({ rows: members }) => members.map((row) => row.value)));
  const near = suggestBarMerges(tracks.filter((track) => !taken.has(track.partId)), [], { conflictShare: NEAR_FIT_CONFLICT_SHARE })
    .filter((suggestion) => suggestion.conflictBars > 0)
    .map(shape);
  return { fit, near };
}

/** Makes a suggestion one part, or gives its tracks their own numbers back. */
export function applySuggestion({ rows: members }, applied) {
  members.forEach((row, index) => {
    row.part = applied ? members[0].part : row.ownPart;
    if (applied) row.selected = true;
    else if (index > 0) row.selected = row.ownSelected;
  });
}
