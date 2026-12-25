/**
 * The parts of a song as a Guitar Pro file: notes on ticks (480 to a quarter) become notated beats, bar by bar. For
 * importers whose source says when a note sounds, not how it is written.
 *
 * A bar is cut into slots of a quarter (of an eighth in 6/8, 9/8, 12/8). Each slot takes the coarsest grid its notes
 * stand on: sixteenths, triplets, quintuplets and finer. A note that sounds on past a beat goes on as a tied one, so
 * held and struck notes can sound together in one voice.
 */
import * as alphaTab from "@coderline/alphatab";

export const QUARTER = 480;

const { model } = alphaTab;
/** Grids from the plainest on: ticks, and the tuplet they are written with. */
const GRIDS = [
  { step: 120, tuplet: null },
  { step: 160, tuplet: [3, 2] },
  { step: 60, tuplet: null },
  { step: 80, tuplet: [3, 2] },
  { step: 96, tuplet: [5, 4] },
  { step: 30, tuplet: null },
  { step: 40, tuplet: [3, 2] },
];
/** Played this near a grid line, in ticks, a note stands on it. */
const NEAR = 4;
const DURATIONS = new Map([[1920, 1], [960, 2], [480, 4], [240, 8], [120, 16], [60, 32], [30, 64]]);
/** Written lengths, the longest first: [ticks, dots, what its place must divide by]. */
const LENGTHS = [...DURATIONS.keys()].flatMap((ticks) => [[ticks * 1.5, 1, ticks / 2], [ticks, 0, ticks / 2]]).sort((a, b) => b[0] - a[0]);

/** What can only sound once at a time: a string, a key, a drum. */
const voiceOf = ({ string, midi }) => string ?? midi;

const slotLength = ({ num, den }) => (den === 8 && num % 3 === 0 && num > 3 ? QUARTER / 2 : QUARTER);

/**
 * The grid for notes at these places of a slot, and where each of them lands. Notes struck almost together (a flam, a
 * rolled chord) may land as one chord; only two strokes of the same key, string or drum must stay apart.
 * `voices`: the keys, strings or drums struck at each place.
 */
function gridFor(places, voices, length) {
  let best = null;
  for (const grid of GRIDS) {
    const whole = grid.tuplet ? grid.step * grid.tuplet[0] : grid.step;
    if (length % whole) continue;
    const landed = places.map((place) => Math.round(place / grid.step) * grid.step);
    const strokes = landed.flatMap((place, index) => voices[index].map((voice) => `${place}/${voice}`));
    const lost = strokes.length - new Set(strokes).size;
    const off = Math.max(0, ...landed.map((place, index) => Math.abs(place - places[index])));
    if (!best || lost < best.lost || (lost === best.lost && off < best.off)) best = { ...grid, lost, off, landed };
    if (!lost && off <= NEAR) break;
  }
  return best ?? { step: length, tuplet: null, landed: places.map(() => 0) };
}

/**
 * Puts every note on a grid.
 * @returns {{ notes: Array<object>, slots: Array<{ start: number, length: number, bar: number, tuplet: number[]|null }> }}
 *   notes with new `tick` and `end`
 */
function quantize(notes, bars) {
  const slots = bars.flatMap((bar, index) => {
    const size = slotLength(bar);
    return Array.from({ length: Math.ceil(bar.length / size) }, (_, at) => ({ start: bar.start + at * size, length: Math.min(size, bar.length - at * size), bar: index, tuplet: null, step: QUARTER / 4 }));
  });
  const landing = new Map();
  let next = 0;
  const struck = new Map();
  for (const note of notes) struck.set(note.tick, [...(struck.get(note.tick) ?? []), voiceOf(note)]);
  const ticks = [...struck.keys()].sort((a, b) => a - b);
  slots.forEach((slot, index) => {
    const inside = [];
    for (; next < ticks.length && ticks[next] < slot.start + slot.length; next += 1) inside.push(ticks[next]);
    // A note that landed on the end of the slot before is the first one here.
    if (!inside.length) return;
    const grid = gridFor(inside.map((tick) => tick - slot.start), inside.map((tick) => struck.get(tick)), slot.length);
    Object.assign(slot, { step: grid.step, tuplet: grid.tuplet });
    inside.forEach((tick, at) => landing.set(tick, slot.start + (index + 1 < slots.length ? grid.landed[at] : Math.min(grid.landed[at], slot.length - grid.step))));
  });

  const slotAt = (tick) => {
    let low = 0;
    let high = slots.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (slots[middle].start <= tick) low = middle;
      else high = middle - 1;
    }
    return slots[low];
  };
  const songEnd = slots.at(-1).start + slots.at(-1).length;
  const placed = notes.filter(({ tick }) => landing.has(tick)).map((note) => {
    const tick = landing.get(note.tick);
    const slot = slotAt(Math.min(note.end, songEnd - 1));
    const end = landing.get(note.end) ?? slot.start + Math.round((Math.min(note.end, songEnd) - slot.start) / slot.step) * slot.step;
    const own = slotAt(tick);
    return { ...note, tick, end: Math.min(songEnd, Math.max(end, tick + own.step)), slotEnd: own.start + own.length };
  });
  // Two notes of one key or string cannot sound at once, a plain one is written up to the next note or beat.
  placed.sort((a, b) => a.tick - b.tick);
  const starts = [...new Set(placed.map(({ tick }) => tick))];
  const following = new Map(starts.map((tick, index) => [tick, starts[index + 1] ?? songEnd]));
  const sounding = new Map();
  for (const note of placed) {
    if (note.plain) note.end = Math.min(following.get(note.tick), note.slotEnd);
    const voice = voiceOf(note);
    const before = sounding.get(voice);
    if (before && before.tick < note.tick && before.end > note.tick) before.end = note.tick;
    sounding.set(voice, note);
  }
  return { notes: placed, slots };
}

const ratioOf = (tuplet) => (tuplet ? tuplet[0] / tuplet[1] : 1);

/** The written pieces of a stretch of a slot: [ticks, dots] with ticks before the tuplet squeezes them. */
function pieces(from, to, tuplet) {
  const ratio = ratioOf(tuplet);
  const out = [];
  let at = Math.round(from * ratio);
  const end = Math.round(to * ratio);
  while (at < end) {
    const [length, dots] = LENGTHS.find(([ticks, , fits]) => ticks <= end - at && at % fits === 0) ?? [end - at, 0];
    out.push([length, dots]);
    at += length;
  }
  return out;
}

/** Bend height, in semitones, that a written bend may miss. */
const BEND_ERROR = 0.05;

const stepAt = (curve, at) => {
  const next = curve.findIndex((point) => point.at >= at);
  if (next < 0) return curve.at(-1).step;
  if (!next) return curve[0].step;
  const [a, b] = [curve[next - 1], curve[next]];
  return b.at > a.at ? a.step + ((b.step - a.step) * (at - a.at)) / (b.at - a.at) : b.step;
};

/**
 * The part of a note's bend that a beat from `from` to `to` shows. Guitar Pro has a start, an end and one height
 * between them that can be held: `error` says how far the nearest such bend is off.
 * @returns {{ points: Array<{ at: number, step: number }>, error: number }} `at` from 0 to 1 along the beat; no points
 *   before the bend begins
 */
function bendOf({ bend, tick }, from, to) {
  const none = { points: [], error: 0 };
  if (!bend) return none;
  const [begin, length] = [from - tick, to - from];
  const inside = bend.filter(({ at }) => at > begin && at < begin + length).map(({ at, step }) => ({ at: (at - begin) / length, step }));
  const curve = [{ at: 0, step: stepAt(bend, begin) }, ...inside, { at: 1, step: stepAt(bend, begin + length) }];
  // Once it is bent every piece says so, also a flat one: alphaTab stretches a bend over the tied notes that have none.
  if (curve.every(({ step }) => !step) && !bend.some(({ at, step }) => at <= begin && step)) return none;
  const [first, last] = [curve[0], curve.at(-1)];
  const offBy = (points) => Math.max(...curve.map(({ at, step }) => Math.abs(stepAt(points, at) - step)), ...points.map(({ at, step }) => Math.abs(stepAt(curve, at) - step)));
  let best = { points: [first, last], error: offBy([first, last]) };
  inside.forEach((start, index) => inside.slice(index).forEach((stop) => {
    if (best.error <= BEND_ERROR) return;
    const points = [first, start, ...(stop === start ? [] : [{ at: stop.at, step: start.step }]), last];
    const error = offBy(points);
    if (error < best.error) best = { points, error };
  }));
  return best;
}

/** Slots that only hold the same notes on, or the same silence, written as one longer beat. */
function joinSlots(beats, bar) {
  const size = slotLength(bar);
  const spans = size === QUARTER ? [4, 3, 2] : [12, 6, 3, 2];
  const out = [];
  for (let index = 0; index < beats.length; index += 1) {
    const beat = beats[index];
    let joined = 1;
    if (beat.whole && beat.length === size) {
      let run = 1;
      while (beats[index + run]?.whole && beats[index + run].length === size && beats[index + run].held && beats[index + run].notes.length === beat.notes.length && beats[index + run].notes.every(({ note }) => beat.notes.some((other) => other.note === note))) run += 1;
      const place = beat.at / size;
      const bends = (span) => beat.notes.every(({ note }) => bendOf(note, beat.from, beat.from + span * size).error <= BEND_ERROR);
      joined = spans.find((span) => span <= run && place % (span === 3 && size === QUARTER ? 1 : span) === 0 && LENGTHS.some(([ticks]) => ticks === span * size) && bends(span)) ?? 1;
    }
    const length = beat.length * joined;
    out.push(joined === 1 ? beat : { ...beat, length, to: beat.from + length, dots: LENGTHS.find(([ticks]) => ticks === length)[1] });
    index += joined - 1;
  }
  return out;
}

/** A part's bars as lists of beats: { length, dots, tuplet, from, to, notes: [{ note, tied }] }, `from` and `to` in ticks. */
export function writeBars(part, bars) {
  const { notes, slots } = quantize(part.notes, bars);
  const written = bars.map(() => []);
  const drums = part.type === "drums";
  let sounding = [];
  let next = 0;
  for (const slot of slots) {
    const stop = slot.start + slot.length;
    const marks = new Set([slot.start, stop]);
    for (let index = next; index < notes.length && notes[index].tick < stop; index += 1) marks.add(notes[index].tick);
    const inside = [...sounding];
    for (let index = next; index < notes.length && notes[index].tick < stop; index += 1) inside.push(notes[index]);
    for (const { end } of inside) if (end > slot.start && end < stop) marks.add(end);
    const order = [...marks].sort((a, b) => a - b);
    for (let index = 0; index + 1 < order.length; index += 1) {
      const [from, to] = [order[index], order[index + 1]];
      sounding = sounding.filter(({ end }) => end > from);
      const before = new Set(sounding);
      while (next < notes.length && notes[next].tick <= from) sounding.push(notes[next++]);
      const struck = sounding.some((note) => !before.has(note));
      let start = from;
      pieces(from - slot.start, to - slot.start, slot.tuplet).forEach(([length, dots], piece) => {
        // A drum hit is one stroke: what is left of its time is a rest.
        const held = piece > 0 || !struck;
        const shown = drums && held ? [] : sounding;
        written[slot.bar].push({
          length, dots, tuplet: slot.tuplet, held, from: start, to: start + length / ratioOf(slot.tuplet),
          at: slot.start - bars[slot.bar].start,
          whole: !slot.tuplet && length === slot.length,
          notes: shown.map((note) => ({ note, tied: piece > 0 || before.has(note) || Boolean(note.tied) })),
        });
        start += length / ratioOf(slot.tuplet);
      });
    }
  }
  return written.map((beats, index) => joinSlots(beats, bars[index]));
}

/** alphaTab keeps a percussion note as a place in its list of articulations; GP7 fills that list in. */
let percussion = null;
function percussionIndex(midi) {
  if (!percussion) {
    const score = new model.Score();
    score.addMasterBar(new model.MasterBar());
    const { track, staff } = newTrack({ type: "drums", name: "Drums" });
    const beat = new model.Beat();
    beat.isEmpty = true;
    addBar(staff, [beat]);
    score.addTrack(track);
    const settings = new alphaTab.Settings();
    score.finish(settings);
    const read = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new alphaTab.exporter.Gp7Exporter().export(score, settings), settings);
    percussion = new Map(read.tracks[0].percussionArticulations.map(({ id }, index) => [id, index]).reverse());
  }
  return percussion.get(midi) ?? midi;
}

const PROGRAMS = { piano: 0, guitar: 27, bass: 33, drums: 0 };

function newTrack({ type, name, tuning, capo = 0, program = PROGRAMS[type] }, channel = 0) {
  const track = new model.Track();
  track.name = name;
  track.shortName = name.slice(0, 10);
  track.playbackInfo.program = program;
  track.playbackInfo.primaryChannel = track.playbackInfo.secondaryChannel = type === "drums" ? 9 : channel;
  const staff = new model.Staff();
  staff.isPercussion = type === "drums";
  // alphaTab counts the strings from the highest.
  if (tuning) staff.stringTuning = new model.Tuning("", [...tuning].reverse(), false);
  staff.capo = capo;
  staff.showTablature = Boolean(tuning);
  staff.showStandardNotation = true;
  track.addStaff(staff);
  return { track, staff };
}

function addBar(staff, beats, keySignature) {
  const bar = new model.Bar();
  staff.addBar(bar);
  if (staff.isPercussion) bar.clef = model.Clef.Neutral;
  else if (keySignature) bar.keySignature = keySignature;
  const voice = new model.Voice();
  bar.addVoice(voice);
  beats.forEach((beat) => voice.addBeat(beat));
}

const SLIDES = { shift: "Shift", legato: "Legato", up: "OutUp", down: "OutDown" };
/** The fret a natural harmonic really sounds at, where that is between the frets. */
const HARMONIC_FRETS = { 2: 2.4, 3: 3.2, 8: 8.2, 10: 9.6, 14: 14.7, 15: 14.7, 21: 21.7, 22: 21.7 };

/** What the hands do to a string. Only what begins with the stroke stays off the tied pieces. */
function addTechniques(out, note, tied, { from, to, bends }) {
  out.isPalmMute = Boolean(note.palm);
  if (note.vibrato) out.vibrato = model.VibratoType.Slight;
  if (note.harmonic || note.pinch) {
    out.harmonicType = note.pinch ? model.HarmonicType.Pinch : model.HarmonicType.Natural;
    out.harmonicValue = note.pinch ? 12 : HARMONIC_FRETS[note.fret] ?? note.fret;
  }
  // The slide leaves from the end of the note.
  if (note.slide && to >= note.end) out.slideOutType = model.SlideOutType[SLIDES[note.slide]];
  const { points } = bendOf(note, from, to);
  if (points.length) bends.push([out, points.map(({ at, step }) => new model.BendPoint(at * model.BendPoint.MaxPosition, step * 2))]);
  if (tied) return;
  if (note.accent) out.accentuated = model.AccentuationType.Normal;
  if (note.finger >= 0) out.leftHandFinger = note.finger;
  out.isLeftHandTapped = Boolean(note.tapLeft);
}

function makeNote({ note, tied }, type, place) {
  const out = new model.Note();
  if (type === "piano") {
    out.octave = Math.floor(note.midi / 12);
    out.tone = note.midi % 12;
  } else if (type === "drums") {
    out.percussionArticulation = percussionIndex(note.midi);
    out.isGhost = note.ghost;
    if (note.accent) out.accentuated = model.AccentuationType.Normal;
  } else {
    out.string = note.string;
    out.fret = note.fret;
    out.isDead = note.dead;
    out.isHammerPullOrigin = Boolean(note.leadsTo);
    addTechniques(out, note, tied, place);
  }
  out.isTieDestination = tied;
  return out;
}

/** What Guitar Pro says once for all notes of a beat. */
function addStroke(beat, notes) {
  const any = (what) => notes.some(({ note }) => note[what]);
  if (any("tremolo")) {
    beat.tremoloPicking = new model.TremoloPickingEffect();
    beat.tremoloPicking.marks = 3;
  }
  const struck = notes.filter(({ tied }) => !tied).map(({ note }) => note);
  beat.tap = struck.some(({ tap }) => tap);
  beat.slap = struck.some(({ slap }) => slap);
  beat.pop = struck.some(({ pop }) => pop);
  const pick = struck.find((note) => note.pick)?.pick;
  if (pick) beat.pickStroke = pick === "up" ? model.PickStroke.Up : model.PickStroke.Down;
}

/** A flam is written as a grace note before the stroke. */
function graceOf(notes) {
  const flams = notes.filter(({ note }) => note.flam);
  if (!flams.length) return [];
  const beat = new model.Beat();
  beat.graceType = model.GraceType.BeforeBeat;
  beat.duration = model.Duration.ThirtySecond;
  flams.forEach((flam) => beat.addNote(makeNote({ note: { ...flam.note, accent: false }, tied: false }, "drums", {})));
  return [beat];
}

/** The names of a part's chords, each on the beat it starts at. Frets from the lowest string, -1 = not played. */
function chordNamer(staff, chords = []) {
  const ids = new Map();
  const left = [...chords].sort((a, b) => a.tick - b.tick);
  return (beat, { from, to }) => {
    let found = null;
    // A name on ticks, a beat on the grid: the nearer of two beats is less than half of one away.
    while (left.length && left[0].tick < (from + to) / 2) found = left.shift();
    if (!found) return;
    const key = `${found.name}/${found.frets}`;
    if (!ids.has(key)) {
      const chord = new model.Chord();
      const pressed = found.frets.filter((fret) => fret > 0);
      chord.name = found.name;
      chord.firstFret = pressed.length && Math.max(...pressed) > 5 ? Math.min(...pressed) : 1;
      chord.strings = [...found.frets].reverse();
      chord.showDiagram = chord.showFingering = false;
      ids.set(key, `chord-${ids.size + 1}`);
      staff.addChord(ids.get(key), chord);
    }
    beat.chordId = ids.get(key);
  };
}

/** A hammer-on or pull-off belongs to the note before it on the same string. */
function markHammers({ notes }) {
  const last = new Map();
  for (const note of notes) {
    const before = last.get(note.string);
    if (note.hammered && before && !before.dead && before.fret !== note.fret && before.end >= note.tick) before.leadsTo = true;
    last.set(note.string, note);
  }
}

/**
 * @param {object} score
 * @param {{ title: string, artist: string, album: string }} score.song
 * @param {Array<{ start: number, length: number, num: number, den: number, tempos: Array<{ at: number, bpm: number }>, keySignature?: number }>} score.bars -
 *   in ticks, one after the other; `at` from 0 to 1 along the bar; `keySignature`: sharps (+) or flats (-) from this bar
 *   on, when it is not the song's
 * @param {Array<{ tick: number, name: string }>} [score.sections]
 * @param {number} [score.keySignature]
 * @param {Array<object>} score.parts - { type: "guitar" | "bass" | "piano" | "drums", name, notes, tuning (open strings as MIDI
 *   notes, the lowest first), capo, program, chords: [{ tick, name, frets }] }. A note: { tick, end } and, by type,
 *   { midi } for keys, { midi (a Guitar Pro articulation), ghost, accent, flam } for drums, { string (1 = the lowest), fret
 *   (from the capo), dead, hammered, tied (goes on from the note before), palm, vibrato, harmonic, pinch, accent, finger,
 *   tapLeft, tap, slap, pop, tremolo, pick: "up" | "down", slide: "shift" | "legato" (to the string's next note) | "up" |
 *   "down", bend: [{ at (ticks from the stroke), step (semitones) }] } for strings. `plain`: its length is not known
 * @returns {Uint8Array} a .gp file with a track for every part, in order
 */
export function writeScore({ song, bars, sections = [], keySignature = 0, parts }) {
  // Before the score below exists: it loads a score of its own.
  percussionIndex(PIECE_FOR_WARMUP);
  const score = new model.Score();
  score.title = song.title;
  score.artist = song.artist;
  score.album = song.album;
  bars.forEach((bar) => {
    const masterBar = new model.MasterBar();
    masterBar.timeSignatureNumerator = bar.num;
    masterBar.timeSignatureDenominator = bar.den;
    const section = sections.find(({ tick }) => tick >= bar.start && tick < bar.start + bar.length);
    if (section) {
      masterBar.section = new model.Section();
      masterBar.section.text = section.name;
    }
    bar.tempos.forEach(({ at, bpm }) => masterBar.tempoAutomations.push(model.Automation.buildTempoAutomation(false, at, bpm, 2, true)));
    score.addMasterBar(masterBar);
  });
  const bends = [];
  parts.forEach((part, index) => {
    if (part.tuning) markHammers(part);
    const { track, staff } = newTrack(part, index);
    const nameChord = chordNamer(staff, part.chords);
    writeBars(part, bars).forEach((beats, bar) => addBar(staff, beats.flatMap((written) => {
      const { length, dots, tuplet, notes } = written;
      const beat = new model.Beat();
      beat.duration = DURATIONS.get(dots ? length / 1.5 : length);
      beat.dots = dots;
      if (tuplet) [beat.tupletNumerator, beat.tupletDenominator] = tuplet;
      if (part.tuning) addStroke(beat, notes);
      notes.forEach((note) => beat.addNote(makeNote(note, part.type, { ...written, bends })));
      nameChord(beat, written);
      return [...(part.type === "drums" ? graceOf(notes) : []), beat];
    }), bars[bar].keySignature ?? keySignature));
    score.addTrack(track);
  });
  const settings = new alphaTab.Settings();
  score.finish(settings);
  // Now: finish() drops the points between the first and the last of a plain bend, and with them when it is up.
  bends.forEach(([note, bendPoints]) => Object.assign(note, { bendPoints, bendType: model.BendType.Custom }));
  return new alphaTab.exporter.Gp7Exporter().export(score, settings);
}

const PIECE_FOR_WARMUP = 36;
