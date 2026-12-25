/**
 * The parts of the package as notes on ticks for writeScore(): guitars and basses with their techniques, keys with both
 * hands, drums.
 */
import { QUARTER } from "../shared/notation.js";
import { list, number, text } from "./pack.js";

/** Open strings in standard tuning, the lowest first, by the number of strings. */
const TUNINGS = {
  guitar: { 6: [40, 45, 50, 55, 59, 64], 7: [35, 40, 45, 50, 55, 59, 64], 8: [30, 35, 40, 45, 50, 55, 59, 64] },
  bass: { 4: [28, 33, 38, 43], 5: [23, 28, 33, 38, 43], 6: [23, 28, 33, 38, 43, 48] },
};
/** Notes this close to each other, in ticks, are one chord. */
const TOGETHER = 6;
/** A gap this short between a held note and the next one is not a rest. */
const GAP = QUARTER / 4;
const MAX_FRET = 36;

/** What the package calls a part -> what it is here, null = nothing to play. */
const KINDS = [
  { pattern: /vocal|voice|lyric|sing/i, kind: null },
  { pattern: /drum|percussion/i, kind: "drums" },
  { pattern: /bass/i, kind: "bass" },
  { pattern: /guitar|lead|rhythm|combo/i, kind: "guitar" },
  { pattern: /piano|key|synth|organ|harpsi|accordion|celesta/i, kind: "piano" },
];

export function kindOf({ type, name, id, notation, drumTab, tuning }) {
  if (drumTab) return "drums";
  const strings = list(tuning).length;
  for (const words of [type, name, id]) {
    const found = KINDS.find(({ pattern }) => pattern.test(text(words)));
    // Four or five strings are a bass, whatever a converter has put into "type".
    if (found) return found.kind === "guitar" && (strings === 4 || strings === 5) ? "bass" : found.kind;
  }
  if (notation) return "piano";
  return strings === 4 || strings === 5 ? "bass" : "guitar";
}

/** The first of every stroke that is written twice. */
function once(notes, keyOf) {
  const seen = new Set();
  return notes.filter((note) => !seen.has(keyOf(note)) && seen.add(keyOf(note)));
}

// ---- strings -----------------------------------------------------------------------------------------------------

const isNote = ({ t, s, f }) => number(t) >= 0 && Number.isInteger(s) && s >= 0 && s < 8 && Number.isInteger(f) && f >= 0 && f <= MAX_FRET;

/** All notes and chords of a chart. One that has only its levels of difficulty gives the hardest of every phrase. */
function chartNotes(chart) {
  let sources = [chart];
  if (!list(chart?.notes).length && !list(chart?.chords).length) {
    sources = list(chart?.phrases).flatMap((phrase) => list(phrase?.levels).reduce((best, level) => (number(level?.difficulty, 0) >= number(best?.difficulty, -1) ? level : best), null) ?? []);
  }
  const templates = list(chart?.templates);
  const chords = sources.flatMap((source) => list(source?.chords));
  return {
    chords,
    notes: [
      ...chords.flatMap((chord) => {
        const own = list(chord?.notes);
        // A repeated chord may leave its notes out: they are the ones of its shape.
        const { frets, fingers } = templates[chord?.id] ?? {};
        const notes = own.length ? own : list(frets).flatMap((fret, string) => (fret >= 0 ? [{ s: string, f: fret }] : []));
        // The shape names the fingers for all its chords. Its 0 is an open string, a note's own 0 the thumb.
        return notes.map((note) => ({ ...note, t: chord.t, fg: note?.fg >= 0 ? note.fg : note?.f > 0 && fingers?.[note.s] > 0 ? fingers[note.s] : -1 }));
      }),
      ...sources.flatMap((source) => list(source?.notes)),
    ].filter((note) => note && isNote(note)),
  };
}

/** Height of a bend over the note: its own curve, or the usual one for the kind of bend. `length` in ticks. */
function bendCurve(note, onset, length, tickOf) {
  const peak = number(note.bn, 0);
  const curve = list(note.bnv).map((point) => ({ at: Math.max(0, tickOf(number(note.t) + number(point?.t, 0)) - onset), step: Math.max(0, number(point?.v, 0)) })).sort((a, b) => a.at - b.at);
  // A curve that begins later rises up to its first point.
  if (curve.length && curve[0].at > TOGETHER) curve.unshift({ at: 0, step: 0 });
  if (curve.some(({ step }) => step > 0)) return curve;
  if (!(peak > 0)) return null;
  const at = (...steps) => steps.map((step, index) => ({ at: (length * index) / (steps.length - 1), step: step * peak }));
  return [at(0, 1, 1), at(1, 0), at(1, 1), at(1, 1, 0), at(0, 1, 0)][number(note.bt, 0)] ?? at(0, 1, 1);
}

/** Puts chords on one tick and gives the notes their ends. */
function settle(notes, tickOf) {
  notes.sort((a, b) => a.tick - b.tick);
  const starts = [];
  for (const note of notes) {
    if (!starts.length || note.tick - starts.at(-1) > TOGETHER) starts.push(note.tick);
    note.tick = starts.at(-1);
  }
  const after = (tick) => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (starts[middle] >= tick) high = middle;
      else low = middle + 1;
    }
    return starts[low] ?? Infinity;
  };
  for (const note of notes) {
    note.plain = !(note.length > 0);
    note.end = note.plain ? note.tick + 1 : Math.max(note.tick + 1, Math.round(tickOf(note.time + note.length)));
    const next = after(note.plain ? note.tick + 1 : note.end);
    if (note.plain) note.end = Math.min(next, note.tick + QUARTER);
    else if (next - note.end <= GAP) note.end = next;
  }
  return notes;
}

/** What a finger that slides on, and does not strike again, leaves out. */
const NOT_STRUCK = { plain: false, hammered: false, accent: false, tap: false, slap: false, pop: false, tied: false, pick: null, bend: null, slide: null, finger: -1 };

/** Slides, tied notes and hammer-ons: what a note has to do with the next one on its string. */
function connect(notes) {
  const strings = new Map();
  for (const note of notes) strings.set(note.string, [...(strings.get(note.string) ?? []), note]);
  const out = [];
  for (const line of strings.values()) {
    let before = null;
    line.forEach((note, index) => {
      if (note.hammered && !note.tied) {
        if (before && !before.dead && before.fret !== note.fret && note.tick - before.end <= QUARTER && !["up", "down"].includes(before.slide)) {
          // The string sounds until the finger comes down.
          if (before.end < note.tick) Object.assign(before, { end: note.tick, plain: false });
        } else if (note.hammerOn) note.tapLeft = true;
      }
      out.push(note);
      before = note;

      const next = line[index + 1];
      const near = next && next.tick - note.end <= GAP;
      const { slideTo, slideOut, link } = note;
      const slides = slideTo >= 0 && slideTo !== note.fret;
      if (link && near && next.fret === (slides ? slideTo : note.fret)) {
        // Struck once: the next note only says what goes on with the string.
        Object.assign(note, { end: next.tick, plain: false });
        if (slides) note.slide = "legato";
        else next.tied = true;
      } else if (slides && near && next.fret === slideTo) Object.assign(note, { end: next.tick, plain: false, slide: "shift" });
      else if (slides) {
        // The fret it slides to has no note of its own.
        const length = note.end - note.tick;
        const grid = length >= QUARTER / 2 ? QUARTER / 4 : length / 2;
        const middle = note.tick + Math.round(length / 2 / grid) * grid;
        before = { ...note, ...NOT_STRUCK, tick: middle, fret: slideTo };
        out.push(before);
        Object.assign(note, { end: middle, plain: false, slide: "legato" });
      } else if (slideOut >= 0 && slideOut !== note.fret) note.slide = slideOut > note.fret ? "up" : "down";
    });
  }
  return out.sort((a, b) => a.tick - b.tick);
}

/** Half steps to tune by, and what is left of them as another A4. */
function readPitch(cents) {
  // -1200 is a bass or a baritone written an octave higher; up to a whole tone is a recording at another pitch.
  const steps = Math.abs(cents) > 200 ? Math.round(cents / 100) : 0;
  return { steps, a4: 440 * 2 ** ((cents - steps * 100) / 1200) };
}

function readTuning(kind, offsets, notes, steps) {
  const highest = notes.reduce((most, { string }) => Math.max(most, string), 0);
  let count = offsets.length;
  // Converters write six strings for a bass of four.
  if (kind === "bass" && count === 6 && highest <= 4) count = 4;
  const sizes = Object.keys(TUNINGS[kind]).map(Number);
  count = sizes.find((size) => size >= Math.max(count, highest)) ?? sizes.at(-1);
  return TUNINGS[kind][count].map((open, string) => open + Math.round(number(offsets[string], 0)) + steps);
}

/**
 * Whether the frets are counted from the nut. The format does not say, and both are in use. A finger cannot press behind
 * the capo: a note there means that the frets are counted from it.
 */
const countsFromNut = (capo, notes) => capo > 0 && !notes.some(({ fret }) => fret > 0 && fret <= capo);

function stringPart(kind, chart, { tuning, capo, cents }, tickOf) {
  const { notes: raw, chords } = chartNotes(chart);
  let notes = raw.map((note) => {
    const [time, string, fret] = [note.t, note.s + 1, note.f];
    const tick = Math.max(0, Math.round(tickOf(time)));
    const length = Math.max(0, number(note.sus, 0));
    return {
      time, tick, string, fret, length,
      dead: Boolean(note.mt || note.fhm),
      palm: Boolean(note.pm),
      vibrato: Boolean(note.vb),
      harmonic: Boolean(note.hm),
      pinch: Boolean(note.hp),
      tremolo: Boolean(note.tr),
      accent: Boolean(note.ac),
      tap: Boolean(note.tp),
      slap: note.slp === true || note.slp > 0,
      pop: note.plk === true || note.plk > 0,
      hammered: Boolean(note.ho || note.po),
      hammerOn: Boolean(note.ho),
      link: Boolean(note.ln),
      slideTo: number(note.sl, -1),
      slideOut: number(note.slu, -1),
      finger: [0, 1, 2, 3, 4].includes(note.fg) ? note.fg : -1,
      pick: { 0: "down", 1: "up" }[note.pkd] ?? null,
      bend: bendCurve(note, tick, Math.max(1, length ? tickOf(time + length) - tick : QUARTER), tickOf),
    };
  });
  if (!notes.length) return null;
  const { steps, a4 } = readPitch(cents);
  const open = readTuning(kind, tuning, notes, steps);
  const fromNut = countsFromNut(capo, notes);
  const fretOf = (fret) => (fromNut && fret > 0 ? fret - capo : fret);
  notes = once(settle(notes.filter(({ string }) => string <= open.length), tickOf), ({ tick, string }) => `${tick}/${string}`);
  for (const note of notes) Object.assign(note, { fret: fretOf(note.fret), slideTo: note.slideTo >= 0 ? fretOf(note.slideTo) : -1, slideOut: note.slideOut >= 0 ? fretOf(note.slideOut) : -1 });

  const templates = list(chart.templates);
  const named = [...chords.map(({ t, id }) => ({ t, id })), ...list(chart.handshapes).map((shape) => ({ t: shape?.start_time, id: shape?.chord_id }))];
  const names = new Map();
  for (const { t, id } of named) {
    const name = text(templates[id]?.displayName) || text(templates[id]?.name);
    if (!name || !(number(t) >= 0)) continue;
    const tick = Math.max(0, Math.round(tickOf(number(t))));
    if (!names.has(tick)) names.set(tick, { tick, name, frets: open.map((_, string) => fretOf(number(templates[id].frets?.[string], -1))) });
  }
  return { type: kind, tuning: open, capo, a4, notes: connect(notes), chords: [...names.values()] };
}

// ---- keys --------------------------------------------------------------------------------------------------------

/** Seconds by which a grace note comes before its main note, at least. */
const GRACE = 0.02;

/** Notes of staff notation: times in seconds, lengths as written values. */
function notationNotes(notation, tickOf) {
  const staves = list(notation?.staves);
  const handOf = new Map(staves.map(({ id, clef }, index) => [id, staves.length < 2 ? null : /^lh$/i.test(text(id)) || (!/^rh$/i.test(text(id)) && (/^F/.test(text(clef)) || index > 0)) ? "L" : "R"]));
  const notes = [];
  const sounding = new Map();
  for (const measure of list(notation?.measures)) {
    for (const [staff, { voices } = {}] of Object.entries(measure?.staves ?? {})) {
      for (const [beat, next] of list(voices).flatMap((voice) => list(voice?.beats).map((beat, index, beats) => [beat, beats[index + 1]]))) {
        const time = number(beat?.t);
        if (!(time >= 0) || beat.rest) continue;
        // A grace note is played when it has a time of its own. One on its main note's time is only ink.
        if (beat.grace && !(number(next?.t) - time > GRACE)) continue;
        const [num, den] = list(beat.tu).map(Number);
        const written = ((4 * QUARTER) / number(beat.dur, 4)) * (2 - 0.5 ** number(beat.dot, 0)) * (num > 0 && den > 0 ? den / num : 1);
        const tick = Math.max(0, Math.round(tickOf(time)));
        for (const note of list(beat.notes)) {
          const midi = number(note?.midi);
          if (!Number.isInteger(midi) || midi < 0 || midi > 127) continue;
          const key = `${staff}/${midi}`;
          const end = beat.grace ? Math.round(tickOf(number(next.t))) : tick + Math.round(written);
          if (note.tied && sounding.has(key)) sounding.get(key).end = end;
          else {
            const struck = { tick, end, midi, hand: handOf.get(staff) ?? null };
            sounding.set(key, struck);
            notes.push(struck);
          }
        }
      }
    }
  }
  return notes;
}

/** Keys in a chart for strings: string * 24 + fret is the MIDI note. */
function wireKeys(chart, tickOf) {
  const notes = chartNotes(chart).notes.map(({ t: time, s, f, sus, hand }) => (
    { time, tick: Math.max(0, Math.round(tickOf(time))), length: Math.max(0, number(sus, 0)), midi: s * 24 + f, hand: { rh: "R", lh: "L" }[hand] ?? null }
  ));
  return settle(notes.filter(({ midi }) => midi <= 127), tickOf);
}

function keysPart(chart, notation, tickOf) {
  const wire = wireKeys(chart, tickOf);
  const staves = notationNotes(notation, tickOf);
  const notes = staves.length && !wire.some(({ hand }) => hand) ? staves : wire;
  return notes.length ? { type: "piano", notes: once(notes.sort((a, b) => a.tick - b.tick), ({ tick, midi, hand }) => `${tick}/${midi}/${hand}`) } : null;
}

/** One track, or one for each hand. Notes nobody gave to a hand go with the nearer one. */
export function splitHands(part) {
  const known = part.notes.filter(({ hand }) => hand);
  if (new Set(known.map(({ hand }) => hand)).size < 2) return [{ ...part, hand: null }];
  const middle = (hand) => {
    const own = known.filter((note) => note.hand === hand);
    return own.reduce((sum, { midi }) => sum + midi, 0) / own.length;
  };
  const [right, left] = [middle("R"), middle("L")];
  const handOf = ({ hand, midi }) => hand ?? (Math.abs(midi - right) <= Math.abs(midi - left) ? "R" : "L");
  return ["R", "L"].map((hand) => ({ ...part, hand, notes: part.notes.filter((note) => handOf(note) === hand) }));
}

// ---- drums -------------------------------------------------------------------------------------------------------

/** Drums and cymbals -> Guitar Pro articulations, plain and choked (src/services/drums/drumHits.js reads them). */
const PIECES = {
  kick: [36], snare: [38], snare_xstick: [37], tom_hi: [50], tom_mid: [47], tom_low: [43], tom_floor: [41],
  hh_closed: [42], hh_open: [46], hh_pedal: [44], stack: [49, 97], crash_l: [49, 97], crash_r: [57, 98], splash: [55, 95], china: [52, 96],
  ride: [51, 94], ride_bell: [53, 94], bell: [53, 94],
};
/** From this velocity on a stroke is an accent. */
const LOUD = 120;

function drumsPart(tab, tickOf) {
  const hits = [];
  for (const hit of list(tab?.hits)) {
    const time = number(hit?.t);
    const [plain, choked] = PIECES[text(hit?.p)] ?? [];
    if (!(time >= 0) || !plain) continue;
    const tick = Math.max(0, Math.round(tickOf(time)));
    const midi = number(hit.k, 0) > 0 && choked ? choked : plain;
    hits.push({ time, tick, length: 0, midi, ghost: Boolean(hit.g), flam: Boolean(hit.f), accent: number(hit.v, 100) >= LOUD });
  }
  return hits.length ? { type: "drums", notes: once(settle(hits, tickOf), ({ tick, midi }) => `${tick}/${midi}`) } : null;
}

// ---- the package -------------------------------------------------------------------------------------------------

/**
 * The parts of a package with everything they are read from: { name, kind, chart, notation, tab, tuning, capo, cents, tones }.
 * @returns {Promise<{ parts: Array<object>, unread: string[] }>} `unread`: names of parts whose files are missing or broken
 */
export async function openParts({ manifest, json }) {
  const parts = [];
  const unread = [];
  const entries = list(manifest.arrangements).filter((entry) => entry && typeof entry === "object");
  // The song's own drum_tab repeats the first drum part when there are drum parts.
  if (manifest.drum_tab && !entries.some((entry) => entry.drum_tab)) entries.push({ name: "Drums", type: "drums", drum_tab: manifest.drum_tab, tones: manifest.drum_tones });
  for (const entry of entries) {
    let chart = null;
    let notation = null;
    let tab = null;
    try {
      [chart, notation, tab] = await Promise.all([json(entry.file), json(entry.notation), json(entry.drum_tab)]);
    } catch (error) {
      console.warn("[feedpak] part skipped", error);
    }
    const tuning = list(entry.tuning).length ? entry.tuning : list(chart?.tuning);
    const name = text(entry.name) || text(chart?.name) || text(tab?.name) || text(entry.id);
    const kind = kindOf({ type: entry.type, name, id: entry.id, notation: entry.notation, drumTab: entry.drum_tab, tuning });
    if (!kind) continue;
    if (!chart && !notation && !tab) {
      unread.push(name);
      continue;
    }
    parts.push({
      name: name || { guitar: "Guitar", bass: "Bass", piano: "Piano", drums: "Drums" }[kind],
      kind, chart, notation, tab, tuning,
      capo: Math.min(12, Math.max(0, Math.round(number(entry.capo ?? chart?.capo, 0)))),
      cents: number(entry.centOffset ?? chart?.centOffset, 0),
      tones: entry.tones ?? chart?.tones ?? null,
    });
  }
  return { parts, unread };
}

/** The first and the last second a part plays something. */
export function spanOf({ chart, notation, tab }) {
  const times = [
    ...chartNotes(chart).notes.flatMap(({ t, sus }) => [t, t + number(sus, 0)]),
    ...list(notation?.measures).flatMap(({ staves }) => Object.values(staves ?? {}).flatMap(({ voices }) => list(voices).flatMap((voice) => list(voice?.beats).map((beat) => number(beat?.t))))),
    ...list(tab?.hits).map((hit) => number(hit?.t)),
  ].filter((time) => time >= 0);
  return times.reduce((span, time) => ({ first: Math.min(span.first, time), last: Math.max(span.last, time) }), { first: Infinity, last: -Infinity });
}

/** @returns {object|null} a part for writeScore(), null when it has no notes */
export function readPart({ kind, chart, notation, tab, tuning, capo, cents }, tickOf) {
  if (kind === "drums") return drumsPart(tab, tickOf);
  if (kind === "piano") return keysPart(chart, notation, tickOf);
  return stringPart(kind, chart, { tuning, capo, cents }, tickOf);
}
