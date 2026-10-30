/**
 * PSARC "Full song" timing: `pcmToMp3` (src/utils/wemToMp3.js) drops the MP3 codec delay, so a click
 * at 1.000 s decodes back at 1.000 s (it decoded at 1.025 s before, 25 ms behind the notes).
 * Decodes with the stem engine's ffmpeg; skips when the engine is not installed.
 *
 *   node --import ./tests/alias-register.mjs tests/mp3-delay.js
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pcmToMp3, MP3_CODEC_DELAY_SAMPLES } from '../src/utils/wemToMp3.js';
import { engineFfmpeg } from '../src/stemEngine/engine.js';

const ffmpeg = engineFfmpeg();
if (!ffmpeg) {
  console.log('mp3-delay: skipped (stem engine ffmpeg not installed)');
  process.exit(0);
}

for (const sampleRate of [44100, 48000]) {
  const length = sampleRate * 3;
  const channel = new Float32Array(length);
  for (let i = 0; i < 200; i++) channel[sampleRate + i] = 0.9 * Math.sin(i / 3);
  const audioBuffer = { numberOfChannels: 1, sampleRate, length, getChannelData: () => channel };

  const blob = pcmToMp3(audioBuffer);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp3-delay-'));
  const mp3 = path.join(dir, 'click.mp3');
  fs.writeFileSync(mp3, Buffer.from(await blob.arrayBuffer()));
  const raw = execFileSync(ffmpeg, ['-v', 'error', '-i', mp3, '-f', 'f32le', '-ac', '1', '-']);
  fs.rmSync(dir, { recursive: true, force: true });

  const decoded = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
  const first = decoded.findIndex((v) => Math.abs(v) > 0.05);
  const errorMs = ((first - sampleRate) / sampleRate) * 1000;
  console.log(`${sampleRate} Hz: click decoded at sample ${first} (${errorMs.toFixed(2)} ms off; delay dropped ${MP3_CODEC_DELAY_SAMPLES})`);
  if (Math.abs(errorMs) > 2) {
    console.error('mp3-delay FAILED: the decoded click is more than 2 ms off');
    process.exit(1);
  }
}
console.log('mp3-delay OK');
