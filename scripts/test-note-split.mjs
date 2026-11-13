/**
 * Split by notes end to end on a track that is not a guitar (stems:split-parts runs guitar_parts.py on any track):
 * a synthesized "Bass + Keys" track, both instruments in the centre so only their notes tell them apart. 0-10 s the
 * bass plays alone, 10-20 s the keys alone (sustained chords, as a keys part sends: time, duration, midi only),
 * 20-30 s both. Measured on the decoded MP3s: where one instrument plays alone, its track holds the sound; where both
 * play, the bass track holds the lows only the bass has and the keys track the highs only the keys have.
 *
 *   npm run test:note-split
 *
 * Needs the stem engine installed (npm run test:stems). Docs: docs/architecture/stem-engine.md § Split by notes.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { engineFfmpeg, engineStatus, splitGuitars } from '../src/stemEngine/engine.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sidecarDir = path.join(repo, 'demucs-sidecar');
const SR = 44100;
const SECONDS = 30;

function fail(message) {
  console.error(`test:note-split FAILED: ${message}`);
  process.exit(1);
}

const status = await engineStatus(sidecarDir);
if (!status.ready) fail('the stem engine is not installed: run npm run test:stems first');

const buffer = new Float32Array(SR * SECONDS);
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/** Plucked bass: harmonics 1..8 at 1/k, fast decay. */
function bassNote(start, duration, midi) {
  const f0 = hz(midi);
  const i0 = Math.floor(start * SR);
  const n = Math.floor(duration * SR);
  for (let i = 0; i < n && i0 + i < buffer.length; i++) {
    const t = i / SR;
    let v = 0;
    for (let k = 1; k <= 8; k++) v += Math.sin(2 * Math.PI * f0 * k * t) / k;
    buffer[i0 + i] += 0.22 * v * Math.exp(-t / 0.4);
  }
}

/** Organ-like keys: harmonics 1, 2, 4 held for the note, short attack and release. */
function keysNote(start, duration, midi) {
  const f0 = hz(midi);
  const i0 = Math.floor(start * SR);
  const n = Math.floor(duration * SR);
  for (let i = 0; i < n && i0 + i < buffer.length; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.01, (duration - t) / 0.03);
    const v = Math.sin(2 * Math.PI * f0 * t) + 0.5 * Math.sin(4 * Math.PI * f0 * t) + 0.25 * Math.sin(8 * Math.PI * f0 * t);
    buffer[i0 + i] += 0.07 * v * Math.max(0, env);
  }
}

const bass = [];
const keys = [];
const bassLine = [28, 31, 33, 35, 36, 33];
const chords = [[60, 64, 67], [62, 65, 69], [64, 67, 71], [65, 69, 72]];
const playBass = (from, to) => {
  for (let t = from + 0.25, k = 0; t < to - 0.4; t += 0.5, k++) {
    const midi = bassLine[k % bassLine.length];
    bass.push({ time: t, duration: 0.45, midi, fret: 3, string: 4 });
    bassNote(t, 0.45, midi);
  }
};
const playKeys = (from, to) => {
  for (let t = from + 0.25, k = 0; t < to - 1; t += 2, k++) {
    for (const midi of chords[k % chords.length]) {
      keys.push({ time: t, duration: 1.9, midi });
      keysNote(t, 1.9, midi);
    }
  }
};
playBass(0, 10);
playKeys(10, 20);
playBass(20, 30);
playKeys(20, 30);

function writeWav(file, mono) {
  const data = Buffer.alloc(mono.length * 4);
  for (let i = 0; i < mono.length; i++) {
    const s = Math.max(-1, Math.min(1, mono[i])) * 32767;
    data.writeInt16LE(s, i * 4);
    data.writeInt16LE(s, i * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22);
  header.writeUInt32LE(SR, 24); header.writeUInt32LE(SR * 4, 28); header.writeUInt16LE(4, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
}

/** An MP3 decoded to mono samples at SR. */
function decode(file) {
  const raw = execFileSync(engineFfmpeg(), ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  return new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
}

/**
 * Energy between two times: all of it, the lows only the bass has (4 one-pole low-passes at 150 Hz: the keys' lowest
 * note is 262 Hz) or the highs only the keys have (4 one-pole high-passes at 1 kHz: the bass's top harmonic is 523 Hz).
 */
function energy(samples, from, to, band = 'all') {
  const lowA = Math.exp((-2 * Math.PI * 150) / SR);
  const highA = 1 / (1 + (2 * Math.PI * 1000) / SR);
  const lp = [0, 0, 0, 0];
  const hp = [0, 0, 0, 0];
  const hpIn = [0, 0, 0, 0];
  let sum = 0;
  const i0 = Math.floor(from * SR);
  const i1 = Math.min(samples.length, Math.floor(to * SR));
  for (let i = 0; i < i1; i++) {
    let low = samples[i];
    let high = samples[i];
    for (let k = 0; k < 4; k++) {
      lp[k] = (1 - lowA) * low + lowA * lp[k];
      low = lp[k];
      hp[k] = highA * (hp[k] + high - hpIn[k]);
      hpIn[k] = high;
      high = hp[k];
    }
    if (i < i0) continue;
    const v = band === 'low' ? low : band === 'high' ? high : samples[i];
    sum += v * v;
  }
  return sum;
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'note-split-test-'));
const input = path.join(work, 'bass-keys.wav');
writeWav(input, buffer);
const started = Date.now();
const manifest = await splitGuitars(sidecarDir, {
  input,
  outDir: path.join(work, 'out'),
  parts: [{ name: 'Bass', notes: bass }, { name: 'Keys', notes: keys }],
  maxTracks: 3,
  ffmpeg: engineFfmpeg(),
});
const names = manifest.tracks.map((t) => t.name);
console.log(`split on ${manifest.device} in ${((Date.now() - started) / 1000).toFixed(1)} s: ${names.join(', ')}; remainder ${manifest.remainder.mode} (${manifest.remainder.share}); fit ${manifest.modelFit}`);
const iBass = names.indexOf('Bass');
const iKeys = names.indexOf('Keys');
if (iBass < 0 || iKeys < 0) fail(`expected a Bass and a Keys track, got ${names.join(', ')}`);
if (JSON.stringify(manifest.partTracks[0]) !== JSON.stringify([iBass])) fail(`Bass must mute only its track: ${JSON.stringify(manifest.partTracks)}`);
if (JSON.stringify(manifest.partTracks[1]) !== JSON.stringify([iKeys])) fail(`Keys must mute only its track: ${JSON.stringify(manifest.partTracks)}`);

const tracks = manifest.tracks.map((t) => decode(t.file));
const rest = manifest.remainder.mode === 'track' ? decode(manifest.remainder.file) : null;
const all = rest ? [...tracks, rest] : tracks;
const share = (k, from, to, band) => {
  const total = all.reduce((sum, s) => sum + energy(s, from, to, band), 0) || 1e-12;
  return energy(tracks[k], from, to, band) / total;
};
const results = {
  bassAlone: share(iBass, 1, 9),
  keysAlone: share(iKeys, 11, 19),
  bothLows: share(iBass, 21, 29, 'low'),
  bothHighs: share(iKeys, 21, 29, 'high'),
};
console.log(Object.entries(results).map(([k, v]) => `${k} ${(v * 100).toFixed(1)} %`).join(' · '));
if (results.bassAlone < 0.85) fail(`0-10 s (bass alone): the Bass track must hold the sound, holds ${results.bassAlone.toFixed(2)}`);
if (results.keysAlone < 0.85) fail(`10-20 s (keys alone): the Keys track must hold the sound, holds ${results.keysAlone.toFixed(2)}`);
if (results.bothLows < 0.8) fail(`20-30 s: the Bass track must hold the lows, holds ${results.bothLows.toFixed(2)}`);
if (results.bothHighs < 0.8) fail(`20-30 s: the Keys track must hold the highs, holds ${results.bothHighs.toFixed(2)}`);
fs.rmSync(work, { recursive: true, force: true });
console.log('test:note-split OK');
