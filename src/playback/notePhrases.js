/**
 * A part's notes (docs/formats/notes-json.md) → the sounds of its preview.
 *
 * On a string, notes that need no new pick (a legato slide's landing, a hammer-on, a pull-off) belong to one phrase:
 * the string rings on and only its pitch moves. The rules are the game's: a slide holds the note first and glides at its
 * end, so it arrives with the next note; a shift slide's landing is picked again; a hopo note right after a hopo note on the
 * same string is the one that is not picked; a bend curve runs from 0 to its first point and holds its last step.
 *
 * Pure functions: tests/note-phrases.js.
 *
 * @typedef {object} PreviewSound
 * @property {'string'|'piano'|'drum'} voice
 * @property {number} time - song time (s)
 * @property {number} [end] - when it stops; none for a drum hit
 * @property {number} [gain] - a note of a chord is softer than a note alone
 * @property {import('./stringVoice.js').StringPhrase} [phrase]
 * @property {number} [midi]
 * @property {object} [hit] - a drum note
 */

/** Notes on one string this close belong together. */
const LEGATO_GAP_SECONDS = 0.15;
/** A slide takes the last half of its note, a long note's no longer than this. */
const SLIDE_SECONDS = 0.3;
/** A slide into a note. */
const SLIDE_IN_SECONDS = 0.12;
const SLIDE_IN_FRETS = 3;
/** A slide to nowhere. */
const SLIDE_OFF_FRETS = 12;
const LAST_FRET = 24;
/** No hand moves the pitch in no time: a bend the score writes as a jump, and a finger put down. */
const BEND_JUMP_SECONDS = 0.04;
const FINGER_SECONDS = 0.005;
const TREMOLO_PICKS_PER_SECOND = 13;
/** Rate (Hz) and depth (semitones) of a slight and a wide vibrato. */
const VIBRATO = { 1: { rate: 5.5, depth: 0.35 }, 2: { rate: 5, depth: 0.8 } };
/** Slide out of the score: 1 shift, 2 legato, 3 out up, 4 out down, 5 pick slide down, 6 pick slide up. */
const SHIFT_SLIDE = 1;
const SLIDE_OFF = { 3: 1, 4: -1, 5: -1, 6: 1 };

const round = (value, unit) => Math.round(value / unit) * unit;
const tidy = (value) => Number(value.toFixed(4));

/** The value at `t` of straight lines between `[t, value]` points; the last one holds. */
function valueAt(points, t) {
  if (!points.length || t <= points[0][0]) return points.length ? points[0][1] : 0;
  for (let i = 1; i < points.length; i++) {
    const [t1, v1] = points[i];
    if (t > t1) continue;
    const [t0, v0] = points[i - 1];
    return t1 > t0 ? v0 + ((v1 - v0) * (t - t0)) / (t1 - t0) : v1;
  }
  return points[points.length - 1][1];
}

/** Bend of a note over its length: `[t, semitones]` points. */
export function bendPoints(note, duration) {
  const values = Array.isArray(note.bendValues) && note.bendValues.length
    ? note.bendValues
    : note.bend > 0 ? [{ position: 0, step: 0 }, { position: 1, step: note.bend }] : [];
  if (!values.length) return [];
  const points = values[0].position > 0 ? [[0, 0]] : [];
  values.forEach(({ position, step }, index) => {
    let t = Math.min(1, Math.max(0, position)) * duration;
    const last = points[points.length - 1];
    if (last && t - last[0] < BEND_JUMP_SECONDS && Math.abs(step - last[1]) > 0.001) {
      // Room up to the middle of the way to the next point
      const after = values.slice(index + 1).find((value) => value.position * duration > t);
      const room = ((after ? after.position * duration : duration) - last[0]) / (after ? 2 : 1);
      t = Math.max(t, last[0] + Math.min(BEND_JUMP_SECONDS, room));
    }
    if (last && t <= last[0]) return;
    points.push([t, step]);
  });
  return points;
}

/**
 * Where a note slides at its end: to a fret of the next note, or off the string.
 * @param {object} note
 * @param {object} [next] - the next note on the string
 * @returns {{ frets: number, off: boolean }|null}
 */
export function slideOut(note, next) {
  if (!note.slide) return null;
  const close = next && next.time - (note.time + note.duration) <= LEGATO_GAP_SECONDS ? next : null;
  let off = SLIDE_OFF[note.slideOutType] || 0;
  // A slide in alone was once written as a slide off the other way
  if (!off && !(note.slideInType > 0)) off = { unpitchUp: 1, unpitchDown: -1 }[note.slideType] || 0;
  if (off) {
    const landing = close && (close.fret - note.fret) * off > 0 ? close.fret : note.fret + off * SLIDE_OFF_FRETS;
    const frets = Math.min(LAST_FRET, Math.max(0, landing)) - note.fret;
    return frets ? { frets, off: true } : null;
  }
  if (note.slideType !== 'toNext') return null;
  const aim = note.slideTarget >= 0 && note.slideTarget !== note.fret ? note.slideTarget : close?.fret;
  return Number.isFinite(aim) && aim !== note.fret ? { frets: aim - note.fret, off: false } : null;
}

/** How a note starts after the one before it on its string: with a pick, a finger, or nothing new (a slide arrives). */
function startOf(note, previous) {
  if (!previous || note.muted || note.time - (previous.time + previous.duration) > LEGATO_GAP_SECONDS) return 'pick';
  const slide = slideOut(previous, note);
  if (slide && !slide.off && previous.fret + slide.frets === note.fret && previous.slideOutType !== SHIFT_SLIDE) return 'slide';
  if (note.hopo && previous.hopo && note.fret !== previous.fret) return note.fret > previous.fret ? 'hammer' : 'pull';
  return 'pick';
}

function modeOf(note) {
  if (note.muted) return 'dead';
  if (note.pinchHarmonic) return 'pinch';
  if (note.harmonic) return 'harmonic';
  return note.palmMuted ? 'palm' : '';
}

/** One phrase: `notes` on one string, each with its `start`, up to `end`. */
function stringSound(notes, end, following, { bass, hz }) {
  const from = notes[0].time;
  const pitch = [];
  const vibrato = [];
  const plucks = [];
  let fade = null;
  const add = (t, midi) => {
    const last = pitch[pitch.length - 1];
    if (last && t <= last.t + 0.0005) last.midi = tidy(midi);
    else pitch.push({ t: tidy(t), midi: tidy(midi) });
  };
  notes.forEach((note, index) => {
    const next = notes[index + 1] || following;
    const at = note.time - from;
    const sounding = (index + 1 < notes.length ? notes[index + 1].time : end) - note.time;
    // The curve runs over the written length, also when the next note cuts the sound
    const length = Math.max(0.01, note.duration);
    const bend = bendPoints(note, length);
    const slide = slideOut(note, next);
    const glide = Math.min(length / 2, SLIDE_SECONDS);
    // The glide ends with the sound: a string taken by the next note a little early has arrived by then
    const slideEnd = Math.min(length, sounding);
    const frets = [];
    if (note.slideInType > 0) {
      const start = note.slideInType === 1 ? -Math.min(SLIDE_IN_FRETS, note.fret) : SLIDE_IN_FRETS;
      frets.push([0, start], [Math.min(SLIDE_IN_SECONDS, length * 0.4), 0]);
    }
    if (slide) {
      const begin = Math.max(slideEnd - glide, frets.length ? frets[1][0] : 0);
      frets.push([begin, 0], [slideEnd, slide.frets]);
      if (slide.off && index === notes.length - 1) fade = { from: tidy(at + begin), to: tidy(at + slideEnd) };
    }
    const midiAt = (t) => note.midi + valueAt(bend, t) + valueAt(frets, t);
    // A finger put down or taken off moves the pitch at once, but not in no time
    if (note.start === 'hammer' || note.start === 'pull') {
      add(at, pitch[pitch.length - 1].midi);
      add(at + FINGER_SECONDS, midiAt(0));
    } else {
      add(at, midiAt(0));
    }
    [...new Set([...bend, ...frets].map(([t]) => t).concat(sounding))]
      .filter((t) => t > (index ? FINGER_SECONDS : 0) && t <= sounding + 1e-6)
      .sort((a, b) => a - b)
      .forEach((t) => add(at + t, midiAt(t)));

    const shake = VIBRATO[note.vibrato === true ? 1 : note.vibrato];
    if (shake) vibrato.push({ from: tidy(at), to: tidy(at + Math.min(length, sounding)), ...shake });

    const strength = note.accent ? 1.25 : 1;
    if (note.tremolo) {
      const picks = Math.max(1, Math.round(sounding * TREMOLO_PICKS_PER_SECOND));
      for (let i = 0; i < picks; i++) plucks.push({ t: tidy(at + (sounding * i) / picks), kind: 'pick', strength: i ? 0.8 * strength : strength });
    } else if (note.start !== 'slide') {
      plucks.push({ t: tidy(at), kind: note.start, strength: note.start === 'pick' ? strength : 0.45 });
    }
  });
  return {
    voice: 'string',
    time: from,
    end,
    phrase: {
      ...(bass ? { bass } : {}),
      ...(hz !== 440 ? { hz } : {}),
      length: tidy(end - from),
      pitch,
      ...(vibrato.length ? { vibrato } : {}),
      plucks,
      ...(modeOf(notes[0]) ? { mode: modeOf(notes[0]) } : {}),
      ...(fade ? { fade } : {}),
    },
  };
}

/**
 * @param {object[]} notes - the part's notes (`g[]` of its groups), any order
 * @param {{ bass?: boolean, hz?: number }} [options]
 * @returns {PreviewSound[]} sorted by time
 */
export function buildPreviewSounds(notes, { bass = false, hz = 440 } = {}) {
  const sounds = [];
  /** @type {Map<number, object[]>} */
  const strings = new Map();
  /** How many notes start together. */
  const together = new Map();
  const chordKey = (time) => Math.round(time * 200);
  const pitched = notes.filter((note) => {
    if (!Number.isFinite(note.midi) || !Number.isFinite(note.time)) return false;
    if (note.piece) {
      sounds.push({ voice: 'drum', time: note.time, hit: note });
      return false;
    }
    together.set(chordKey(note.time), (together.get(chordKey(note.time)) || 0) + 1);
    return true;
  });
  const gainAt = (time) => tidy(Math.pow(together.get(chordKey(time)) || 1, -0.6));

  pitched.forEach((note) => {
    const duration = Math.max(0.03, Number(note.duration) || 0);
    if (note.string > 0 && note.fret >= 0) {
      if (!strings.has(note.string)) strings.set(note.string, []);
      strings.get(note.string).push({ ...note, duration });
    } else {
      sounds.push({ voice: 'piano', time: note.time, end: note.time + duration, midi: note.midi, gain: gainAt(note.time) });
    }
  });

  strings.forEach((list) => {
    list.sort((a, b) => a.time - b.time);
    // One string plays one note at a time: the longer of two written on top of each other
    const line = [];
    list.forEach((note) => {
      const last = line[line.length - 1];
      if (last && note.time - last.time < 0.005) {
        if (note.duration > last.duration) line[line.length - 1] = note;
      } else {
        line.push(note);
      }
    });
    line.forEach((note, index) => { note.start = startOf(note, line[index - 1]); });
    for (let first = 0; first < line.length;) {
      let after = first + 1;
      while (after < line.length && line[after].start !== 'pick') after++;
      const last = line[after - 1];
      const end = Math.min(last.time + last.duration, line[after]?.time ?? Infinity);
      const sound = stringSound(line.slice(first, after), round(end, 0.001), line[after], { bass, hz });
      sounds.push({ ...sound, gain: gainAt(sound.time) });
      first = after;
    }
  });
  return sounds.sort((a, b) => a.time - b.time);
}
