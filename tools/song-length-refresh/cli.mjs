#!/usr/bin/env node
/**
 * Writes `manifestMeta.seconds` = the length of the audio into existing .sngzip songs (game T-259, 2026-10-28).
 *
 *   node tools/song-length-refresh/cli.mjs [--mods <folder>] [song.sngzip ...] [--apply] [--backup <dir>]
 *                                          [--aliases <file> | --no-aliases] [--ffmpeg <path>] [--min-change <s>]
 *
 * The game ends a song at `seconds`. Songsterr imports wrote the clip's last bar point there instead of the length of
 * the recording (It's My Life: 274 s on 224.5 s of audio, ~50 s of silence; most others a few seconds short, the last
 * bar cut). The editor now measures it on every save (src/services/SongLengthService.js); this tool does the same for
 * packages already made: every audio{i}.ogg / .mp3 decoded to the end by ffmpeg, the longest one, millisecond
 * precision. It also prints what the editor's save warns about (src/utils/songLength.js).
 *
 * Dry run by default. --apply rewrites manifest.json of every song whose length is off by more than --min-change
 * seconds (default 0.5: the whole seconds older saves rounded to are left alone) or missing (other entries keep their
 * bytes), after copying the original to --backup (default <UE project>/Saved/ModsBackup/song-length-<date>/). The
 * notes do not change, so the arrangement hashes stay; the song hash (MD5 of the file) changes and old -> new is added
 * to <mods>/song-hash-aliases.json (--aliases <file> to use another one, --no-aliases to skip).
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { resolveFfmpeg } from '../../src/audioTools/audioTools.js';
import { formatSongLength, songLengthWarnings, songSecondsFromTracks } from '../../src/utils/songLength.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const UE_ROOT = path.resolve(here, '..', '..', '..');
const DEFAULT_MODS = path.join(UE_ROOT, 'Mods');
const ALIASES_NOTE = 'Old song hash (MD5 of the .sngzip) -> new one after a tool rewrote the file '
  + '(tools/stem-converter, music-editor/tools/sheet-render, music-editor/tools/bend-refresh, '
  + 'music-editor/tools/preset-refresh, music-editor/tools/psarc-tone-refresh, '
  + 'music-editor/tools/preset-loudness-refresh, music-editor/tools/song-length-refresh). '
  + 'Read by USongLibrarySubsystem::ResolveSongHash.';

const md5 = (bytes) => crypto.createHash('md5').update(bytes).digest('hex');
const today = () => new Date().toISOString().slice(0, 10);
const DEFAULT_MIN_CHANGE_SECONDS = 0.5;

function parseArgs(argv) {
  const options = { mods: null, songs: [], apply: false, backup: null, aliases: undefined, ffmpeg: null,
    minChange: DEFAULT_MIN_CHANGE_SECONDS };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--mods') options.mods = argv[++i];
    else if (arg === '--apply') options.apply = true;
    else if (arg === '--backup') options.backup = argv[++i];
    else if (arg === '--aliases') options.aliases = argv[++i];
    else if (arg === '--no-aliases') options.aliases = null;
    else if (arg === '--ffmpeg') options.ffmpeg = argv[++i];
    else if (arg === '--min-change') options.minChange = Number(argv[++i]);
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

/** Seconds of audio bytes, decoded to the end (ffmpeg -progress: the last out_time_us). */
function audioBytesSeconds(ffmpeg, bytes) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-v', 'error', '-nostats', '-i', 'pipe:0', '-progress', 'pipe:1', '-f', 'null', '-'],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      const times = [...stdout.matchAll(/out_time_us=(\d+)/g)];
      const seconds = times.length ? Number(times[times.length - 1][1]) / 1e6 : NaN;
      if (code !== 0 || !Number.isFinite(seconds) || seconds <= 0) {
        reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim() || 'no length'}`));
        return;
      }
      resolve(seconds);
    });
    child.stdin.on('error', () => {}); // ffmpeg may close stdin early on bad input; reported by 'close'
    child.stdin.end(bytes);
  });
}

/** Compression method an entry was loaded with (JSZip keeps its compressed bytes when the method stays). */
function loadedCompression(entry) {
  const magic = entry._data && entry._data.compression && entry._data.compression.magic;
  if (magic === '\x00\x00') return 'STORE';
  if (magic === '\x08\x00') return 'DEFLATE';
  return /\.(ogg|mp3|png)$/i.test(entry.name) ? 'STORE' : 'DEFLATE';
}

/** Archive with the new manifest.json; every other entry keeps its compressed bytes. */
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
  if (!manifestFile) return { skipped: 'no manifest.json' };
  const manifest = JSON.parse(await manifestFile.async('string'));
  if (!manifest.manifestMeta) return { skipped: 'no manifestMeta' };

  const tracks = [];
  for (const [index, name] of (manifest.audios ?? []).entries()) {
    const entry = zip.file(`audio${index}.ogg`) || zip.file(`audio${index}.mp3`);
    if (!entry) continue;
    try {
      tracks.push({ name, seconds: await audioBytesSeconds(ffmpeg, await entry.async('nodebuffer')) });
    } catch (error) {
      tracks.push({ name, seconds: null, error: error.message });
    }
  }
  const seconds = songSecondsFromTracks(tracks);

  const instruments = [];
  for (const [index, instrument] of (manifest.instruments ?? []).entries()) {
    const notesFile = zip.file(`notes${index}.json`);
    const notes = notesFile ? JSON.parse(await notesFile.async('string')).notes : [];
    instruments.push({ name: instrument.name, notes: Array.isArray(notes) ? notes : [] });
  }
  const warnings = songLengthWarnings({ seconds, tracks }, instruments);

  const before = manifest.manifestMeta.seconds;
  if (seconds === null) return { before, seconds, warnings, unchanged: true };
  const stored = Number(before);
  if (Number.isFinite(stored) && stored > 0 && Math.abs(stored - seconds) <= options.minChange) {
    return { before, seconds, warnings, unchanged: true };
  }
  manifest.manifestMeta.seconds = seconds;
  if (!options.apply) return { before, seconds, warnings };
  const bytes = await writeSong(zip, JSON.stringify(manifest, null, 2));
  return { before, seconds, warnings, bytes, hashes: { old: md5(original), new: md5(bytes) } };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node tools/song-length-refresh/cli.mjs [--mods <folder>] [song.sngzip ...] [--apply] '
      + '[--backup <dir>] [--aliases <file> | --no-aliases] [--ffmpeg <path>] [--min-change <s>]');
    return;
  }
  const songs = collectSongs(options);
  const ffmpeg = options.ffmpeg || await resolveFfmpeg();
  if (!ffmpeg) throw new Error('ffmpeg not found (use --ffmpeg <path>)');
  const modsDir = options.songs.length ? null : path.resolve(options.mods || DEFAULT_MODS);
  const backupDir = options.backup ? path.resolve(options.backup)
    : path.join(UE_ROOT, 'Saved', 'ModsBackup', `song-length-${today()}`);
  const aliasesPath = options.aliases === null ? null
    : options.aliases ? path.resolve(options.aliases)
      : modsDir ? path.join(modsDir, 'song-hash-aliases.json') : null;
  let aliases = {};
  if (aliasesPath && fs.existsSync(aliasesPath)) {
    aliases = JSON.parse(fs.readFileSync(aliasesPath, 'utf8')).aliases || {};
  }

  console.log(options.apply ? `APPLY: backup to ${backupDir}` : 'Dry run (nothing is written; --apply writes)');
  const totals = { songs: 0, changed: 0, warned: 0 };
  for (const song of songs) {
    totals.songs++;
    const name = path.basename(song);
    const result = await processSong(song, options, ffmpeg);
    if (result.skipped) {
      console.log(`skip     ${name}: ${result.skipped}`);
      continue;
    }
    const delta = Number.isFinite(Number(result.before)) && result.seconds !== null
      ? ` (${result.seconds - Number(result.before) >= 0 ? '+' : ''}${(result.seconds - Number(result.before)).toFixed(1)} s)` : '';
    const length = `${JSON.stringify(result.before)} -> ${result.seconds ?? '?'} = ${formatSongLength(result.seconds)}${delta}`;
    if (result.unchanged) {
      console.log(`same     ${name}: ${length}`);
    } else {
      totals.changed++;
      console.log(`${options.apply ? 'updated  ' : 'would    '}${name}: ${length}`);
    }
    if (result.warnings.length) totals.warned++;
    result.warnings.forEach((line) => console.log(`  ! ${line}`));
    if (!options.apply || result.unchanged) continue;
    await fsp.mkdir(backupDir, { recursive: true });
    await fsp.copyFile(song, path.join(backupDir, name));
    await fsp.writeFile(song, result.bytes);
    if (aliasesPath && result.hashes.old !== result.hashes.new) {
      aliases[result.hashes.old] = result.hashes.new;
      fs.writeFileSync(aliasesPath, JSON.stringify({ note: ALIASES_NOTE, aliases }, null, 2));
    }
  }
  console.log(`${totals.songs} song(s), ${totals.changed} ${options.apply ? 'changed' : 'would change'}, `
    + `${totals.warned} with warnings`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
