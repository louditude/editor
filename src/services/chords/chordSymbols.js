/**
 * Chord symbols: parse, transpose, spell (sharps / flats by key), and the pitch frame of a
 * string part (capo + tuning shift). Plain ESM without dependencies: the editor, the
 * Songsterr main-process code and Node tests use it. See docs/reference/chord-names.md.
 */

const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Sharps of a key signature, in order (F# first). */
const SHARP_ORDER = [6, 1, 8, 3, 10];
/** Sharps (> 0) or flats (< 0) of each major key by tonic pitch class (Gb, not F#: 6 flats). */
const MAJOR_SIGNATURE = [0, -5, 2, -3, 4, -1, -6, 1, -4, 3, -2, 5];

export const mod12 = (value) => ((Math.round(value) % 12) + 12) % 12;

/** Pitch class of a note name ("C", "F#", "Bb", "E♭"), or null. */
export function pitchClassOf(name) {
  const m = /^([A-G])([#♯b♭]*)$/.exec(String(name || '').trim());
  if (!m) return null;
  let pc = LETTER_PC[m[1]];
  for (const ch of m[2]) pc += ch === '#' || ch === '♯' ? 1 : -1;
  return mod12(pc);
}

/**
 * Key signature of a key: sharps (> 0) or flats (< 0).
 * @param {{ tonic: number, minor: boolean }} key
 */
export function keySignature(key) {
  if (!key) return 0;
  const major = key.minor ? mod12(key.tonic + 3) : mod12(key.tonic);
  return MAJOR_SIGNATURE[major];
}

/**
 * Name of a pitch class in a key: the key's own sharps are sharps, every other black key a flat
 * (borrowed chords are flat-side: Bb, Eb and Ab in G major), except F#, which stays sharp unless the
 * key has two flats or more (D/F#, F#m7b5 in C), and a minor key's leading tone, always a sharp
 * (F#dim in G minor, G# in A minor, D# in E minor).
 *
 * @param {number} pc
 * @param {{ tonic: number, minor: boolean }|null} key
 */
export function spellPitchClass(pc, key) {
  const p = mod12(pc);
  const sig = keySignature(key);
  if (NAMES_FLAT[p] === NAMES_SHARP[p]) return NAMES_FLAT[p];
  if (key?.minor && p === mod12(key.tonic + 11)) return NAMES_SHARP[p];
  if (sig > 0) return SHARP_ORDER.slice(0, sig).includes(p) || p === 6 ? NAMES_SHARP[p] : NAMES_FLAT[p];
  if (p === 6) return sig <= -2 ? 'Gb' : 'F#';
  return NAMES_FLAT[p];
}

/** Characters some chord texts use that our fonts (game, sheets) may lack, and Rocksmith's "Maj". */
function asciiSuffix(suffix) {
  return String(suffix || '')
    .replace(/Maj/g, 'maj')
    .replace(/♭/g, 'b')
    .replace(/♯/g, '#')
    .replace(/Δ7?/g, 'maj7')
    .replace(/ø7?/g, 'm7b5')
    .replace(/°/g, 'dim')
    .replace(/\s+/g, '');
}

/** What may follow the root of a chord symbol (anything else, e.g. "Chorus", is not a chord). */
const SUFFIX_RE = /^(maj|min|mi|ma|m|M|dim|aug|sus|add|no|omit|alt|[0-9]|[#b+\-°øΔ()♭♯,.^])*$/;

/** Intervals (semitones from the root) of a chord quality, e.g. "m7b5" -> [0, 3, 6, 10]. */
export function qualityIntervals(rawSuffix) {
  let q = asciiSuffix(rawSuffix).replace(/[(),]/g, '');
  const set = new Set([0]);
  let third = 4;
  let fifth = 7;
  let power = false;
  let susTone = null;
  // Rocksmith: "Maj7(no 3)", "C/E(no 5)" (a tone the shape leaves out).
  const noThird = /(no|omit)3/.test(q);
  const noFifth = /(no|omit)5/.test(q);
  q = q.replace(/(no|omit)(3|5)/g, '');
  if (/^(maj|M(?!aj)|ma(?!j))/.test(q) && !/^m(?!aj)/.test(q)) {
    // major-seventh family: "maj" below
  } else if (/^(m(?!aj)|min|mi|-)/.test(q)) {
    third = 3;
    q = q.replace(/^(min|mi|m|-)/, '');
  }
  if (/^dim/.test(q)) {
    third = 3;
    fifth = 6;
    q = q.replace(/^dim/, '');
    if (/^7/.test(q)) {
      set.add(9);
      q = q.slice(1);
    }
  }
  if (/^(aug|\+)/.test(q)) {
    fifth = 8;
    q = q.replace(/^(aug|\+)/, '');
  }
  if (/^5(?!\d)/.test(q)) {
    power = true;
    q = q.replace(/^5/, '');
  }
  const sus = /sus(2|4)?/.exec(q);
  if (sus) {
    susTone = sus[1] === '2' ? 2 : 5;
    q = q.replace(/sus(2|4)?/, '');
  }
  const majorSeventh = /maj(7|9|11|13)|M(7|9|11|13)|ma7|\^/.exec(q);
  if (majorSeventh) {
    set.add(11);
    // Its own number only: "maj7(#11)" has no ninth.
    const n = Number(majorSeventh[1] || majorSeventh[2] || 7);
    if (n >= 9) set.add(2);
    if (n >= 13) set.add(9);
    q = q.replace(/maj(7|9|11|13)|ma7|M(7|9|11|13)|\^7?/, '');
  }
  // "Cmaj", "CMaj", "CM": the major triad (Rocksmith's "FMajb5": a major chord with a flat fifth).
  q = q.replace(/^(maj|ma|M)/, '');
  if (/^(7|9|11|13)/.test(q)) {
    set.add(10);
    const n = Number(/^(\d+)/.exec(q)[1]);
    if (n >= 9) set.add(2);
    if (n >= 11) set.add(5);
    if (n >= 13) set.add(9);
    q = q.replace(/^\d+/, '');
  }
  if (/^6/.test(q)) {
    set.add(9);
    q = q.replace(/^6/, '');
    if (/^9/.test(q)) set.add(2);
  }
  if (/add(9|2)/.test(q)) set.add(2);
  if (/add(11|4)/.test(q)) set.add(5);
  if (/b5/.test(q)) fifth = 6;
  if (/#5/.test(q)) fifth = 8;
  if (/b9/.test(q)) set.add(1);
  if (/#9/.test(q)) set.add(3);
  if (/#11/.test(q)) set.add(6);
  if (!power && !(noThird && susTone === null)) set.add(susTone ?? third);
  if (!noFifth) set.add(fifth);
  return [...set].sort((a, b) => a - b);
}

/**
 * Parses a chord symbol: "Am7", "G/B", "F#m7b5", "C(add9)", "Bb5". The first word counts ("Am x2").
 * Returns null for "N.C.", empty or non-chord text. `nc: true` for "N.C." / "NC".
 *
 * @param {string} text
 * @returns {{ root: number, bass: number, intervals: number[], suffix: string, bassText: string|null, text: string }|{ nc: true, text: string }|null}
 */
export function parseChordSymbol(text) {
  // Rocksmith writes "EMaj7(no 3)": the space inside the brackets is part of the chord.
  const raw = String(text || '')
    .trim()
    .replace(/\(([^)]*)\)/g, (_, inner) => `(${inner.replace(/\s+/g, '')})`);
  if (!raw) return null;
  if (/^(n\.?\s?c\.?|no chord)$/i.test(raw)) return { nc: true, text: 'N.C.' };
  const word = raw.split(/\s+/)[0].replace(/6\/9/, '69');
  // A bracketed tail may follow the bass ("C/E(no5)"); it belongs to the quality.
  const m = /^([A-G][#♯b♭]?)([^/]*)(?:\/([A-G][#♯b♭]?))?(\([^)]*\))?$/.exec(word);
  if (!m) return null;
  const root = pitchClassOf(m[1]);
  if (root === null) return null;
  const written = `${m[2] || ''}${m[4] || ''}`.replace(/Maj/g, 'maj');
  if (!SUFFIX_RE.test(written)) return null;
  const bass = m[3] ? pitchClassOf(m[3]) : root;
  if (bass === null) return null;
  // "Cmaj" / "CM" is the plain major chord: written "C".
  const suffix = /^(maj|ma|M)$/.test(written) ? '' : asciiSuffix(written);
  return {
    root,
    bass,
    intervals: qualityIntervals(written),
    suffix,
    // As written, in plain ASCII ("E♭m" -> "Ebm", "EbMaj7" -> "Ebmaj7").
    text: `${asciiSuffix(m[1])}${suffix}${m[3] ? `/${asciiSuffix(m[3])}` : ''}`,
  };
}

/** Pitch classes of a parsed chord, transposed by `shift` semitones. */
export function chordPitchClasses(chord, shift = 0) {
  return new Set(chord.intervals.map((i) => mod12(chord.root + i + shift)));
}

/** Same harmony (root, intervals, bass), whatever the spelling. */
export function sameChord(a, b) {
  if (!a || !b) return false;
  if (a.nc || b.nc) return Boolean(a.nc && b.nc);
  return a.root === b.root && a.bass === b.bass && a.intervals.join(',') === b.intervals.join(',');
}

/**
 * Text of a chord transposed by `shift`, spelled for `key` (the key of the pitch frame the name is in).
 *
 * @param {{ root: number, bass: number, suffix: string, nc?: boolean }} chord
 * @param {number} shift
 * @param {{ tonic: number, minor: boolean }|null} key
 */
export function chordText(chord, shift, key) {
  if (chord.nc) return 'N.C.';
  const root = spellPitchClass(chord.root + shift, key);
  const bass = chord.bass !== chord.root ? `/${spellPitchClass(chord.bass + shift, key)}` : '';
  return `${root}${chord.suffix}${bass}`;
}

/** Open strings of the standard tunings, high to low (alphaTab and Songsterr order). */
const STANDARD_GUITAR = [64, 59, 55, 50, 45, 40, 35, 30];
const STANDARD_BASS = [43, 38, 33, 28, 23];
const STANDARD_BASS_6 = [48, 43, 38, 33, 28, 23];

/**
 * How far a tuning sits from the standard one, in semitones (D standard -2, Eb standard -1, drop D 0,
 * B standard baritone -5). The most common string offset wins, the higher strings break a tie, octave
 * slips are ignored; result in -6..5. A six-string bass is also held against the guitar's standard and
 * the one more strings agree with wins: a Bass VI or a baritone named "Bass" is tuned like a guitar an
 * octave down (Mr. Brightside's "Bass Distortion", Eb standard), and against B-E-A-D-G-C its shapes came
 * out a major third off.
 *
 * @param {number[]} tuning - MIDI, high to low
 * @param {{ bass?: boolean }} [options]
 */
export function tuningShift(tuning, { bass = false } = {}) {
  const strings = Array.isArray(tuning) ? tuning.map(Number).filter(Number.isFinite) : [];
  if (!strings.length) return 0;
  const standards = !bass ? [STANDARD_GUITAR] : strings.length >= 6 ? [STANDARD_BASS_6, STANDARD_GUITAR] : [STANDARD_BASS];
  let result = { shift: 0, count: -1 };
  for (const standard of standards) {
    const fit = shiftAgainst(strings, standard);
    if (fit.count > result.count) result = fit;
  }
  return result.shift;
}

/** Most common string offset of a tuning against one standard, and how many strings share it. */
function shiftAgainst(strings, standard) {
  const counts = new Map();
  const firstSeen = new Map();
  strings.slice(0, standard.length).forEach((pitch, i) => {
    const d = ((((pitch - standard[i]) % 12) + 18) % 12) - 6;
    counts.set(d, (counts.get(d) || 0) + 1);
    if (!firstSeen.has(d)) firstSeen.set(d, i);
  });
  let shift = 0;
  let count = -1;
  for (const [d, n] of counts) {
    if (n > count || (n === count && firstSeen.get(d) < firstSeen.get(shift))) {
      shift = d;
      count = n;
    }
  }
  return { shift, count };
}

/**
 * Key of a pitch-class histogram (Krumhansl-Kessler profiles).
 * @param {number[]} histogram - 12 weights
 * @returns {{ tonic: number, minor: boolean }|null}
 */
export function estimateKey(histogram) {
  const total = histogram.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;
  const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const corr = (profile, tonic) => {
    const xs = histogram.map((_, i) => histogram[(i + tonic) % 12]);
    const mx = xs.reduce((a, b) => a + b, 0) / 12;
    const my = profile.reduce((a, b) => a + b, 0) / 12;
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < 12; i++) {
      num += (xs[i] - mx) * (profile[i] - my);
      dx += (xs[i] - mx) ** 2;
      dy += (profile[i] - my) ** 2;
    }
    return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : -1;
  };
  let best = { tonic: 0, minor: false, r: -Infinity };
  for (let tonic = 0; tonic < 12; tonic++) {
    const rMajor = corr(MAJOR, tonic);
    if (rMajor > best.r) best = { tonic, minor: false, r: rMajor };
    const rMinor = corr(MINOR, tonic);
    if (rMinor > best.r) best = { tonic, minor: true, r: rMinor };
  }
  return { tonic: best.tonic, minor: best.minor };
}

/** The key as seen from a pitch frame `shift` semitones above concert (a capo / tuning frame). */
export function keyInFrame(key, shift) {
  return key ? { tonic: mod12(key.tonic - shift), minor: key.minor } : null;
}
