/**
 * Programs the desktop app runs for sound, and what it does with them: yt-dlp (the sound of a YouTube video),
 * FFmpeg (conversion, lengths, previews) and the stem engine (a recording split into stems).
 *
 * Node-only (child processes): Electron's main process and the command-line tools. Never bundled into the page.
 *
 * External tools:
 *   yt-dlp  — audio download (`resolveYtDlp`; the dialog's import fetches it, `ensureYouTubeTools`; `cli.mjs setup` for the CLI)
 *   ffmpeg  — format conversion, also required by yt-dlp for mp3: inside the installed app
 *             (third-party/ffmpeg), else PATH, else the stem engine's copy
 *   stem engine — stem separation, installed on first use (src/stemEngine/engine.js)
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { COVER_SIZE } from '../constants/project.js';
import { engineFfmpeg, engineStatus, installEngine, probeSong, separateSong } from '../stemEngine/engine.js';
import { STEM_MODEL_FAST, autoStemModel, formatBytes, formatDuration } from '../stemEngine/choice.js';

const YTDLP_RELEASE = {
  win32: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
  darwin: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos',
  linux: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp',
};

/** The SHA-256 list yt-dlp publishes with every release, one `<sum>  <file name>` per line. */
const YTDLP_SUMS = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS';

/**
 * An Error the editor can show in its own language: `code` names the message `errors.<code>`
 * (src/i18n/errors.js), `params` its values. This file also runs in Node, where there is no translator.
 */
function codedError(message, code, params) {
  return Object.assign(new Error(message), { code, params });
}

const FFMPEG_MISSING = 'FFmpeg is not installed, or not on PATH';

/** Where downloaded helper binaries live when the system has none. */
export function toolsCacheDir() {
  return path.join(os.homedir(), '.cache', 'music-editor', 'tools');
}

/**
 * ffmpeg when the system has none and the stem engine is not installed: the binary of the imageio-ffmpeg
 * 0.6.0 wheel (FFmpeg 7.1, the same copy the stem engine brings), pinned by SHA-256 as in
 * demucs-sidecar/locks. Without it the sound of a YouTube link could not be used on a clean computer.
 */
const FFMPEG_WHEELS = {
  'win32-x64': {
    url: 'https://files.pythonhosted.org/packages/2c/c6/fa760e12a2483469e2bf5058c5faff664acf66cadb4df2ad6205b016a73d/imageio_ffmpeg-0.6.0-py3-none-win_amd64.whl',
    sha256: '02fa47c83703c37df6bfe4896aab339013f62bf02c5ebf2dce6da56af04ffc0a',
  },
  'darwin-x64': {
    url: 'https://files.pythonhosted.org/packages/da/58/87ef68ac83f4c7690961bce288fd8e382bc5f1513860fc7f90a9c1c1c6bf/imageio_ffmpeg-0.6.0-py3-none-macosx_10_9_intel.macosx_10_9_x86_64.whl',
    sha256: '9d2baaf867088508d4a3458e61eeb30e945c4ad8016025545f66c4b5aaef0a61',
  },
  'darwin-arm64': {
    url: 'https://files.pythonhosted.org/packages/40/5c/f3d8a657d362cc93b81aab8feda487317da5b5d31c0e1fdfd5e986e55d17/imageio_ffmpeg-0.6.0-py3-none-macosx_11_0_arm64.whl',
    sha256: 'b1ae3173414b5fc5f538a726c4e48ea97edc0d2cdc11f103afee655c463fa742',
  },
  'linux-x64': {
    url: 'https://files.pythonhosted.org/packages/a0/2d/43c8522a2038e9d0e7dbdf3a61195ecc31ca576fb1527a528c877e87d973/imageio_ffmpeg-0.6.0-py3-none-manylinux2014_x86_64.whl',
    sha256: 'c7e46fcec401dd990405049d2e2f475e2b397779df2519b544b8aab515195282',
  },
};

function ffmpegCachePath() {
  return path.join(toolsCacheDir(), process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
}

/** The audio-only FFmpeg of the installed app (third-party/ffmpeg), or null outside one or under an older installer. */
export function bundledFfmpeg() {
  if (!process.resourcesPath) return null;
  const file = path.join(process.resourcesPath, 'ffmpeg', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  return fs.existsSync(file) ? file : null;
}

/** The first file of a zip archive (a wheel) whose name matches `pattern`, inflated. */
function extractZipEntry(zip, pattern) {
  // End of central directory: the last 0x06054b50 within the trailing 64 KB.
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw codedError('ffmpeg: the download is not a zip', 'ffmpeg.notZip');
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    if (pattern.test(name)) {
      const dataStart = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(dataStart, dataStart + size);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw codedError(`ffmpeg: unsupported zip compression ${method}`, 'ffmpeg.zipCompression', { method });
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  throw codedError('ffmpeg: no ffmpeg binary in the download', 'ffmpeg.noBinary');
}

/**
 * Downloads the pinned FFmpeg into the tools cache. Checked against the
 * wheel's SHA-256; only the ffmpeg binary is kept.
 *
 * @param {{ onProgress?: (message: string) => void, signal?: AbortSignal }} [options]
 * @returns {Promise<string>} path to the binary
 */
export async function installFfmpeg(options = {}) {
  const wheel = FFMPEG_WHEELS[`${process.platform}-${process.arch}`];
  if (!wheel) throw codedError(`ffmpeg: no build for ${process.platform}-${process.arch}`, 'ffmpeg.noBuild', { platform: `${process.platform}-${process.arch}` });
  options.onProgress?.('Downloading FFmpeg (about 25 MB)');
  const response = await fetch(wheel.url, { redirect: 'follow', signal: options.signal });
  if (!response.ok) throw codedError(`ffmpeg: HTTP ${response.status}`, 'ffmpeg.httpError', { status: response.status });
  const zip = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(zip).digest('hex') !== wheel.sha256) {
    throw codedError('ffmpeg: the download does not match its checksum', 'ffmpeg.checksum');
  }
  const binary = extractZipEntry(zip, /^imageio_ffmpeg\/binaries\/ffmpeg[^/]*$/);
  const target = ffmpegCachePath();
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const part = `${target}.part`;
  await fsp.writeFile(part, binary);
  if (process.platform !== 'win32') await fsp.chmod(part, 0o755);
  await fsp.rename(part, target);
  options.onProgress?.(`Done: ${target}`);
  return target;
}

function ytDlpCachePath() {
  const name = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  return path.join(toolsCacheDir(), name);
}

/**
 * @param {string} command
 * @param {string[]} args
 * @param {{ onLine?: (line: string, stream: 'out'|'err') => void, cwd?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<{ code: number, stdout: string, stderr: string, killedBy: string|null }>}
 */
export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ? { ...process.env, ...options.env } : undefined,
      signal: options.signal,
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';

    const pump = (chunk, stream) => {
      const text = String(chunk);
      if (stream === 'out') stdout += text;
      else stderr += text;
      if (options.onLine) {
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) options.onLine(line, stream);
        }
      }
    };

    child.stdout?.on('data', (chunk) => pump(chunk, 'out'));
    child.stderr?.on('data', (chunk) => pump(chunk, 'err'));
    child.on('error', reject);
    child.on('close', (code, killedBy) => resolve({ code: code ?? -1, stdout, stderr, killedBy }));
  });
}

async function canRun(command, args = ['--version']) {
  try {
    const { code } = await run(command, args);
    return code === 0;
  } catch {
    return false;
  }
}

/**
 * macOS: a browser marks every file of a downloaded app as quarantined, and running a marked tool opens
 * Gatekeeper's "Apple could not verify" dialog in the tool's name. Clears the mark on one of our own tools
 * before it runs; when the app is read-only (started from the DMG), a copy in the tools cache stands in.
 *
 * @param {string} file - a tool we put there ourselves, never one from the user's PATH
 * @returns {Promise<string|null>} the path to run, or null when the mark cannot be got rid of
 */
export async function withoutQuarantine(file) {
  if (process.platform !== 'darwin' || !fs.existsSync(file)) return file;
  const xattr = (flag) => run('/usr/bin/xattr', [flag, 'com.apple.quarantine', file]);
  try {
    if ((await xattr('-p')).code !== 0) return file;
    if ((await xattr('-d')).code === 0) return file;
    const copy = path.join(toolsCacheDir(), path.basename(file));
    if (path.resolve(copy) === path.resolve(file)) return null;
    if (fs.statSync(copy, { throwIfNoEntry: false })?.size !== fs.statSync(file).size) {
      await fsp.mkdir(toolsCacheDir(), { recursive: true });
      // Bytes, not copyFile: that carries the mark along.
      await fsp.writeFile(`${copy}.part`, await fsp.readFile(file));
      await fsp.chmod(`${copy}.part`, 0o755);
      await fsp.rename(`${copy}.part`, copy);
    }
    return copy;
  } catch {
    return null;
  }
}

/** The first candidate that runs; `own` are the ones we put there ourselves (`withoutQuarantine`). */
async function firstRunnable(candidates, own, args) {
  for (const candidate of candidates.filter(Boolean)) {
    const tool = own.includes(candidate) ? await withoutQuarantine(candidate) : candidate;
    if (tool && (await canRun(tool, args))) return tool;
  }
  return null;
}

/**
 * yt-dlp lookup order: explicit path, `YTDLP_PATH`, PATH, downloaded cache copy.
 *
 * Our own copy is not started to see whether it works: installYtDlp keeps only one that did, and on a Mac every start
 * takes 8 to 24 s (2026-12-19: it unpacks itself each time).
 *
 * @param {{ path?: string }} [options]
 * @returns {Promise<string|null>}
 */
export async function resolveYtDlp(options = {}) {
  const cached = ytDlpCachePath();
  const onPath = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const others = await firstRunnable([options.path, process.env.YTDLP_PATH, onPath], []);
  if (others) return others;
  return fs.existsSync(cached) ? withoutQuarantine(cached) : null;
}

/**
 * ffmpeg lookup order: explicit path, `FFMPEG_PATH`, the installed app's own copy, PATH, the stem engine's
 * own copy, the downloaded copy (`installFfmpeg`).
 *
 * @returns {Promise<string|null>}
 */
export async function resolveFfmpeg(options = {}) {
  const [bundled, engine, cached] = [bundledFfmpeg(), engineFfmpeg(), ffmpegCachePath()];
  return firstRunnable([options.path, process.env.FFMPEG_PATH, bundled, 'ffmpeg', engine, cached], [bundled, engine, cached], ['-version']);
}

async function fetchYtDlp(url, signal) {
  let response;
  try {
    response = await fetch(url, { redirect: 'follow', signal });
    if (response.ok) return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (signal?.aborted) throw error;
    const detail = error.cause?.code || error.cause?.message || error.message;
    throw codedError(`yt-dlp: download failed: ${detail}`, 'ytDlp.downloadFailed', { detail });
  }
  throw codedError(`yt-dlp: HTTP ${response.status}`, 'ytDlp.httpError', { status: response.status });
}

/** Throws unless `data` is the file `name` of the release's SHA-256 list. */
async function checkYtDlpSum(data, name, signal) {
  const sums = (await fetchYtDlp(YTDLP_SUMS, signal)).toString('utf8');
  const line = sums.split(/\r?\n/).map((entry) => entry.trim().split(/\s+/)).find((entry) => entry[1] === name);
  if (!line || createHash('sha256').update(data).digest('hex') !== line[0].toLowerCase()) {
    throw codedError('yt-dlp: the download does not match its checksum', 'ytDlp.checksum');
  }
}

/** Why a tool we downloaded does not start, for the message on screen; null when it runs. */
async function startProblem(file) {
  try {
    const tool = await withoutQuarantine(file);
    if (!tool) return 'macOS quarantine';
    const { code, stderr, killedBy } = await run(tool, ['--version']);
    if (code === 0) return null;
    if (killedBy) return `killed by ${killedBy}`;
    return stderr.trim().split(/\r?\n/).pop() || `exit code ${code}`;
  } catch (error) {
    return error.message;
  }
}

/**
 * Downloads yt-dlp into the tools cache, checked against the release's own SHA-256 list before it is written,
 * and checks that it starts. The CLI calls it only from
 * `cli.mjs setup`, the editor from the dialog's Install and from `ensureYouTubeTools`.
 *
 * @param {{ onProgress?: (message: string) => void, signal?: AbortSignal }} [options]
 * @returns {Promise<string>} path to the binary
 */
export async function installYtDlp(options = {}) {
  const url = YTDLP_RELEASE[process.platform];
  if (!url) throw codedError(`yt-dlp: no build for platform ${process.platform}`, 'ytDlp.noBuild', { platform: process.platform });

  const target = ytDlpCachePath();
  await fsp.mkdir(path.dirname(target), { recursive: true });

  options.onProgress?.(`Downloading ${url}`);
  const binary = await fetchYtDlp(url, options.signal);
  await checkYtDlpSum(binary, url.split('/').pop(), options.signal);
  // Whole or not at all, and kept only when it starts: resolveYtDlp trusts a copy that is there.
  await fsp.writeFile(`${target}.part`, binary);
  if (process.platform !== 'win32') await fsp.chmod(`${target}.part`, 0o755);
  await fsp.rename(`${target}.part`, target);

  const problem = await startProblem(target);
  if (problem) await fsp.rm(target, { force: true }).catch(() => {});
  if (problem) throw codedError(`yt-dlp does not start: ${problem}`, 'ytDlp.cannotStart', { detail: problem });

  options.onProgress?.(`Done: ${target}`);
  return target;
}

/**
 * Fetches what a YouTube download needs and the computer lacks. Someone importing a song has already asked for
 * the download and cannot act on a missing tool halfway through (a tester's Mac stopped at "yt-dlp not found",
 * 2026-11-03), so the editor installs it first.
 *
 * @param {{ onProgress?: (message: string, coded?: { code: string }) => void, signal?: AbortSignal }} [options]
 *   `coded`: the step as a code, for the editor's language (electron/link-audio.cjs)
 */
export async function ensureYouTubeTools({ onProgress, signal } = {}) {
  if (!(await resolveYtDlp())) {
    onProgress?.('Downloading yt-dlp', { code: 'installingYtDlp' });
    await installYtDlp({ signal });
  }
  if (!(await resolveFfmpeg())) {
    onProgress?.('Downloading FFmpeg', { code: 'installingFfmpeg' });
    await installFfmpeg({ signal });
  }
}

/**
 * yt-dlp needs a JavaScript engine to read YouTube and brings none. This program is one: plain Node for the command
 * line, the desktop app itself when it is started as Node (the variable reaches only yt-dlp and what yt-dlp starts).
 */
const JS_RUNTIME = ['--js-runtimes', `node:${process.execPath}`];
const JS_RUNTIME_ENV = { ELECTRON_RUN_AS_NODE: '1' };
/** YouTube now and then answers 403 once and gives the same sound a moment later. */
const REFUSED_PAUSE_MS = 3000;

const lastError = (stderr) => (stderr.split(/\r?\n/).filter((line) => /ERROR/.test(line)).pop() || '').trim();

/** YouTube breaks old versions within weeks. Only a failed download asks for a newer one, at most once a day. */
const YTDLP_UPDATE_MS = 24 * 3600 * 1000;

/** Puts the newest yt-dlp in place of our own copy; false when there is nothing to do or it did not work. */
async function renewYtDlp(ytDlp, { onProgress, signal }) {
  if (path.resolve(ytDlp) !== path.resolve(ytDlpCachePath())) return false;
  try {
    if (Date.now() - fs.statSync(ytDlp).mtimeMs < YTDLP_UPDATE_MS) return false;
    onProgress?.('Updating yt-dlp', { code: 'updatingYtDlp' });
    await installYtDlp({ signal });
    return true;
  } catch (error) {
    if (signal?.aborted) throw error;
    return false;
  }
}

/**
 * Runs yt-dlp for a YouTube video. A failure is tried once more: with a newer yt-dlp when ours is older than a day,
 * after a moment when it was a 403. A yt-dlp of the user's own that does not know the engine's option runs without it.
 */
async function runYtDlp(ytDlp, args, { onLine, onProgress, signal }) {
  const start = (extra) => run(ytDlp, [...args, ...extra], { signal, onLine, env: JS_RUNTIME_ENV }).catch((error) => {
    // Our copy is not tried beforehand: one that cannot start is a failed download like any other.
    if (signal?.aborted) throw error;
    return { code: -1, stdout: '', stderr: `ERROR: ${error.message}` };
  });
  let runtime = JS_RUNTIME;
  let result = await start(runtime);
  if (/no such option: --js-runtimes/.test(result.stderr)) {
    runtime = [];
    result = await start(runtime);
  }
  if (result.code === 0) return result;
  const reason = lastError(result.stderr);
  if (/cookie.*database|decrypt/i.test(reason)) return result;
  if (await renewYtDlp(ytDlp, { onProgress, signal })) return start(runtime);
  if (!/HTTP Error 403/.test(reason)) return result;
  await sleep(REFUSED_PAUSE_MS, undefined, { signal });
  return start(runtime);
}

/**
 * Downloads one YouTube video's audio as mp3.
 *
 * The videoId must be the clip the sync points came from: another upload of the
 * same master needs its own grid (constant offset at best), and a backing track
 * is usually a different performance altogether.
 *
 * @param {object} params
 * @param {string} params.videoId
 * @param {string} params.outDir
 * @param {string} [params.fileName] - without extension
 * @param {string} [params.ytDlpPath]
 * @param {string} [params.cookiesFromBrowser] - e.g. 'chrome', used on 403
 * @param {boolean} [params.force] - re-download even if the file is already there
 * @param {(message: string, coded?: { code: string }) => void} [params.onProgress]
 *   `coded`: the step as a code, for the editor's language (electron/link-audio.cjs)
 * @param {AbortSignal} [params.signal]
 * @returns {Promise<{ file: string, videoId: string }>}
 */
export async function downloadYouTubeAudio({
  videoId,
  outDir,
  fileName = videoId,
  ytDlpPath,
  cookiesFromBrowser,
  force = false,
  onProgress,
  signal,
}) {
  const ytDlp = await resolveYtDlp({ path: ytDlpPath });
  if (!ytDlp) {
    throw codedError('yt-dlp not found', 'ytDlp.missing');
  }
  const ffmpeg = await resolveFfmpeg();
  if (!ffmpeg) {
    throw codedError(
      'FFmpeg is not installed: yt-dlp cannot produce an mp3 without it',
      'ytDlp.noFfmpeg'
    );
  }

  await fsp.mkdir(outDir, { recursive: true });
  const output = path.join(outDir, `${fileName}.%(ext)s`);
  const expected = path.join(outDir, `${fileName}.mp3`);
  // Written only after yt-dlp finished well: with --no-part an interrupted conversion leaves a cut
  // mp3 under the final name, and "exists, not empty" reused it for every later import.
  const complete = `${expected}.complete`;

  // Re-running an import (different parts, stems on/off) should not re-download.
  if (!force && fs.existsSync(expected) && fs.existsSync(complete) && fs.statSync(expected).size > 0) {
    onProgress?.(`audio already downloaded: ${path.basename(expected)}`);
    return { file: expected, videoId, cached: true };
  }
  await fsp.rm(complete, { force: true });

  const args = [
    `https://www.youtube.com/watch?v=${videoId}`,
    '--extract-audio',
    '--audio-format', 'mp3',
    '--audio-quality', '0',
    '--no-playlist',
    '--no-part',
    '--output', output,
  ];
  if (cookiesFromBrowser) args.push('--cookies-from-browser', cookiesFromBrowser);
  // Not on PATH (FFMPEG_PATH or the stem engine's copy): tell yt-dlp where it is.
  if (path.isAbsolute(ffmpeg)) args.push('--ffmpeg-location', ffmpeg);

  onProgress?.(`yt-dlp ${videoId}${cookiesFromBrowser ? ` (cookies ${cookiesFromBrowser})` : ''}`);
  const result = await runYtDlp(ytDlp, args, {
    signal,
    onProgress,
    onLine: (line) => {
      if (/\[(?:download|ExtractAudio)\]|ERROR|WARNING/.test(line)) onProgress?.(line.trim());
    },
  });

  if (result.code !== 0 || !fs.existsSync(expected)) {
    // Only yt-dlp's error line tells the reason: its warnings speak of 403 and logins too.
    const detail = lastError(result.stderr);
    const exited = `yt-dlp exited with code ${result.code}.${detail ? ` ${detail}` : ''}`;
    const params = { code: result.code, detail };
    if (/403|Forbidden|sign in|not a bot/i.test(detail)) {
      throw codedError(`${exited} YouTube refused; try again later or with browser cookies (CLI: --cookies firefox).`, 'ytDlp.forbidden', params);
    }
    if (cookiesFromBrowser && /cookie|decrypt/i.test(detail)) {
      const browser = cookiesFromBrowser[0].toUpperCase() + cookiesFromBrowser.slice(1);
      throw codedError(exited, 'ytDlp.cookies', { ...params, browser });
    }
    throw codedError(exited, detail ? 'ytDlp.failed' : 'ytDlp.failedNoDetail', params);
  }

  await fsp.writeFile(complete, '');
  return { file: expected, videoId };
}

/** demucs-sidecar/ of this checkout: the CLI runs from the repo. */
export function defaultSidecarDir() {
  return fileURLToPath(new URL('../../demucs-sidecar/', import.meta.url));
}

/**
 * Split a recording into the six stems with the stem engine, installing it on first use.
 * `model: 'auto'` probes this computer and takes the best-quality model when it finishes the
 * song within BEST_QUALITY_AUTO_LIMIT_SECONDS (src/stemEngine/choice.js), else the fast one:
 * a CLI has nobody to ask.
 *
 * @param {object} params
 * @param {string} params.input - any audio ffmpeg reads
 * @param {string} params.outDir
 * @param {'auto'|'sw'|'htdemucs_6s'} [params.model]
 * @param {string} [params.sidecarDir] - folder with demucs_sidecar/ and locks/
 * @param {(message: string) => void} [params.onProgress]
 * @param {AbortSignal} [params.signal]
 * @returns {Promise<{ stems: Record<string, string>, manifest: object, model: string }>} stems: lowercase name -> MP3 path
 */
export async function separateStems({
  input,
  outDir,
  model = 'auto',
  sidecarDir = defaultSidecarDir(),
  onProgress,
  signal,
}) {
  const status = await engineStatus(sidecarDir);
  if (!status.supported) throw new Error(status.note);
  if (!status.ready) {
    onProgress?.(`Installing the stem engine: ${formatBytes(status.downloadBytes)} (${status.variantLabel})`);
    let shown = -10;
    await installEngine(sidecarDir, {
      signal,
      onProgress: (progress) => {
        const percent = Math.floor((progress.done / Math.max(progress.total, 1)) * 100);
        if (percent >= shown + 10) {
          shown = percent;
          onProgress?.(`  ${progress.label} ${percent} %`);
        }
      },
    });
  }
  // After the install: the engine brings its own ffmpeg when the system has none.
  const ffmpeg = await resolveFfmpeg();
  if (!ffmpeg) throw new Error('ffmpeg not found');

  let chosen = model;
  if (chosen === 'auto') {
    onProgress?.('Measuring this computer');
    const probe = await probeSong(sidecarDir, { input, outDir: path.join(outDir, 'probe'), ffmpeg, signal });
    chosen = autoStemModel(probe) || STEM_MODEL_FAST;
    onProgress?.(`Stem model ${chosen}, ${formatDuration(probe.models[chosen]?.estimateSeconds)}`);
  }

  let quarter = 0;
  const manifest = await separateSong(sidecarDir, {
    input,
    outDir,
    model: chosen,
    ffmpeg,
    signal,
    onEvent: (event) => {
      if (event.event !== 'progress' || !event.total) return;
      const next = Math.floor((event.done / event.total) * 4);
      if (next > quarter) {
        quarter = next;
        onProgress?.(`  stems ${quarter * 25} %`);
      }
    },
  });
  return { stems: manifest.stems, manifest, model: chosen };
}

/**
 * @param {object} params
 * @param {string} params.input
 * @param {string} params.output - .mp3 path
 * @param {number} [params.bitrateKbps]
 * @param {AbortSignal} [params.signal]
 */
export async function toMp3({ input, output, bitrateKbps = 192, signal }) {
  const ffmpeg = await resolveFfmpeg();
  if (!ffmpeg) throw codedError(FFMPEG_MISSING, 'ffmpeg.missing');

  await fsp.mkdir(path.dirname(output), { recursive: true });
  const result = await run(
    ffmpeg,
    // -vn: the bundled FFmpeg has no video codecs, and cover art in an mp3 counts as a video stream.
    ['-y', '-loglevel', 'error', '-i', input, '-vn', '-codec:a', 'libmp3lame', '-b:a', `${bitrateKbps}k`, output],
    { signal }
  );

  if (result.code !== 0) {
    throw codedError(`ffmpeg exited with code ${result.code}: ${result.stderr.trim()}`, 'ffmpeg.failed', { code: result.code, detail: result.stderr.trim() });
  }
  return output;
}

/**
 * Length of an audio file in seconds, decoded to the end by ffmpeg (a VBR MP3 header can be off). The package's
 * song length (`manifestMeta.seconds`, game T-259).
 *
 * @param {string} input
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<number>}
 */
export async function audioFileSeconds(input, options = {}) {
  const ffmpeg = await resolveFfmpeg();
  if (!ffmpeg) throw codedError(FFMPEG_MISSING, 'ffmpeg.missing');
  const result = await run(
    ffmpeg,
    ['-v', 'error', '-nostats', '-i', input, '-vn', '-progress', 'pipe:1', '-f', 'null', '-'],
    { signal: options.signal }
  );
  if (result.code !== 0) {
    throw codedError(`ffmpeg exited with code ${result.code}: ${result.stderr.trim()}`, 'ffmpeg.failed', { code: result.code, detail: result.stderr.trim() });
  }
  const times = [...result.stdout.matchAll(/out_time_us=(\d+)/g)];
  const seconds = times.length ? Number(times[times.length - 1][1]) / 1e6 : NaN;
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error(`Could not measure ${path.basename(input)}`);
  return seconds;
}

/**
 * Library preview for the CLI, the same shape the editor cuts
 * (generatePreviewMp3 in src/utils/previewAudio.js): 30 s from `start`, 1 s fade
 * in and out, peak at -3 dB, 48 kHz, 128 kbps.
 *
 * @param {object} params
 * @param {string} params.input - the full mix
 * @param {string} params.output - .mp3 path
 * @param {number} params.start - seconds
 * @param {AbortSignal} [params.signal]
 */
export async function makePreviewMp3({ input, output, start, signal }) {
  const ffmpeg = await resolveFfmpeg();
  if (!ffmpeg) throw codedError(FFMPEG_MISSING, 'ffmpeg.missing');
  const length = 30;
  const fade = 1;
  const window = ['-ss', String(Math.max(0, start)), '-t', String(length), '-i', input];

  // Peak of the window first, so the gain lands the peak at -3 dB.
  const probe = await run(ffmpeg, ['-hide_banner', ...window, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { signal });
  const peak = Number(/max_volume:\s*(-?[\d.]+) dB/.exec(probe.stderr)?.[1]);
  const gainDb = Number.isFinite(peak) ? -3 - peak : 0;

  await fsp.mkdir(path.dirname(output), { recursive: true });
  const result = await run(
    ffmpeg,
    [
      '-y', '-loglevel', 'error', ...window, '-vn',
      '-af', `volume=${gainDb.toFixed(2)}dB,afade=t=in:d=${fade},afade=t=out:st=${length - fade}:d=${fade}`,
      '-ar', '48000', '-codec:a', 'libmp3lame', '-b:a', '128k', output,
    ],
    { signal }
  );
  if (result.code !== 0) {
    throw codedError(`ffmpeg exited with code ${result.code}: ${result.stderr.trim()}`, 'ffmpeg.failed', { code: result.code, detail: result.stderr.trim() });
  }
  return output;
}

/**
 * Cover art -> size x size PNG, stretched (no crop), nearest-neighbour (no
 * smoothing): the size the editor stores. Used by the CLI; the editor does the
 * same on a canvas.
 *
 * @param {object} params
 * @param {string} params.input - any image ffmpeg reads
 * @param {string} params.output - .png path
 * @param {number} [params.size]
 * @param {AbortSignal} [params.signal]
 */
export async function imageToSquarePng({ input, output, size = COVER_SIZE, signal }) {
  const ffmpeg = await resolveFfmpeg();
  if (!ffmpeg) throw codedError(FFMPEG_MISSING, 'ffmpeg.missing');

  await fsp.mkdir(path.dirname(output), { recursive: true });
  const result = await run(
    ffmpeg,
    [
      '-y',
      '-loglevel', 'error',
      '-i', input,
      '-vf', `scale=${size}:${size}:flags=neighbor`,
      '-frames:v', '1',
      output,
    ],
    { signal }
  );

  if (result.code !== 0) {
    throw new Error(`ffmpeg (cover) exited with code ${result.code}: ${result.stderr.trim()}`);
  }
  return output;
}
