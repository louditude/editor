/**
 * A plucked guitar or bass string for the part's preview: a string model (delay line with a decay filter), rendered to
 * samples. One render holds every note played without a new pick, so a slide, a bend, a hammer-on or a vibrato moves
 * the pitch of a string that rings on, as on the instrument.
 *
 * Plain numbers in, samples out: no Web Audio here (tests/string-voice.js measures the pitch in Node).
 *
 * @typedef {object} StringPhrase - times in seconds from the start of the phrase
 * @property {boolean} [bass]
 * @property {number} [hz] - A4
 * @property {number} length - when the string is stopped
 * @property {{ t: number, midi: number }[]} pitch - straight lines between the points, ascending `t`
 * @property {{ from: number, to: number, rate: number, depth: number }[]} [vibrato] - depth in semitones, upwards
 * @property {{ t: number, kind: 'pick'|'hammer'|'pull', strength: number }[]} plucks
 * @property {''|'palm'|'dead'|'harmonic'|'pinch'} [mode]
 * @property {{ from: number, to: number }} [fade] - the sound goes away while it slides off
 */

/** The stopped string dies away in this time instead of being cut. */
export const STRING_RELEASE_SECONDS = 0.05;
/** The pitch is computed once per this many samples and runs straight in between. */
const CONTROL_SAMPLES = 16;
/** Longest delay: 23 Hz at 48 kHz, below a bass tuned down to F#0. */
const LINE_SIZE = 4096;
/** A vibrato starts after the attack and grows. */
const VIBRATO_DELAY_SECONDS = 0.1;
const VIBRATO_GROW_SECONDS = 0.15;

/**
 * pluck, pickup: places on the string (parts of its length from the bridge). hardness: Hz, how bright the pick is.
 * sustain: s until -60 dB of the lowest note (long, as with some drive: a bend at the end of a note is heard), bright: the same at `brightHz`. low, high: Hz, what the pickup and the
 * speaker let through; presence: Hz and gain of the bump that carries the pitch on small speakers.
 */
const GUITAR = {
  lowMidi: 40, sustain: 14, minSustain: 5, brightHz: 4000, bright: 1.4, pluck: 0.17, pickup: 0.24, hardness: 5200,
  low: 75, high: 5200, presence: [2200, 1.5], pick: 0.05,
};
const BASS = {
  lowMidi: 28, sustain: 14, minSustain: 5, brightHz: 2000, bright: 1.2, pluck: 0.2, pickup: 0.2, hardness: 2800,
  low: 30, high: 3200, presence: [900, 1.8], pick: 0.035,
};

/** What a playing technique changes in the string. */
const MODES = {
  '': {},
  palm: { sustain: 0.45, minSustain: 0.25, bright: 0.07, hardness: 1800, level: 0.95 },
  dead: { sustain: 0.09, minSustain: 0.06, bright: 0.03, hardness: 2200, level: 0.6, pick: 0.2 },
  harmonic: { bright: 2, pluck: 0.3, hardness: 2400, level: 0.9 },
  pinch: { bright: 2.5, pluck: 0.08, hardness: 7000, low: 500, level: 0.9 },
};

const TARGET_RMS = 0.2;

/** The same noise at every render: a repeated note sounds the same. */
function noiseSource(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2147483648 - 1;
  };
}

/** Second-order filter over the samples, in place (Audio EQ Cookbook). */
function biquad(samples, type, frequency, sampleRate, { q = Math.SQRT1_2, gain = 1 } = {}) {
  const w = (2 * Math.PI * Math.min(frequency, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  let b0, b1, b2, a0, a2;
  const a1 = -2 * cos;
  if (type === 'peak') {
    const a = Math.sqrt(gain);
    [b0, b1, b2, a0, a2] = [1 + alpha * a, a1, 1 - alpha * a, 1 + alpha / a, 1 - alpha / a];
  } else {
    const side = type === 'low' ? (1 - cos) / 2 : (1 + cos) / 2;
    [b0, b1, b2, a0, a2] = [side, type === 'low' ? 2 * side : -2 * side, side, 1 + alpha, 1 - alpha];
  }
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    samples[i] = y;
  }
}

/** Pole of the loop's lowpass so that at `w` the loop loses `ratio` more than at the bottom. */
function dampingPole(ratio, w) {
  let lo = 0;
  let hi = 0.97;
  for (let i = 0; i < 24; i++) {
    const a = (lo + hi) / 2;
    const magnitude = (1 - a) / Math.sqrt(1 - 2 * a * Math.cos(w) + a * a);
    if (magnitude > ratio) lo = a;
    else hi = a;
  }
  return (lo + hi) / 2;
}

/** Pitch of the phrase at `t` (rising): midi, with the vibrato. */
function pitchReader({ pitch, vibrato = [] }) {
  let index = 0;
  return (t) => {
    while (index + 1 < pitch.length && pitch[index + 1].t <= t) index++;
    const from = pitch[index];
    const to = pitch[index + 1];
    let midi = from.midi;
    if (to && t > from.t) midi += ((to.midi - from.midi) * (t - from.t)) / (to.t - from.t);
    for (const shake of vibrato) {
      const since = t - shake.from - VIBRATO_DELAY_SECONDS;
      if (since <= 0 || t >= shake.to) continue;
      const grown = Math.min(1, since / VIBRATO_GROW_SECONDS);
      midi += (grown * shake.depth * (1 - Math.cos(2 * Math.PI * shake.rate * since))) / 2;
    }
    return midi;
  };
}

/**
 * @param {StringPhrase} phrase
 * @param {number} sampleRate
 * @returns {Float32Array} mono, `length` + STRING_RELEASE_SECONDS long; shorter when a muted string is silent before
 */
export function renderString(phrase, sampleRate) {
  const string = { level: 1, ...(phrase.bass ? BASS : GUITAR), ...MODES[phrase.mode || ''] };
  const a4 = phrase.hz || 440;
  const hzOf = (midi) => a4 * Math.pow(2, (midi - 69) / 12);
  const firstMidi = phrase.pitch[0].midi;
  const firstHz = hzOf(firstMidi);
  const sustain = Math.max(string.minSustain, string.sustain * Math.pow(2, (string.lowMidi - firstMidi) / 28));
  // A muted string is silent long before its note ends
  const silentAt = phrase.plucks[phrase.plucks.length - 1].t + sustain * 1.6;
  const total = Math.max(1, Math.ceil(Math.min(silentAt, phrase.length + STRING_RELEASE_SECONDS) * sampleRate));
  const stopAt = Math.round(phrase.length * sampleRate);
  const out = new Float32Array(total);
  const pitchAt = pitchReader(phrase);

  // The picks: a bright pulse with the place of the pick in it, softer upwards like a real string's movement
  const startHz = pitchReader({ pitch: phrase.pitch });
  const force = new Float32Array(total);
  const plucks = phrase.plucks.map(({ t, kind, strength }) => {
    const at = Math.round(t * sampleRate);
    const hz = hzOf(startHz(t));
    const period = sampleRate / hz;
    const hardness = kind === 'pick' ? string.hardness : string.hardness * 0.35;
    const tilt = Math.exp((-2 * Math.PI * hz) / sampleRate);
    const soft = Math.exp((-2 * Math.PI * hardness) / sampleRate);
    const back = Math.max(1, Math.round(string.pluck * period));
    const end = Math.min(total - at, back + Math.ceil(period * 3) + 200);
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < end; i++) {
      const hit = i === 0 ? 1 : i === back ? -1 : 0;
      x = (1 - tilt) * hit + tilt * x;
      y = (1 - soft) * x + soft * y;
      z = (1 - soft) * y + soft * z;
      // The same loudness at every pitch: a short string gets a pulse as strong as a long one
      force[at + i] += strength * period * z;
    }
    return { at, until: at + Math.ceil(period), left: kind === 'pick' ? 0.2 : 0.75 };
  });

  const line = new Float32Array(LINE_SIZE);
  const mask = LINE_SIZE - 1;
  const bright = Math.min(string.bright, sustain);
  const pole = dampingPole(
    Math.pow(10, (-3 / firstHz) * (1 / bright - 1 / sustain)),
    (2 * Math.PI * Math.max(string.brightHz, firstHz * 2)) / sampleRate,
  );
  let delay = 0;
  let step = 0;
  let gain = 0;
  let low = 0;
  let pluck = 0;
  for (let n = 0; n < total; n++) {
    if (n % CONTROL_SAMPLES === 0) {
      const hz = hzOf(pitchAt((n + CONTROL_SAMPLES) / sampleRate));
      const w = (2 * Math.PI * hz) / sampleRate;
      const re = 1 - pole * Math.cos(w);
      const im = pole * Math.sin(w);
      // One round trip is one period: the filter's own delay is part of it
      const wanted = Math.max(3, sampleRate / hz - Math.atan2(im, re) / w);
      if (n === 0) {
        const startW = (2 * Math.PI * hzOf(pitchAt(0))) / sampleRate;
        delay = Math.max(3, (2 * Math.PI) / startW - Math.atan2(pole * Math.sin(startW), 1 - pole * Math.cos(startW)) / startW);
      }
      step = (wanted - delay) / CONTROL_SAMPLES;
      const lasts = n >= stopAt ? 0.06 : sustain;
      gain = Math.min(0.9999, (Math.pow(10, -3 / (hz * lasts)) * Math.hypot(re, im)) / (1 - pole));
    }
    delay += step;

    // Between the samples: a cubic through the four around the place
    const place = n - delay;
    const base = Math.floor(place);
    const f = place - base;
    const s0 = line[(base - 1) & mask];
    const s1 = line[base & mask];
    const s2 = line[(base + 1) & mask];
    const s3 = line[(base + 2) & mask];
    const c1 = s2 - s0 / 3 - s1 / 2 - s3 / 6;
    const c2 = (s0 + s2) / 2 - s1;
    const c3 = (s3 - s0) / 6 + (s1 - s2) / 2;
    const read = ((c3 * f + c2) * f + c1) * f + s1;

    low = (1 - pole) * read + pole * low;
    let kept = gain;
    if (pluck < plucks.length && n >= plucks[pluck].at) {
      // The pick or the finger stops most of what still rang
      if (n >= plucks[pluck].until) pluck++;
      else if (pluck > 0) kept *= plucks[pluck].left;
    }
    const value = kept * low + force[n];
    line[n & mask] = value;

    const tap = n - string.pickup * delay;
    const tapBase = Math.floor(tap);
    const tapPart = tap - tapBase;
    out[n] = value - (line[tapBase & mask] * (1 - tapPart) + line[(tapBase + 1) & mask] * tapPart);
  }

  biquad(out, 'high', string.low, sampleRate);
  biquad(out, 'peak', string.presence[0], sampleRate, { q: 0.8, gain: string.presence[1] });
  biquad(out, 'low', string.high, sampleRate);

  // Even loudness: by the first moments of the phrase
  const heard = Math.min(total, Math.round(0.12 * sampleRate));
  let energy = 0;
  for (let n = 0; n < heard; n++) energy += out[n] * out[n];
  const rms = Math.sqrt(energy / heard) || 1;
  const first = phrase.plucks[0].strength || 1;
  const level = (TARGET_RMS * first) / rms;

  const noise = noiseSource(1 + Math.round(firstMidi * 100));
  const fadeFrom = phrase.fade ? phrase.fade.from * sampleRate : Infinity;
  const fadeLength = phrase.fade ? Math.max(1, (phrase.fade.to - phrase.fade.from) * sampleRate) : 1;
  const lastFade = Math.round(0.01 * sampleRate);
  let rasp = 0;
  let sound = 0;
  let next = 0;
  for (let n = 0; n < total; n++) {
    // The pick on the string: a few milliseconds of noise that mark the start
    if (next < plucks.length && n >= plucks[next].at) {
      if (phrase.plucks[next].kind === 'pick') sound = string.pick * phrase.plucks[next].strength;
      next++;
    }
    let pick = 0;
    if (sound > 1e-5) {
      const white = noise();
      rasp += 0.35 * (white - rasp);
      pick = (white - rasp) * sound;
      sound *= 0.992;
    }
    let value = (Math.tanh(out[n] * level * 1.2) / 1.2 + pick) * string.level;
    if (n > fadeFrom) value *= Math.max(0, 1 - (n - fadeFrom) / fadeLength);
    if (total - n < lastFade) value *= (total - n) / lastFade;
    out[n] = value;
  }
  return out;
}
