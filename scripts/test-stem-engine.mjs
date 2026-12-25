/**
 * Smoke test of the stem engine without the app: install on demand, probe, split with both models.
 *
 *   npm run test:stems                    a 40 s synthesized test signal
 *   npm run test:stems -- path/to/song.mp3
 *
 * Installs into ~/.cache/music-editor/stem-engine (MUSIC_EDITOR_STEM_ENGINE_DIR overrides;
 * MUSIC_EDITOR_STEM_ENGINE_VARIANT forces a package set, e.g. win-x64-cpu).
 * Docs: docs/architecture/stem-engine.md, docs/testing/test-scripts.md.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { encodeVorbis, engineFfmpeg, engineStatus, installEngine, probeSong, separateSong } from '../src/stemEngine/engine.js';
import { autoStemModel, formatBytes, formatDuration, STEM_MODEL_BEST, STEM_MODEL_FAST } from '../src/stemEngine/choice.js';
import { STEM_ENGINE_NAMES } from '../src/constants/stemAudio.js';
import { isOggVorbis } from '../src/utils/stemEncoding.js';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sidecarDir = path.join(repo, 'demucs-sidecar');

function fail(message) {
  console.error(`test:stems FAILED: ${message}`);
  process.exit(1);
}

const status = await engineStatus(sidecarDir);
if (!status.supported) fail(status.note);
console.log(`engine: ${status.variant} (${status.variantLabel}), ${status.ready ? 'installed' : `installing ${formatBytes(status.downloadBytes)}`}`);
if (!status.ready) {
  let shown = -20;
  await installEngine(sidecarDir, {
    onProgress: (p) => {
      const percent = Math.floor((p.done / Math.max(p.total, 1)) * 100);
      if (percent >= shown + 20) {
        shown = percent;
        console.log(`  ${p.label} ${percent} %`);
      }
    },
  });
}

// The engine brings its own ffmpeg; the whole test runs on it, so a machine without one passes too.
const ffmpeg = engineFfmpeg();
if (!ffmpeg) fail('the engine has no ffmpeg');
const encoders = spawnSync(ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8' });
if (encoders.status !== 0 || !/libmp3lame/.test(encoders.stdout)) fail(`engine ffmpeg cannot write MP3 (${ffmpeg})`);
console.log(`ffmpeg: ${ffmpeg}`);

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'stem-engine-test-'));
let input = process.argv[2];
if (!input) {
  // Chord-like tones over a click: enough for every stem to get some signal.
  input = path.join(work, 'test.wav');
  const synth = spawnSync(ffmpeg, [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=110:duration=40',
    '-f', 'lavfi', '-i', 'sine=frequency=330:duration=40',
    '-f', 'lavfi', '-i', 'anoisesrc=d=40:a=0.02:c=pink',
    '-filter_complex', 'amix=inputs=3:normalize=0,volume=0.4,aformat=channel_layouts=stereo',
    '-ar', '44100', input,
  ]);
  if (synth.status !== 0) fail(`could not synthesize the test signal: ${synth.stderr}`);
}

const probe = await probeSong(sidecarDir, { input, outDir: path.join(work, 'probe'), ffmpeg });
for (const model of [STEM_MODEL_BEST, STEM_MODEL_FAST]) {
  const info = probe.models[model];
  if (!info || !fs.existsSync(info.guitarPreview)) fail(`probe gave no ${model} preview`);
  console.log(`probe ${model}: ${info.device}, whole song ${formatDuration(info.estimateSeconds)}`);
}
console.log(`auto choice: ${autoStemModel(probe) ?? 'ask the user'}`);

for (const model of [STEM_MODEL_FAST, STEM_MODEL_BEST]) {
  const started = Date.now();
  const manifest = await separateSong(sidecarDir, { input, outDir: path.join(work, model), model, ffmpeg });
  for (const name of STEM_ENGINE_NAMES) {
    const file = manifest.stems[name];
    if (!file || fs.statSync(file).size < 1000) fail(`${model}: stem ${name} missing or empty`);
  }
  if (Math.abs(manifest.seconds - probe.seconds) > 0.1) fail(`${model}: ${manifest.seconds} s of stems for ${probe.seconds} s of audio`);
  console.log(`split ${model}: ${manifest.device}, ${((Date.now() - started) / 1000).toFixed(1)} s, stems ${Object.keys(manifest.stems).join(', ')}`);
}

// "This song has no guitar: move its sound to Bass": five stems, a chain of moves refused.
const moved = await separateSong(sidecarDir, { input, outDir: path.join(work, 'moved'), model: STEM_MODEL_FAST, moves: { guitar: 'bass' }, ffmpeg });
if (moved.stems.guitar || !moved.stems.bass || Object.keys(moved.stems).length !== 5) fail(`move: stems ${Object.keys(moved.stems).join(', ')}`);
if (moved.moves?.guitar !== 'bass') fail('move: the manifest does not report it');
const chainRefused = await separateSong(sidecarDir, { input, outDir: path.join(work, 'chain'), model: STEM_MODEL_FAST, moves: { guitar: 'bass', bass: 'other' }, ffmpeg }).then(() => false, () => true);
if (!chainRefused) fail('move: a chain of moves must be refused');
console.log(`move guitar=bass: stems ${Object.keys(moved.stems).join(', ')}`);

// A vocal extract: every stem but Vocals into Other; Other itself never moves.
const vocals = await separateSong(sidecarDir, {
  input, outDir: path.join(work, 'vocals'), model: STEM_MODEL_FAST, moves: { drums: 'other', bass: 'other', guitar: 'other', piano: 'other' }, ffmpeg,
});
if (Object.keys(vocals.stems).sort().join(',') !== 'other,vocals') fail(`vocal extract: stems ${Object.keys(vocals.stems).join(', ')}`);
const otherRefused = await separateSong(sidecarDir, { input, outDir: path.join(work, 'other'), model: STEM_MODEL_FAST, moves: { other: 'bass' }, ffmpeg }).then(() => false, () => true);
if (!otherRefused) fail('move: Other must never move');
console.log(`vocal extract: stems ${Object.keys(vocals.stems).join(', ')}`);

fs.rmSync(work, { recursive: true, force: true });
// The tracks of a batch import as the song file wants them.
const encoded = Object.values(vocals.stems).map((file, i) => ({ input: file, output: path.join(work, `encoded-${i}.ogg`) }));
await encodeVorbis(encoded);
for (const { output } of encoded) if (!(await isOggVorbis(new Blob([fs.readFileSync(output)])))) fail(`${output} is no Ogg Vorbis`);
console.log(`Ogg Vorbis: ${encoded.length} tracks`);

console.log('test:stems OK');
