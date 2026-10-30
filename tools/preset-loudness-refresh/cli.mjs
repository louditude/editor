#!/usr/bin/env node
/**
 * Writes `instruments[].presets[].loudness` into existing .sngzip songs (game guitar leveling, owner 2026-10-03).
 *
 *   node tools/preset-loudness-refresh/cli.mjs [--mods <folder>] [song.sngzip ...] [--apply] [--backup <dir>]
 *                                              [--aliases <file> | --no-aliases] [--zones] [--ffmpeg <path>]
 *
 * Dry run by default: prints the integrated loudness (LUFS) of every preset of every instrument and writes nothing.
 * The same computation as the editor save (src/utils/presetLoudness.js): each instrument's own audio (`audioIds`,
 * the stems it mutes; audio{id}.ogg / .mp3) decoded by ffmpeg to f32le mono 48 kHz (0.5 * (L + R), as Web Audio downmixes),
 * summed, K-weighted; per preset the
 * 400 ms blocks of all its zones pooled and gated (BS.1770-4). No stem (no `audioIds`) or no surviving block -> the
 * field is removed.
 *
 * --apply: rewrites manifest.json of every song whose values changed (other entries keep their bytes, see
 * writeSong), after copying the original to --backup (default <UE project>/Saved/ModsBackup/preset-loudness-<date>/).
 * notes{i}.json does not change, so the arrangement hashes stay; the song hash (MD5 of the file) changes and
 * old -> new is added to <mods>/song-hash-aliases.json (--aliases <file> to use another one, --no-aliases to skip).
 * --zones also prints the loudness of every single zone.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import {
  LOUDNESS_SAMPLE_RATE,
  applyKWeighting,
  computePresetLoudness,
  computePresetZoneLoudness,
  presetLoudnessSourceIds,
} from '../../src/utils/presetLoudness.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const UE_ROOT = path.resolve(here, '..', '..', '..');
const DEFAULT_MODS = path.join(UE_ROOT, 'Mods');
const FFMPEG_FALLBACK = 'C:/Program Files (x86)/ffmpeg/bin/ffmpeg.exe';
const ALIASES_NOTE = 'Old song hash (MD5 of the .sngzip) -> new one after a tool rewrote the file '
  + '(tools/stem-converter, music-editor/tools/sheet-render, music-editor/tools/bend-refresh, '
  + 'music-editor/tools/preset-refresh, music-editor/tools/psarc-tone-refresh, '
  + 'music-editor/tools/preset-loudness-refresh). Read by USongLibrarySubsystem::ResolveSongHash.';

const md5 = (bytes) => crypto.createHash('md5').update(bytes).digest('hex');
const today = () => new Date().toISOString().slice(0, 10);
const fmt = (value) => (value === null || value === undefined ? '-' : Number(value).toFixed(2));

function parseArgs(argv) {
  const options = { mods: null, songs: [], apply: false, backup: null, aliases: undefined, zones: false, ffmpeg: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--mods') options.mods = argv[++i];
    else if (arg === '--apply') options.apply = true;
    else if (arg === '--backup') options.backup = argv[++i];
    else if (arg === '--aliases') options.aliases = argv[++i];
    else if (arg === '--no-aliases') options.aliases = null;
    else if (arg === '--zones') options.zones = true;
    else if (arg === '--ffmpeg') options.ffmpeg = argv[++i];
    else if (arg === '--help' || arg === '-h') options.help = true;
    else options.songs.push(arg);
  }
  return options;
}

function collectSongs(options) {
  if (options.songs.length) {
    return options.songs.map((song) => path.resolve(song));
  }
  const mods = path.resolve(options.mods || DEFAULT_MODS);
  return fs.readdirSync(mods)
    .filter((name) => name.toLowerCase().endsWith('.sngzip'))
    .sort()
    .map((name) => path.join(mods, name));
}

function resolveFfmpeg(explicit) {
  if (explicit) return explicit;
  const probe = (command) => new Promise((resolve) => {
    const child = spawn(command, ['-version'], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
  return probe('ffmpeg').then((onPath) => {
    if (onPath) return 'ffmpeg';
    if (fs.existsSync(FFMPEG_FALLBACK)) return FFMPEG_FALLBACK;
    throw new Error(`ffmpeg not found on PATH nor at ${FFMPEG_FALLBACK} (use --ffmpeg <path>)`);
  });
}

/**
 * Decodes audio bytes to mono 48 kHz float samples with the editor's downmix (Web Audio: stereo -> 0.5 * (L + R),
 * mono as is). `-rematrix_maxval 1.0` is required: for float output ffmpeg's -ac 1 alone mixes 0.707 * (L + R),
 * 3 dB louder.
 */
function decodeMono48k(ffmpeg, bytes) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, [
      '-v', 'error', '-i', 'pipe:0', '-ac', '1', '-rematrix_maxval', '1.0', '-ar', String(LOUDNESS_SAMPLE_RATE),
      '-f', 'f32le', 'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks = [];
    let stderr = '';
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim()}`));
        return;
      }
      const all = Buffer.concat(chunks);
      const aligned = new ArrayBuffer(all.length - (all.length % 4));
      new Uint8Array(aligned).set(all.subarray(0, aligned.byteLength));
      resolve(new Float32Array(aligned));
    });
    child.stdin.on('error', () => {}); // ffmpeg may close stdin early on bad input; reported by 'close'
    child.stdin.end(bytes);
  });
}

/** K-weighted sum of the given audio entries, cached per id set within one song. */
async function loadKWeightedSources(zip, ids, ffmpeg, cache) {
  const key = ids.join(',');
  if (cache.has(key)) return cache.get(key);
  const monos = [];
  for (const id of ids) {
    const entry = zip.file(`audio${id}.ogg`) || zip.file(`audio${id}.mp3`);
    if (!entry) throw new Error(`audio${id}.ogg / .mp3 missing`);
    monos.push(await decodeMono48k(ffmpeg, await entry.async('nodebuffer')));
  }
  const length = monos.reduce((max, mono) => Math.max(max, mono.length), 0);
  if (!length) throw new Error('decoded audio is empty');
  const mix = new Float32Array(length);
  for (const mono of monos) {
    for (let i = 0; i < mono.length; i++) mix[i] += mono[i];
  }
  applyKWeighting(mix);
  cache.set(key, mix);
  return mix;
}

/** Compression method an entry was loaded with (JSZip keeps its compressed bytes when the method stays). */
function loadedCompression(entry) {
  const magic = entry._data && entry._data.compression && entry._data.compression.magic;
  if (magic === '\x00\x00') return 'STORE';
  if (magic === '\x08\x00') return 'DEFLATE';
  return /\.(ogg|mp3|png)$/i.test(entry.name) ? 'STORE' : 'DEFLATE';
}

/**
 * Archive with the new manifest.json. Every entry keeps its compression method, so all other entries keep their
 * compressed bytes (Ogg stems stay stored, as the editor and the game write them).
 */
async function writeSong(zip, manifestText) {
  const manifestCompression = loadedCompression(zip.file('manifest.json'));
  for (const entry of Object.values(zip.files)) {
    if (!entry.dir) entry.options.compression = loadedCompression(entry);
  }
  zip.file('manifest.json', manifestText, { compression: manifestCompression });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

async function processSong(filePath, options, ffmpeg) {
  const original = await fsp.readFile(filePath);
  const zip = await JSZip.loadAsync(original);
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) return { skipped: 'no manifest.json', lines: [] };
  const manifest = JSON.parse(await manifestFile.async('string'));
  const cache = new Map();
  const lines = [];
  let changed = 0;
  let measured = 0;

  for (const [index, instrument] of (manifest.instruments ?? []).entries()) {
    const presets = Array.isArray(instrument.presets) ? instrument.presets.filter((p) => p && typeof p === 'object') : [];
    if (!presets.length) continue;
    const ids = presetLoudnessSourceIds(instrument);
    let values = presets.map(() => null);
    let zoneValues = null;
    let note = '';
    if (!ids.length) {
      note = 'no stem (no audioIds)';
    } else {
      try {
        const signal = await loadKWeightedSources(zip, ids, ffmpeg, cache);
        values = computePresetLoudness(signal, presets, { kWeighted: true });
        if (options.zones) zoneValues = computePresetZoneLoudness(signal, presets);
      } catch (error) {
        note = `decode failed: ${error.message}`;
      }
    }
    presets.forEach((preset, presetIndex) => {
      const value = values[presetIndex];
      const before = Number.isFinite(preset.loudness) ? preset.loudness : null;
      if (value !== null) {
        measured++;
        preset.loudness = value;
      } else {
        delete preset.loudness;
      }
      if (before !== value) changed++;
      const zones = zoneValues
        ? `  zones ${zoneValues[presetIndex].map((zone) => `${zone.start.toFixed(1)}-${zone.end.toFixed(1)}s:${fmt(zone.loudness)}`).join(' ')}`
        : '';
      const was = before !== value ? `  (was ${fmt(before)})` : '';
      const why = note || (value === null ? 'no block in its zones' : '');
      lines.push(`  [${index}] ${instrument.name} / ${preset.name}: ${fmt(value)}${why ? `  ${why}` : ''}${was}${zones}`);
    });
  }

  if (!changed) return { unchanged: true, measured, lines };
  if (!options.apply) return { changed, measured, lines };
  const bytes = await writeSong(zip, JSON.stringify(manifest, null, 2));
  return { changed, measured, lines, bytes, hashes: { old: md5(original), new: md5(bytes) } };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node tools/preset-loudness-refresh/cli.mjs [--mods <folder>] [song.sngzip ...] [--apply] '
      + '[--backup <dir>] [--aliases <file> | --no-aliases] [--zones] [--ffmpeg <path>]');
    return;
  }
  const songs = collectSongs(options);
  const ffmpeg = await resolveFfmpeg(options.ffmpeg);
  const modsDir = options.songs.length ? null : path.resolve(options.mods || DEFAULT_MODS);
  const backupDir = options.backup ? path.resolve(options.backup)
    : path.join(UE_ROOT, 'Saved', 'ModsBackup', `preset-loudness-${today()}`);
  const aliasesPath = options.aliases === null ? null
    : options.aliases ? path.resolve(options.aliases)
      : modsDir ? path.join(modsDir, 'song-hash-aliases.json') : null;
  let aliases = {};
  if (aliasesPath && fs.existsSync(aliasesPath)) {
    aliases = JSON.parse(fs.readFileSync(aliasesPath, 'utf8')).aliases || {};
  }

  console.log(options.apply ? `APPLY: backup to ${backupDir}` : 'Dry run (nothing is written; --apply writes)');
  const totals = { songs: 0, changed: 0, presets: 0, measured: 0 };
  for (const song of songs) {
    totals.songs++;
    const result = await processSong(song, options, ffmpeg);
    const name = path.basename(song);
    if (result.skipped) {
      console.log(`skip     ${name}: ${result.skipped}`);
      continue;
    }
    totals.measured += result.measured;
    if (result.unchanged) {
      console.log(`same     ${name}`);
    } else {
      totals.changed++;
      totals.presets += result.changed;
      console.log(`${options.apply ? 'updated  ' : 'would    '}${name}: ${result.changed} preset value(s) changed`);
    }
    result.lines.forEach((line) => console.log(line));
    if (!options.apply || result.unchanged) continue;
    await fsp.mkdir(backupDir, { recursive: true });
    await fsp.copyFile(song, path.join(backupDir, name));
    await fsp.writeFile(song, result.bytes);
    if (aliasesPath && result.hashes.old !== result.hashes.new) {
      aliases[result.hashes.old] = result.hashes.new;
      fs.writeFileSync(aliasesPath, JSON.stringify({ note: ALIASES_NOTE, aliases }, null, 2));
    }
  }
  console.log(`${totals.songs} song(s), ${totals.changed} ${options.apply ? 'changed' : 'would change'} `
    + `(${totals.presets} preset value(s)); ${totals.measured} preset(s) measured`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
