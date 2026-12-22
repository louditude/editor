/**
 * The preview's strings and piano (src/playback/stringVoice.js, pianoVoice.js), measured on their samples: in tune over
 * the whole range, a slide and a bend where the notes say, still heard at the end of a long note, no clipping.
 *
 *   node tests/string-voice.js
 */
import assert from 'node:assert/strict';
import { buildPreviewSounds } from '../src/playback/notePhrases.js';
import { renderPiano } from '../src/playback/pianoVoice.js';
import { renderString } from '../src/playback/stringVoice.js';

const RATE = 48000;

/** Pitch (midi) around `time`: the shift that matches the sound with itself best, near the expected one. */
function pitchAt(samples, time, expected) {
  const period = RATE / (440 * Math.pow(2, (expected - 69) / 12));
  const size = Math.round(Math.max(period * 4, 0.02 * RATE));
  const from = Math.round(time * RATE - size / 2 - period / 2);
  const match = (shift) => {
    let sum = 0, a = 0, b = 0;
    for (let i = 0; i < size; i++) {
      const x = samples[from + i], y = samples[from + i + shift];
      sum += x * y; a += x * x; b += y * y;
    }
    return sum / Math.sqrt(a * b);
  };
  let best = 0, bestMatch = -1;
  for (let shift = Math.floor(period / 1.15); shift <= Math.ceil(period * 1.15); shift++) {
    const value = match(shift);
    if (value > bestMatch) [best, bestMatch] = [shift, value];
  }
  const [l, c, r] = [match(best - 1), bestMatch, match(best + 1)];
  return 69 + 12 * Math.log2(RATE / (best + (l - r) / (2 * (l - 2 * c + r))) / 440);
}
const level = (samples, from, to) => {
  let sum = 0;
  for (let i = Math.round(from * RATE); i < to * RATE; i++) sum += samples[i] * samples[i];
  return 10 * Math.log10(sum / ((to - from) * RATE));
};
const inTune = (samples, time, midi, cents, label) => {
  const heard = pitchAt(samples, time, midi);
  assert.ok(Math.abs(heard - midi) * 100 <= cents, `${label} at ${time} s: ${heard.toFixed(3)} for ${midi}`);
};
const fine = (samples, label) => {
  let peak = 0;
  for (const value of samples) {
    assert.ok(Number.isFinite(value), `${label}: not a number`);
    peak = Math.max(peak, Math.abs(value));
  }
  assert.ok(peak > 0.1 && peak < 0.95, `${label}: peak ${peak}`);
};
const note = (time, fret, duration, extra = {}) => ({ time, fret, duration, string: 3, midi: 55 + fret, muted: false, ...extra });
const play = (notes, options) => renderString(buildPreviewSounds(notes, options)[0].phrase, RATE);

// Every string, from a bass tuned down to the last fret of a guitar: in tune, equally loud, ringing on.
for (const [bass, midis] of [[true, [23, 28, 35, 43, 55, 67]], [false, [35, 40, 47, 55, 64, 76, 88]]]) {
  for (const midi of midis) {
    const samples = play([note(0, midi - 55, 2, { fret: 5, midi })], { bass });
    fine(samples, `${midi}`);
    for (const time of [0.3, 1, 1.8]) inTune(samples, time, midi, 3, bass ? 'bass' : 'guitar');
    assert.ok(Math.abs(level(samples, 0, 0.12) + 15) < 2, `${midi} is ${level(samples, 0, 0.12).toFixed(1)} dB`);
    assert.ok(level(samples, 1.7, 1.9) > -43, `${midi} rings: ${level(samples, 1.7, 1.9).toFixed(1)} dB`);
  }
}
// Another tuning of the song.
inTune(play([note(0, 14, 1)], { hz: 432 }), 0.5, 69 + 12 * Math.log2(432 / 440), 3, 'A4 = 432');

// A slide: on its own fret first, on the next note's fret from the moment that note starts.
{
  const samples = play([note(0, 5, 0.5, { slide: true, slideType: 'toNext', slideTarget: 9, slidePosition: 0 }), note(0.5, 9, 1)]);
  fine(samples, 'slide');
  inTune(samples, 0.12, 60, 5, 'slide');
  inTune(samples, 0.2, 60, 5, 'slide');
  inTune(samples, 0.375, 62, 30, 'slide, half way');
  for (const time of [0.53, 0.8, 1.4]) inTune(samples, time, 64, 5, 'slide, landed');
}

// A bend up, held, and released: at the end of a long note it is still heard.
{
  const samples = play([note(0, 7, 3, { bendValues: [{ position: 0, step: 0 }, { position: 0.2, step: 2 }, { position: 0.7, step: 2 }, { position: 0.9, step: 0 }] })]);
  inTune(samples, 0.3, 63, 20, 'bend, half way');
  for (const time of [0.8, 1.5, 2]) inTune(samples, time, 64, 5, 'bend, up');
  inTune(samples, 2.85, 62, 5, 'bend, released');
  assert.ok(level(samples, 2.6, 2.9) > -45, 'the release is heard');
}

// Hammer-on, pull-off: the string goes on in the new pitch without a gap.
{
  const samples = play([note(0, 5, 0.3, { hopo: true }), note(0.3, 7, 0.3, { hopo: true }), note(0.6, 5, 0.4, { hopo: true })]);
  inTune(samples, 0.2, 60, 5, 'before');
  inTune(samples, 0.4, 62, 5, 'hammer-on');
  inTune(samples, 0.8, 60, 5, 'pull-off');
  assert.ok(level(samples, 0.32, 0.4) > level(samples, 0.2, 0.28) - 6, 'no hole at the hammer-on');
}

// Vibrato moves the pitch up and back.
{
  const samples = play([note(0, 9, 1.5, { vibrato: 2 })]);
  const heard = [];
  for (let time = 0.5; time < 1.3; time += 0.02) heard.push(pitchAt(samples, time, 64.4));
  assert.ok(Math.max(...heard) > 64.6 && Math.min(...heard) < 64.2, `${Math.min(...heard)}..${Math.max(...heard)}`);
}

// Muted strings are short; the same note renders the same; a slide off the string ends in silence.
{
  const loud = (extra) => { const samples = new Float32Array(RATE * 2); samples.set(play([note(0, 3, 1, extra)])); return level(samples, 0.5, 0.7); };
  assert.ok(loud({ palmMuted: true }) < loud({}) - 25);
  assert.ok(loud({ muted: true }) < -80);
  assert.deepEqual(play([note(0, 3, 0.3)]), play([note(0, 3, 0.3)]));
  const off = play([note(0, 12, 0.6, { slide: true, slideType: 'unpitchDown' })]);
  assert.ok(level(off, 0.6, 0.64) < -60);
}

// The piano.
for (const midi of [28, 45, 60, 76, 96]) {
  const samples = renderPiano(midi, 1, RATE);
  assert.equal(samples.length, RATE);
  fine(samples, `piano ${midi}`);
  inTune(samples, 0.3, midi, 8, 'piano');
}

console.log('string-voice: all checks passed');
