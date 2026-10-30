/**
 * Guitar split end to end (demucs_sidecar/guitar_parts.py through src/stemEngine/engine.js):
 * a synthesized guitar stem where "Lead" plays on the left and "Rhythm" on the right, and both
 * play the same notes for 10 s. Expects three tracks (Lead, Rhythm, Lead & Rhythm), each part
 * pointed at its own and the shared one, and each part's track on its side.
 *
 *   npm run test:guitar-split
 *
 * Needs the stem engine installed (npm run test:stems installs it; MUSIC_EDITOR_STEM_ENGINE_DIR
 * picks the folder). Docs: docs/architecture/stem-engine.md, docs/testing/test-scripts.md.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { engineFfmpeg, engineStatus, splitGuitars } from '../src/stemEngine/engine.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sidecarDir = path.join(repo, 'demucs-sidecar');
const SR = 44100;
const SECONDS = 30;

function fail(message) {
  console.error(`test:guitar-split FAILED: ${message}`);
  process.exit(1);
}

const status = await engineStatus(sidecarDir);
if (!status.ready) fail('the stem engine is not installed: run npm run test:stems first');

// Plucked tone: harmonics 1..12 at 1/k, exponential decay.
function pluck(buffer, start, midi, gainL, gainR) {
  const f0 = 440 * 2 ** ((midi - 69) / 12);
  const n = Math.floor(0.45 * SR);
  const i0 = Math.floor(start * SR);
  for (let i = 0; i < n && i0 + i < buffer.left.length; i++) {
    const t = i / SR;
    let v = 0;
    for (let k = 1; k <= 12; k++) v += Math.sin(2 * Math.PI * f0 * k * t) / k;
    v *= 0.15 * Math.exp(-t / 0.35);
    buffer.left[i0 + i] += v * gainL;
    buffer.right[i0 + i] += v * gainR;
  }
}

const buffer = { left: new Float32Array(SR * SECONDS), right: new Float32Array(SR * SECONDS) };
const lead = [];
const rhythm = [];
const LEFT = [1, 0.15];
const RIGHT = [0.15, 1];
const leadPitches = [64, 67, 71, 72, 76];
const rhythmPitches = [48, 52, 55, 59];
for (let t = 0.5, k = 0; t < 10; t += 0.5, k++) {
  lead.push({ time: t, duration: 0.4, midi: leadPitches[k % leadPitches.length] });
  pluck(buffer, t, leadPitches[k % leadPitches.length], ...LEFT);
}
for (let t = 0.5, k = 0; t < 10; t += 1, k++) {
  rhythm.push({ time: t, duration: 0.9, midi: rhythmPitches[k % rhythmPitches.length] });
  pluck(buffer, t, rhythmPitches[k % rhythmPitches.length], ...RIGHT);
}
// 10-20 s: both guitars play the same line (the shared track).
const unison = [60, 64, 67, 72];
for (let t = 10.5, k = 0; t < 20; t += 0.5, k++) {
  const midi = unison[k % unison.length];
  lead.push({ time: t, duration: 0.4, midi });
  rhythm.push({ time: t, duration: 0.4, midi });
  pluck(buffer, t, midi, ...LEFT);
  pluck(buffer, t, midi, ...RIGHT);
}
// 20-30 s: each its own again.
for (let t = 20.5, k = 0; t < 29.5; t += 0.5, k++) {
  lead.push({ time: t, duration: 0.4, midi: leadPitches[(k + 2) % leadPitches.length] });
  pluck(buffer, t, leadPitches[(k + 2) % leadPitches.length], ...LEFT);
}
for (let t = 20.5, k = 0; t < 29.5; t += 1, k++) {
  rhythm.push({ time: t, duration: 0.9, midi: rhythmPitches[(k + 1) % rhythmPitches.length] });
  pluck(buffer, t, rhythmPitches[(k + 1) % rhythmPitches.length], ...RIGHT);
}

function writeWav(file, { left, right }) {
  const data = Buffer.alloc(left.length * 4);
  for (let i = 0; i < left.length; i++) {
    data.writeInt16LE(Math.max(-1, Math.min(1, left[i])) * 32767, i * 4);
    data.writeInt16LE(Math.max(-1, Math.min(1, right[i])) * 32767, i * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22);
  header.writeUInt32LE(SR, 24); header.writeUInt32LE(SR * 4, 28); header.writeUInt16LE(4, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'guitar-split-test-'));
const input = path.join(work, 'guitar.wav');
writeWav(input, buffer);
const started = Date.now();
const manifest = await splitGuitars(sidecarDir, {
  input,
  outDir: path.join(work, 'out'),
  parts: [{ name: 'Lead', notes: lead }, { name: 'Rhythm', notes: rhythm }],
  maxTracks: 3,
  ffmpeg: engineFfmpeg(),
});
const names = manifest.tracks.map((t) => t.name);
console.log(`split on ${manifest.device} in ${((Date.now() - started) / 1000).toFixed(1)} s: ${names.join(', ')}; remainder ${manifest.remainder.mode} (${manifest.remainder.share})`);
const index = (name) => names.indexOf(name);
for (const name of ['Lead', 'Rhythm', 'Lead & Rhythm']) {
  if (index(name) < 0) fail(`no "${name}" track (got ${names.join(', ')})`);
}
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
if (!same(manifest.partTracks[0], [index('Lead'), index('Lead & Rhythm')])) fail(`Lead must mute Lead + shared, got ${JSON.stringify(manifest.partTracks[0])}`);
if (!same(manifest.partTracks[1], [index('Rhythm'), index('Lead & Rhythm')])) fail(`Rhythm must mute Rhythm + shared, got ${JSON.stringify(manifest.partTracks[1])}`);
const side = (name) => manifest.tracks[index(name)].leftCenterRight;
if (side('Lead')[0] < 0.7) fail(`Lead must sit left: ${side('Lead')}`);
if (side('Rhythm')[2] < 0.7) fail(`Rhythm must sit right: ${side('Rhythm')}`);
if (!manifest.shared.some((s) => s.from < 12 && s.to > 18)) fail(`the shared stretch must be found at 10-20 s: ${JSON.stringify(manifest.shared)}`);
for (const track of manifest.tracks) {
  if (!fs.existsSync(track.file) || fs.statSync(track.file).size < 1000) fail(`${track.name}: no audio written`);
}
fs.rmSync(work, { recursive: true, force: true });
console.log('test:guitar-split OK');
