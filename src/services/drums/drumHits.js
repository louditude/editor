/**
 * Drum parts: which kit piece an alphaTab percussion note hits (docs/formats/notes-json.md § Drum hits).
 *
 * alphaTab gives a percussion note an articulation index (`note.percussionArticulation`) into
 * `track.percussionArticulations`, or, past that list, a Guitar Pro articulation id. The id is a
 * GM drum key for plain hits and 91..127 for variants (rim shot, half-open hi-hat, chokes, ride
 * bell). A hit is written as the GM key the articulation plays (`midi`) plus the piece of the
 * game's standard kit (`piece`) and its variant (`hihat`, `art`).
 *
 * The standard kit (game owner, 2026-10-09): kick, snare, hi-hat, three toms, crash, ride.
 * A second crash, china and splash count as the crash; cowbell, tambourine, claps and the rest of
 * the percussion are not kit pieces and are dropped.
 */

/** Pieces of the standard kit, in lane order. */
export const DRUM_PIECES = Object.freeze(['kick', 'snare', 'hihat', 'tom1', 'tom2', 'tom3', 'crash', 'ride']);

/** Toms before the lane pass (assignTomLanes) carry this piece. */
const TOM = 'tom';

/**
 * Guitar Pro articulation id -> hit. `midi` is the GM key the articulation sounds.
 * Ids follow alphaTab's default list (`Note.percussionArticulation` docs).
 */
const ARTICULATION_HITS = new Map([
  [35, { midi: 35, piece: 'kick' }],
  [36, { midi: 36, piece: 'kick' }],
  [34, { midi: 38, piece: 'snare' }],
  [38, { midi: 38, piece: 'snare' }],
  [40, { midi: 40, piece: 'snare' }],
  [31, { midi: 37, piece: 'snare', art: 'sidestick' }],
  [33, { midi: 37, piece: 'snare', art: 'sidestick' }],
  [37, { midi: 37, piece: 'snare', art: 'sidestick' }],
  [91, { midi: 38, piece: 'snare', art: 'rimshot' }],
  [42, { midi: 42, piece: 'hihat', hihat: 'closed' }],
  [92, { midi: 46, piece: 'hihat', hihat: 'half' }],
  [46, { midi: 46, piece: 'hihat', hihat: 'open' }],
  [44, { midi: 44, piece: 'hihat', hihat: 'pedal' }],
  [41, { midi: 41, piece: TOM }],
  [43, { midi: 43, piece: TOM }],
  [45, { midi: 45, piece: TOM }],
  [47, { midi: 47, piece: TOM }],
  [48, { midi: 48, piece: TOM }],
  [50, { midi: 50, piece: TOM }],
  [30, { midi: 49, piece: 'crash' }],
  [49, { midi: 49, piece: 'crash' }],
  [57, { midi: 57, piece: 'crash' }],
  [52, { midi: 52, piece: 'crash' }],
  [55, { midi: 55, piece: 'crash' }],
  [97, { midi: 49, piece: 'crash', art: 'choke' }],
  [98, { midi: 57, piece: 'crash', art: 'choke' }],
  [96, { midi: 52, piece: 'crash', art: 'choke' }],
  [95, { midi: 55, piece: 'crash', art: 'choke' }],
  [51, { midi: 51, piece: 'ride' }],
  [59, { midi: 59, piece: 'ride' }],
  [93, { midi: 51, piece: 'ride' }],
  [126, { midi: 51, piece: 'ride' }],
  [53, { midi: 53, piece: 'ride', art: 'bell' }],
  [127, { midi: 53, piece: 'ride', art: 'bell' }],
  [29, { midi: 51, piece: 'ride', art: 'choke' }],
  [94, { midi: 51, piece: 'ride', art: 'choke' }],
]);

/** Hits by the GM key they sound, for articulations whose id is not in ARTICULATION_HITS. */
const GM_HITS = new Map(
  Array.from(ARTICULATION_HITS.entries())
    .filter(([id, hit]) => id === hit.midi)
    .map(([, hit]) => [hit.midi, hit])
);

/** Toms high -> low (GM keys). */
const TOM_ORDER = [50, 48, 47, 45, 43, 41];
/** Lane of a tom when the part's toms do not collide (rack high, rack low, floor). */
const TOM_DEFAULT_LANE = new Map([[50, 'tom1'], [48, 'tom1'], [47, 'tom2'], [45, 'tom2'], [43, 'tom3'], [41, 'tom3']]);

/** True when the track is a percussion (drum) track. */
export function isPercussionTrack(track) {
  return Boolean(track?.isPercussion || (track?.staves || []).some((staff) => staff?.isPercussion));
}

/**
 * The hit of an alphaTab percussion note, or null when it is not a kit piece.
 *
 * @param {object} note - alphaTab note of a percussion staff
 * @returns {{ midi: number, piece: string, hihat?: string, art?: string } | null}
 *   `piece` is `tom` for every tom until assignTomLanes.
 */
export function resolveDrumHit(note) {
  const index = Number(note?.percussionArticulation);
  if (!Number.isInteger(index) || index < 0) return null;

  const articulations = note?.beat?.voice?.bar?.staff?.track?.percussionArticulations || [];
  let id = index;
  let outputMidi = index;
  if (index < articulations.length) {
    id = articulations[index].id;
    outputMidi = articulations[index].outputMidiNumber;
  }

  const hit = ARTICULATION_HITS.get(id) || GM_HITS.get(outputMidi);
  return hit ? { ...hit } : null;
}

/** alphaTab `DynamicValue` -> MIDI velocity (alphaTab's own scale, ppp 15 .. fff 127; pppp and softer below). */
const VELOCITY_BY_DYNAMICS = new Map([
  [0, 15], [1, 31], [2, 47], [3, 63], [4, 79], [5, 95], [6, 111], [7, 127],
  [8, 10], [9, 6], [10, 3], [11, 127], [12, 127], [13, 127],
]);

/**
 * MIDI velocity of a hit: the beat's dynamics (forte when it has none of the plain ones),
 * a ghost note one step softer, an accent one step (heavy accent two steps) louder.
 *
 * @param {object} beat - alphaTab beat
 * @param {object} note - alphaTab note
 * @returns {number} 1..127
 */
export function drumVelocity(beat, note) {
  const STEP = 16;
  let velocity = VELOCITY_BY_DYNAMICS.get(Number(beat?.dynamics)) ?? 95;
  if (note?.isGhost) velocity -= STEP;
  if (note?.accentuated === 1) velocity += STEP;
  if (note?.accentuated === 2) velocity += 2 * STEP;
  return Math.max(1, Math.min(127, velocity));
}

/**
 * Puts every tom of a drum part on one of the three tom lanes (in place). The part's toms keep
 * their usual lanes (high rack, low rack, floor) unless two of them would share one; then they
 * are spread by pitch: two toms -> tom1 + tom3, three -> one each, more -> the highest on tom1,
 * the lowest on tom3, the rest on tom2. `midi` keeps the original tom.
 *
 * @param {Array<object>} groups - note groups of one part
 * @returns {Array<object>} the same groups
 */
export function assignTomLanes(groups) {
  const toms = new Set();
  for (const group of groups || []) {
    for (const note of group?.g || []) {
      if (note.piece === TOM) toms.add(note.midi);
    }
  }
  if (!toms.size) return groups;

  const sorted = Array.from(toms).sort((a, b) => rank(a) - rank(b));
  const defaults = sorted.map((midi) => TOM_DEFAULT_LANE.get(midi) || 'tom2');
  const collide = new Set(defaults).size < defaults.length;

  const laneOf = new Map();
  sorted.forEach((midi, i) => {
    let lane = defaults[i];
    if (collide) {
      if (sorted.length === 2) lane = i === 0 ? 'tom1' : 'tom3';
      else if (sorted.length === 3) lane = ['tom1', 'tom2', 'tom3'][i];
      else lane = i === 0 ? 'tom1' : i === sorted.length - 1 ? 'tom3' : 'tom2';
    }
    laneOf.set(midi, lane);
  });

  for (const group of groups || []) {
    for (const note of group?.g || []) {
      if (note.piece === TOM) note.piece = laneOf.get(note.midi);
    }
  }
  return groups;
}

function rank(midi) {
  const index = TOM_ORDER.indexOf(midi);
  return index < 0 ? TOM_ORDER.length : index;
}

/** Key of one hit for comparing groups (the piece and its variant). */
export function drumHitKey(note) {
  return `${note.piece}/${note.hihat || ''}/${note.art || ''}`;
}
