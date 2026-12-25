/**
 * The song's beats as bars on ticks, and the way between ticks and seconds. The package says when every beat of the
 * recording is, so a bar's time comes from there and nothing has to be synced.
 */
import { QUARTER } from "../shared/notation.js";
import { list, number, text } from "./pack.js";

const WHOLE = 4 * QUARTER;
/** Beats nearer than this are one beat, written twice. */
const SAME_BEAT = 0.005;
/** A note this much before the first beat still belongs to it. */
const EARLY = 0.03;
/** A tempo inside a bar is written when without it a beat would be this far off, in seconds. */
const UNEVEN = 0.001;
/** A new tempo is worth a mark from this change on. The bar lines keep their own times without it. */
const NEW_TEMPO = 0.01;
/** Beats quicker than this in threes are eighths: 6/8, 9/8, 12/8. */
const QUICK = 0.3;
/** No meter is longer: the beats have no bar lines. */
const LONGEST_BAR = 32;
/** More bars than an importer may hand over (src/importers/songDraft.js). */
const MAX_BARS = 5000;
const DEFAULT_BPM = 120;

const byTime = (entries) => entries.filter(({ time }) => Number.isFinite(time)).sort((a, b) => a.time - b.time);

/** Beats as { time, down }. */
export function readBeats(source) {
  const beats = byTime(list(source).map((beat) => ({ time: number(beat?.time), measure: number(beat?.measure, -1) })));
  // By the format only the first beat of a bar has a number and the others -1. Some converters number every beat with its
  // bar: 1 1 1 1 2 2 2 2. In both a bar begins where a number follows something else.
  return beats
    .map((beat, index) => ({ time: beat.time, down: beat.measure >= 0 && beat.measure !== beats[index - 1]?.measure }))
    .filter((beat, index, all) => {
      const twin = index > 0 && beat.time - all[index - 1].time < SAME_BEAT;
      if (twin && beat.down) all[index - 1].down = true;
      return !twin;
    });
}

const readMeters = (source) => byTime(list(source).map((entry) => ({ time: number(entry?.time), num: number(entry?.ts?.[0]), den: number(entry?.ts?.[1]) })))
  .filter(({ num, den }) => Number.isInteger(num) && num >= 1 && num <= 32 && [1, 2, 4, 8, 16, 32].includes(den));

const readTempos = (source) => byTime(list(source).map((entry) => ({ time: number(entry?.time), bpm: number(entry?.bpm) }))).filter(({ bpm }) => bpm >= 10 && bpm <= 1000);

/** Beats for a package without any: from its tempos and time signatures, or at 120 in 4/4. */
function beatsFromTempos(tempos, meters, end) {
  const beats = [];
  let time = Math.max(0, tempos[0]?.time ?? 0);
  let place = 0;
  while (time <= end + EARLY && beats.length < MAX_BARS * 4) {
    const { num, den } = meters.findLast((meter) => meter.time <= time + EARLY) ?? { num: 4, den: 4 };
    beats.push({ time, down: place % num === 0 });
    place = (place % num) + 1;
    time += ((60 / (tempos.findLast((tempo) => tempo.time <= time + EARLY)?.bpm ?? DEFAULT_BPM)) * 4) / den;
  }
  return beats;
}

/**
 * The meter of a bar with `count` beats, each `beat` seconds long.
 * @param {number} usual - beats of most bars in this meter: two in 6/8 are beats of a dotted quarter
 */
function meterOf(count, beat, meter, usual) {
  if (!meter) return { num: count, den: count > 3 && count % 3 === 0 && beat < QUICK ? 8 : 4 };
  return { num: count * (meter.num % usual === 0 ? meter.num / usual : 1), den: meter.den };
}

const mostCommon = (values) => {
  const counts = new Map();
  values.forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
};

/**
 * @param {{ beats?: object[], tempos?: object[], time_signatures?: object[] }} source
 * @param {{ first: number, last: number }} notes - the first and the last note, in seconds
 * @returns {{ bars: Array<object>, tickOf: (time: number) => number, timeOf: (tick: number) => number, guessed: boolean }}
 *   bars for writeScore(); `guessed`: the package says nothing about its beats
 */
export function readTimeline(source, { first, last }) {
  const meters = readMeters(source.time_signatures);
  const tempos = readTempos(source.tempos);
  let beats = readBeats(source.beats);
  const guessed = beats.length < 2 && !tempos.length;
  if (beats.length < 2) beats = beatsFromTempos(tempos, meters, last);
  if (!beats.some(({ down }) => down)) beats.forEach((beat, index) => { beat.down = index % 4 === 0; });

  // Whole beats up to the first bar line, only as many as there are notes for.
  const start = beats.findIndex(({ down }) => down);
  const early = beats.slice(0, start);
  beats = beats.slice(start);
  const firstBeat = (beats[1]?.time ?? beats[0].time + 0.5) - beats[0].time;
  const upbeats = [];
  while (first < (upbeats[0] ?? beats[0].time) - EARLY && (upbeats[0] ?? beats[0].time) > 0) {
    const before = early.pop()?.time ?? (upbeats[0] ?? beats[0].time) - firstBeat;
    upbeats.unshift(Math.max(0, before));
  }

  const groups = [];
  for (const { time, down } of beats) {
    if (down || groups.at(-1).length === LONGEST_BAR) groups.push([]);
    groups.at(-1).push(time);
  }
  // The last bar may break off, and notes may go on after it.
  const lastBeat = beats.length > 1 ? beats.at(-1).time - beats.at(-2).time : firstBeat;
  const usual = groups.length > 1 ? groups.at(-2).length : Math.max(4, groups[0].length);
  while (groups.at(-1).length < usual) groups.at(-1).push(groups.at(-1).at(-1) + lastBeat);
  while (groups.at(-1).at(-1) + lastBeat < last + SAME_BEAT && groups.length < MAX_BARS) {
    const from = groups.at(-1).at(-1) + lastBeat;
    groups.push(Array.from({ length: usual }, (_, index) => from + index * lastBeat));
  }
  const end = groups.at(-1).at(-1) + lastBeat;
  // From the first bar line back: only the very first bar may be a short one.
  const size = groups[0].length;
  while (upbeats.length) groups.unshift(upbeats.splice(-size));
  const meterAt = groups.map(([time], index) => meters.findLast((meter) => meter.time <= time + EARLY) ?? (index ? undefined : meters[0]));

  const bars = [];
  const times = [];
  const ticks = [];
  let at = 0;
  let written = 0;
  groups.forEach((group, index) => {
    const stop = groups[index + 1]?.[0] ?? end;
    const seconds = stop - group[0];
    const usualBeats = mostCommon(groups.filter((_, other) => meterAt[other] === meterAt[index]).map(({ length }) => length));
    const { num, den } = meterOf(group.length, seconds / group.length, meterAt[index], usualBeats);
    const length = (num * WHOLE) / den;
    group.forEach((time, place) => {
      times.push(time);
      ticks.push(at + (place * length) / group.length);
    });
    const bpm = (span, part) => Math.round((((length / QUARTER) * part * 60) / span) * 1000) / 1000;
    const uneven = Math.max(...group.map((time, place) => Math.abs(time - group[0] - (seconds * place) / group.length))) > UNEVEN;
    let marks = [];
    if (uneven) marks = group.map((time, place) => ({ at: place / group.length, bpm: bpm((group[place + 1] ?? stop) - time, 1 / group.length) }));
    else if (Math.abs(bpm(seconds, 1) / written - 1) > NEW_TEMPO || !index) marks = [{ at: 0, bpm: bpm(seconds, 1) }];
    if (marks.length) written = marks.at(-1).bpm;
    bars.push({ start: at, length, num, den, tempos: marks });
    at += length;
  });
  times.push(end);
  ticks.push(at);

  /** Between two known points a straight line, before and after them the same line on. */
  const along = (from, to) => (value) => {
    let low = 0;
    let high = from.length - 2;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (from[middle] <= value) low = middle;
      else high = middle - 1;
    }
    return to[low] + ((value - from[low]) * (to[low + 1] - to[low])) / (from[low + 1] - from[low]);
  };
  return { bars, tickOf: along(times, ticks), timeOf: along(ticks, times), guessed };
}

/** Sharps (+) or flats (-) of the major scale on each note. */
const FIFTHS = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, F: -1 };
/** Of the modes, against the major scale on the same note. */
const MODES = [[/mixolydian/, -1], [/dorian/, -2], [/phrygian/, -4], [/locrian/, -5], [/lydian/, 1], [/minor|aeolian|blues/, -3]];

/** "Em" with "natural_minor", "Bb" with "major"... -> its key signature, undefined when it says no key. */
export function keySignatureOf({ key, scale }) {
  const [, note, accidental, minor] = /^([A-G])([#♯b♭]?)\s*(m(?!aj)|min)?/.exec(text(key)) ?? [];
  if (!note) return undefined;
  const mode = MODES.find(([name]) => name.test(text(scale).toLowerCase()))?.[1] ?? (minor ? -3 : 0);
  const fifths = FIFTHS[note] + ({ "#": 7, "♯": 7, b: -7, "♭": -7 }[accidental] ?? 0) + mode;
  // Nobody writes more than seven: the same key by its other name.
  return fifths > 7 ? fifths - 12 : fifths < -7 ? fifths + 12 : fifths;
}

/**
 * Gives every bar the key signature it has.
 * @param {Array<{ time: number, fifths: number }>} changes
 */
export function addKeySignatures({ bars, timeOf }, changes) {
  const known = byTime(changes).filter(({ fifths }) => Number.isInteger(fifths) && Math.abs(fifths) <= 7);
  for (const bar of bars) bar.keySignature = (known.findLast(({ time }) => time <= timeOf(bar.start) + EARLY) ?? known[0])?.fifths ?? 0;
}

const SECTION_NAMES = { noguitar: "No guitar", prechorus: "Pre-chorus", postchorus: "Post-chorus", preverse: "Pre-verse", postverse: "Post-verse" };

/** Section names on the bars they are nearest to. */
export function readSections(source, { bars, tickOf }) {
  const found = new Map();
  for (const { time, name } of byTime(list(source).map((section) => ({ time: number(section?.time), name: text(section?.name) })))) {
    if (!name) continue;
    const tick = tickOf(time);
    const bar = bars.reduce((best, { start }) => (Math.abs(start - tick) < Math.abs(best - tick) ? start : best), 0);
    const plain = name.replace(/_/g, " ").trim();
    found.set(bar, SECTION_NAMES[plain.toLowerCase().replace(/[ -]/g, "")] ?? plain[0].toUpperCase() + plain.slice(1));
  }
  return [...found].map(([tick, name]) => ({ tick, name }));
}
