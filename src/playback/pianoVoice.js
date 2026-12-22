/**
 * A struck piano string for the preview of keys parts: a sum of partials, each with its own decay, and the hammer's
 * knock. Rendered to samples once per key and length; the player lets it go with the key (noteVoices.js).
 * No Web Audio here (tests/string-voice.js measures it in Node).
 */

const TARGET_RMS = 0.16;

/**
 * @param {number} midi
 * @param {number} seconds - how much of the sound is needed
 * @param {number} sampleRate
 * @param {number} [hz] - A4
 * @returns {Float32Array} mono
 */
export function renderPiano(midi, seconds, sampleRate, hz = 440) {
  const total = Math.max(1, Math.ceil(seconds * sampleRate));
  const out = new Float32Array(total);
  const base = hz * Math.pow(2, (midi - 69) / 12);
  // A stiff string: its partials lie a little higher than the harmonics
  const stiffness = 0.00012 * Math.pow(2, (midi - 48) / 12);
  const sustain = Math.min(14, Math.max(0.5, 11 * Math.pow(2, (45 - midi) / 16)));
  const count = Math.min(36, Math.floor(9000 / base));
  const top = Math.min(7000, base * 12);
  for (let k = 1; k <= Math.max(1, count); k++) {
    const partial = base * k * Math.sqrt((1 + stiffness * k * k) / (1 + stiffness));
    if (partial > sampleRate * 0.45) break;
    // The hammer meets the string at an eighth of its length and is softer than a pick
    const strike = Math.abs(Math.sin((Math.PI * k) / 8.2)) + 0.08;
    const amplitude = (strike / Math.pow(k, 0.85)) * Math.exp((-3 * partial) / top / 1.6);
    const lasts = sustain / (1 + 0.32 * (k - 1));
    // Two strings a hair apart: the sound falls fast at first, then rings
    for (const [share, cents, slower] of [[0.7, 0, 0.45], [0.3, 0.6, 1.5]]) {
      const w = (2 * Math.PI * partial * Math.pow(2, cents / 1200)) / sampleRate;
      const decay = Math.pow(10, -3 / (lasts * slower * sampleRate));
      const turn = 2 * Math.cos(w) * decay;
      const square = decay * decay;
      const length = Math.min(total, Math.ceil(lasts * slower * 1.2 * sampleRate));
      // A decaying sine from its two samples before
      let y1 = -Math.sin(w) / decay;
      let y2 = -Math.sin(2 * w) / square;
      const size = amplitude * share;
      for (let n = 0; n < length; n++) {
        const y = turn * y1 - square * y2;
        out[n] += size * y;
        y2 = y1;
        y1 = y;
      }
    }
  }

  const heard = Math.min(total, Math.round(0.12 * sampleRate));
  let energy = 0;
  for (let n = 0; n < heard; n++) energy += out[n] * out[n];
  const level = TARGET_RMS / (Math.sqrt(energy / heard) || 1);
  const attack = Math.max(1, Math.round(0.0015 * sampleRate));
  let state = 1 + Math.round(midi * 7919);
  let knock = 0;
  for (let n = 0; n < total; n++) {
    let value = out[n] * level;
    if (n < sampleRate * 0.04) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      knock += 0.06 * (state / 2147483648 - 1 - knock);
      value += knock * 0.35 * Math.exp((-n * 140) / sampleRate);
    }
    out[n] = n < attack ? (value * n) / attack : value;
  }
  return out;
}
