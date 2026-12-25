/**
 * Stem engine on demand (Full edition, Node only: Electron main and the command-line import).
 *
 * Nothing heavy ships with the editor. The first stem split downloads, into
 * ~/.cache/music-editor/stem-engine/:
 *   uv (Astral, GitHub release)  -> a managed CPython (python-build-standalone)
 *   -> a venv with the pinned, hash-checked packages of demucs-sidecar/locks/<variant>.txt
 *      (torch from download.pytorch.org on Windows, PyPI on macOS)
 *   -> the model weights from their public hosts (several mirrors, SHA-256 checked).
 * Then the Python package demucs-sidecar/demucs_sidecar runs in that venv
 * (`python -m demucs_sidecar probe|separate|info`). See docs/architecture/stem-engine.md.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * An Error the editor can show in its own language: `code` names the message `errors.<code>`
 * (src/i18n/errors.js), `params` its values. There is no translator in Node.
 */
function codedError(message, code, params) {
  return Object.assign(new Error(message), { code, params });
}

/** Bump to make every installed engine reinstall itself. */
export const ENGINE_VERSION = 1;

const PYTHON_VERSION = '3.12.14';

const UV_VERSION = '0.12.21';
const UV_ASSETS = {
  'win32-x64': { file: 'uv-x86_64-pc-windows-msvc.zip', sha256: '5d223efa0bf00208c3853246af09420419dfbd352536aa6bb8163d6170e23890' },
  'darwin-arm64': { file: 'uv-aarch64-apple-darwin.tar.gz', sha256: 'b88bda573e566ef9bced66b155fe0408626fbbc053aee1c30ba686f0728c9447' },
  'darwin-x64': { file: 'uv-x86_64-apple-darwin.tar.gz', sha256: '2b336763b396ec6afa20c5a8b083538ca7402445b868311979d740a4344c17d8' },
  'linux-x64': { file: 'uv-x86_64-unknown-linux-gnu.tar.gz', sha256: '23f02075b652bb1df64178cfae41b5caf160822e720e2663568f3f5d63bc52c0' },
};
const UV_BYTES = 18e6;
const PYTHON_BYTES = 30e6;

/**
 * Package sets. `downloadBytes` is what the user is told before installing; `unpackedBytes`
 * is what uv's cache grows to (drives the progress bar while uv works).
 */
export const VARIANTS = {
  'win-x64-cuda': {
    lock: 'win-x64-cuda.txt',
    extraIndex: 'https://download.pytorch.org/whl/cu128',
    downloadBytes: 2.88e9,
    unpackedBytes: 4.5e9,
    label: 'NVIDIA GPU acceleration',
  },
  'win-x64-cpu': {
    lock: 'win-x64-cpu.txt',
    extraIndex: 'https://download.pytorch.org/whl/cpu',
    downloadBytes: 0.23e9,
    unpackedBytes: 0.84e9,
    label: 'CPU',
  },
  // Linux: the same torch builds as Windows; the CUDA libraries come as nvidia-* wheels from PyPI (bigger than on Windows)
  'linux-x64-cuda': {
    lock: 'linux-x64-cuda.txt',
    extraIndex: 'https://download.pytorch.org/whl/cu128',
    downloadBytes: 3.6e9,
    unpackedBytes: 7.0e9,
    label: 'NVIDIA GPU acceleration',
  },
  'linux-x64-cpu': {
    lock: 'linux-x64-cpu.txt',
    extraIndex: 'https://download.pytorch.org/whl/cpu',
    downloadBytes: 0.25e9,
    unpackedBytes: 0.95e9,
    label: 'CPU',
  },
  'mac-arm64': { lock: 'mac-arm64.txt', extraIndex: null, downloadBytes: 0.19e9, unpackedBytes: 0.67e9, label: 'Apple silicon GPU' },
  'mac-x64': { lock: 'mac-x64.txt', extraIndex: null, downloadBytes: 0.27e9, unpackedBytes: 0.82e9, label: 'Intel Mac' },
};

/** Model weights: every URL serves the same bytes (checked against `sha256`). */
export const MODEL_FILES = {
  sw: {
    file: 'BS-Roformer-SW.ckpt',
    bytes: 699412152,
    sha256: '24e7d35ee9c64415673d3fd33e06a67cac2c103c5df6267ba1576459c775916e',
    urls: [
      'https://github.com/nomadkaraoke/python-audio-separator/releases/download/model-configs/BS-Roformer-SW.ckpt',
      'https://huggingface.co/Blakus/bs_roformer_sw_6stem/resolve/main/BS-Rofo-SW-Fixed.ckpt',
      'https://huggingface.co/FractalSurfer/BS-RoFormer-SW-6stem/resolve/main/BS-Rofo-SW-Fixed.ckpt',
    ],
  },
  htdemucs_6s: {
    file: '5c90dfd2-34c22ccb.th',
    bytes: 54996327,
    sha256: '34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd',
    urls: ['https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th'],
  },
};

/** CUDA 12.8 builds of torch 2.11 run on compute capability 7.5+ (Turing and newer). */
const MIN_COMPUTE_CAPABILITY = 7.5;
/** Oldest driver of CUDA 12.x minor-version compatibility, per platform. */
const MIN_NVIDIA_DRIVER = process.platform === 'linux' ? 525.6 : 528.33;

export function engineRoot() {
  return process.env.MUSIC_EDITOR_STEM_ENGINE_DIR || path.join(os.homedir(), '.cache', 'music-editor', 'stem-engine');
}

function paths(root = engineRoot()) {
  const win = process.platform === 'win32';
  return {
    root,
    uv: path.join(root, 'uv', win ? 'uv.exe' : 'uv'),
    python: path.join(root, 'python'),
    venv: path.join(root, 'venv'),
    venvPython: path.join(root, 'venv', win ? 'Scripts' : 'bin', win ? 'python.exe' : 'python'),
    cache: path.join(root, 'uv-cache'),
    models: path.join(root, 'models'),
    state: path.join(root, 'engine.json'),
    ffmpeg: path.join(root, 'ffmpeg', win ? 'ffmpeg.exe' : 'ffmpeg'),
  };
}

/** The engine's own ffmpeg (from the imageio-ffmpeg package), or null before it is installed. */
export function engineFfmpeg() {
  const file = paths().ffmpeg;
  return fs.existsSync(file) ? file : null;
}

/**
 * Run a command; resolves { code, stdout, stderr }. `onStderrLine` sees stderr line by line.
 * @param {string} command
 * @param {string[]} args
 * @param {{ env?: NodeJS.ProcessEnv, cwd?: string, signal?: AbortSignal, onStderrLine?: (line: string) => void, timeoutMs?: number }} [options]
 */
function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: options.env || process.env,
      cwd: options.cwd,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let pending = '';
    let timer = null;
    const abort = () => child.kill();
    if (options.signal) {
      if (options.signal.aborted) abort();
      options.signal.addEventListener('abort', abort, { once: true });
    }
    if (options.timeoutMs) timer = setTimeout(abort, options.timeoutMs);
    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      const text = d.toString();
      stderr += text;
      if (!options.onStderrLine) return;
      pending += text;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? '';
      lines.forEach((line) => line && options.onStderrLine(line));
    });
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      reject(error);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      if (pending && options.onStderrLine) options.onStderrLine(pending);
      if (options.signal?.aborted) {
        reject(abortError());
        return;
      }
      resolve({ code, stdout, stderr });
    });
  });
}

function abortError() {
  const error = new Error('Cancelled');
  error.name = 'AbortError';
  return error;
}

/** NVIDIA GPU via nvidia-smi (Windows, Linux), or null. */
export async function detectNvidiaGpu() {
  if (process.platform !== 'win32' && process.platform !== 'linux') return null;
  try {
    const { code, stdout } = await run('nvidia-smi', ['--query-gpu=name,driver_version,compute_cap', '--format=csv,noheader'], {
      timeoutMs: 10000,
    });
    if (code !== 0) return null;
    const [name, driver, computeCap] = stdout.trim().split(/\r?\n/)[0].split(',').map((s) => s.trim());
    return { name, driver: Number.parseFloat(driver), computeCapability: Number.parseFloat(computeCap) };
  } catch {
    return null;
  }
}

/** Apple silicon even when the editor itself runs as x64 under Rosetta. */
async function isAppleSilicon() {
  if (process.arch === 'arm64') return true;
  try {
    const { stdout } = await run('sysctl', ['-n', 'hw.optional.arm64'], { timeoutMs: 5000 });
    return stdout.trim() === '1';
  } catch {
    return false;
  }
}

/**
 * Which package set this computer gets.
 * `noteCode` / `noteParams`: the note as a code for the editor's language (errors.<noteCode>, src/i18n/errors.js).
 * @returns {Promise<{ variant: string|null, gpu: object|null, note: string|null, noteCode?: string, noteParams?: object }>}
 */
export async function pickVariant() {
  // Tests and support: force a package set (e.g. the CPU one on a machine with an NVIDIA GPU).
  const forced = process.env.MUSIC_EDITOR_STEM_ENGINE_VARIANT;
  if (forced && VARIANTS[forced]) return { variant: forced, gpu: null, note: null };
  if ((process.platform === 'win32' || process.platform === 'linux') && process.arch === 'x64') {
    const system = process.platform === 'win32' ? 'win' : 'linux';
    const gpu = await detectNvidiaGpu();
    if (gpu && gpu.computeCapability >= MIN_COMPUTE_CAPABILITY && gpu.driver >= MIN_NVIDIA_DRIVER) {
      return { variant: `${system}-x64-cuda`, gpu, note: null };
    }
    if (gpu && gpu.computeCapability < MIN_COMPUTE_CAPABILITY) {
      return {
        variant: `${system}-x64-cpu`,
        gpu,
        note: `${gpu.name} is too old for GPU separation; the CPU is used.`,
        noteCode: 'stemEngine.gpuTooOld',
        noteParams: { gpu: gpu.name },
      };
    }
    if (gpu) {
      return {
        variant: `${system}-x64-cpu`,
        gpu,
        note: `Update the NVIDIA driver (${gpu.driver} is older than ${MIN_NVIDIA_DRIVER}) to separate on ${gpu.name}; the CPU is used for now.`,
        noteCode: 'stemEngine.oldDriver',
        noteParams: { driver: gpu.driver, minDriver: MIN_NVIDIA_DRIVER, gpu: gpu.name },
      };
    }
    return { variant: `${system}-x64-cpu`, gpu, note: null };
  }
  if (process.platform === 'darwin') {
    return { variant: (await isAppleSilicon()) ? 'mac-arm64' : 'mac-x64', gpu: null, note: null };
  }
  return {
    variant: null,
    gpu: null,
    note: `Stem separation is not available on ${process.platform}-${process.arch}.`,
    noteCode: 'stemEngine.unsupported',
    noteParams: { platform: `${process.platform}-${process.arch}` },
  };
}

async function readState(p) {
  try {
    return JSON.parse(await fsp.readFile(p.state, 'utf8'));
  } catch {
    return null;
  }
}

async function lockDigest(sidecarDir, variant) {
  const text = await fsp.readFile(path.join(sidecarDir, 'locks', VARIANTS[variant].lock));
  return createHash('sha256').update(text).digest('hex');
}

function modelPresent(p, id) {
  try {
    return fs.statSync(path.join(p.models, MODEL_FILES[id].file)).size === MODEL_FILES[id].bytes;
  } catch {
    return false;
  }
}

/**
 * What is installed and what an install would download.
 * @param {string} sidecarDir directory holding demucs_sidecar/ and locks/
 */
export async function engineStatus(sidecarDir) {
  const p = paths();
  let picked = await pickVariant();
  if (!picked.variant) {
    return { supported: false, note: picked.note, noteCode: picked.noteCode, noteParams: picked.noteParams };
  }
  const state = await readState(p);
  // nvidia-smi can fail for a moment (a driver update, a busy GPU): keep the installed CUDA engine (it
  // falls back to the CPU by itself) instead of swapping it for the CPU set, a reinstall of gigabytes.
  if (
    picked.variant?.endsWith('-x64-cpu') &&
    !picked.gpu &&
    !process.env.MUSIC_EDITOR_STEM_ENGINE_VARIANT &&
    state?.variant === picked.variant.replace(/-cpu$/, '-cuda') &&
    fs.existsSync(p.venvPython)
  ) {
    picked = { ...picked, variant: state.variant };
  }
  const packagesReady =
    !!state &&
    state.engineVersion === ENGINE_VERSION &&
    state.variant === picked.variant &&
    state.lockSha256 === (await lockDigest(sidecarDir, picked.variant)) &&
    fs.existsSync(p.venvPython) &&
    fs.existsSync(p.ffmpeg);
  const models = Object.fromEntries(Object.keys(MODEL_FILES).map((id) => [id, modelPresent(p, id)]));
  const variant = VARIANTS[picked.variant];
  let downloadBytes = 0;
  if (!packagesReady) downloadBytes += variant.downloadBytes + PYTHON_BYTES + (fs.existsSync(p.uv) ? 0 : UV_BYTES);
  for (const [id, present] of Object.entries(models)) if (!present) downloadBytes += MODEL_FILES[id].bytes;
  return {
    supported: true,
    ready: packagesReady && Object.values(models).every(Boolean),
    variant: picked.variant,
    variantLabel: variant.label,
    gpu: picked.gpu,
    note: picked.note,
    noteCode: picked.noteCode,
    noteParams: picked.noteParams,
    cudaWorks: state?.cudaWorks ?? null,
    downloadBytes,
    root: p.root,
  };
}

async function downloadOnce(url, dest, sha256, onBytes, signal, fetchImpl = fetch) {
  const partial = `${dest}.part`;
  const response = await fetchImpl(url, { signal, redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const hash = createHash('sha256');
  let received = 0;
  // A file handle, not a write stream: every write answers for itself, so a full disk or a lost drive fails the
  // download here instead of waiting for a 'drain' that never comes (the editor's updater had the same fix).
  let out;
  try {
    out = await fsp.open(partial, 'w');
    for await (const value of response.body) {
      const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      hash.update(chunk);
      received += chunk.length;
      await out.writeFile(chunk);
      onBytes?.(received);
    }
    await out.close();
    out = null;
  } catch (error) {
    await out?.close().catch(() => {});
    await fsp.rm(partial, { force: true });
    throw error;
  }
  const digest = hash.digest('hex');
  if (digest !== sha256) {
    await fsp.rm(partial, { force: true });
    throw new Error(`checksum mismatch (${digest})`);
  }
  await fsp.rename(partial, dest);
}

/** First URL that delivers the expected bytes wins. `fetchImpl` is for the tests. */
export async function downloadVerified(urls, dest, { sha256, onBytes, signal, fetchImpl }) {
  const failures = [];
  for (const url of urls) {
    try {
      await downloadOnce(url, dest, sha256, onBytes, signal, fetchImpl);
      return;
    } catch (error) {
      if (signal?.aborted) throw abortError();
      failures.push(`${url}: ${error.message}`);
    }
  }
  throw codedError(`Could not download ${path.basename(dest)}:\n${failures.join('\n')}`, 'stemEngine.downloadFailed', {
    file: path.basename(dest),
    details: failures.join('\n'),
  });
}

async function directorySize(dir) {
  let total = 0;
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await directorySize(full);
    else {
      try {
        total += (await fsp.stat(full)).size;
      } catch {
        /* file moved while counting */
      }
    }
  }
  return total;
}

async function findFile(dir, name) {
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = await findFile(full, name);
      if (found) return found;
    } else if (entry.name === name) return full;
  }
  return null;
}

async function installUv(p, onBytes, signal) {
  if (fs.existsSync(p.uv)) return;
  const arch = process.platform === 'darwin' && (await isAppleSilicon()) ? 'arm64' : process.arch;
  const asset = UV_ASSETS[`${process.platform}-${arch}`];
  if (!asset) throw codedError(`No uv build for ${process.platform}-${process.arch}`, 'stemEngine.noUvBuild', { platform: `${process.platform}-${process.arch}` });
  const dir = path.dirname(p.uv);
  const staging = path.join(p.root, 'uv-download');
  await fsp.rm(staging, { recursive: true, force: true });
  await fsp.mkdir(staging, { recursive: true });
  const archive = path.join(staging, asset.file);
  await downloadVerified([`https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${asset.file}`], archive, {
    sha256: asset.sha256,
    onBytes,
    signal,
  });
  // bsdtar unpacks both the .zip and the .tar.gz. On Windows call the system one by path:
  // a GNU tar earlier on PATH (Git Bash) reads `C:` as a remote host.
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  const { code, stderr } = await run(tar, ['-xf', archive, '-C', staging], { signal });
  if (code !== 0) throw codedError(`Could not unpack uv: ${stderr.trim()}`, 'stemEngine.uvUnpackFailed', { detail: stderr.trim() });
  const binary = await findFile(staging, path.basename(p.uv));
  if (!binary) throw codedError('uv binary missing from its archive', 'stemEngine.uvMissing');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.copyFile(binary, p.uv);
  if (process.platform !== 'win32') await fsp.chmod(p.uv, 0o755);
  await fsp.rm(staging, { recursive: true, force: true });
}

function uvEnv(p) {
  return {
    ...process.env,
    UV_PYTHON_INSTALL_DIR: p.python,
    UV_CACHE_DIR: p.cache,
    UV_NO_CONFIG: '1',
    UV_PYTHON_PREFERENCE: 'only-managed',
    UV_LINK_MODE: 'copy',
    UV_NO_PROGRESS: '1',
  };
}

/** The venv's imageio-ffmpeg binary under the plain name `ffmpeg`, the name yt-dlp looks for. */
async function linkFfmpeg(p) {
  const site =
    process.platform === 'win32'
      ? path.join(p.venv, 'Lib', 'site-packages')
      : path.join(p.venv, 'lib', `python${PYTHON_VERSION.split('.').slice(0, 2).join('.')}`, 'site-packages');
  const binaries = path.join(site, 'imageio_ffmpeg', 'binaries');
  const name = (await fsp.readdir(binaries)).find((file) => file.startsWith('ffmpeg-'));
  if (!name) throw codedError('ffmpeg is missing from the engine packages', 'stemEngine.ffmpegMissing');
  await fsp.mkdir(path.dirname(p.ffmpeg), { recursive: true });
  await fsp.rm(p.ffmpeg, { force: true });
  try {
    await fsp.link(path.join(binaries, name), p.ffmpeg);
  } catch {
    await fsp.copyFile(path.join(binaries, name), p.ffmpeg);
  }
  if (process.platform !== 'win32') await fsp.chmod(p.ffmpeg, 0o755);
}

async function uv(p, args, signal) {
  const { code, stderr } = await run(p.uv, args, { env: uvEnv(p), signal });
  if (code !== 0) {
    const command = `uv ${args[0]} ${args[1] || ''}`;
    const detail = stderr.trim().split(/\r?\n/).slice(-8).join('\n');
    throw codedError(`${command} failed:\n${detail}`, 'stemEngine.uvFailed', { command, detail });
  }
}

/**
 * Download and set up everything that is missing. Progress reports bytes over the whole install.
 * @param {string} sidecarDir
 * `step` / `params` name the label for the editor's language (stemEngine.install.<step>, src/components/StemSplit.vue).
 * @param {{ onProgress?: (p: { phase: string, label: string, step: string, params?: object, done: number, total: number }) => void, signal?: AbortSignal }} [options]
 */
export async function installEngine(sidecarDir, { onProgress, signal } = {}) {
  const status = await engineStatus(sidecarDir);
  if (!status.supported) throw codedError(status.note, status.noteCode, status.noteParams);
  const p = paths();
  await fsp.mkdir(p.root, { recursive: true });
  const variant = VARIANTS[status.variant];
  const total = Math.max(status.downloadBytes, 1);
  let base = 0;
  const report = (phase, label, done, step, params) => onProgress?.({ phase, label, step, params, done: Math.min(base + done, total), total });

  const state = await readState(p);
  const lockSha256 = await lockDigest(sidecarDir, status.variant);
  const packagesReady =
    state?.engineVersion === ENGINE_VERSION &&
    state?.variant === status.variant &&
    state?.lockSha256 === lockSha256 &&
    fs.existsSync(p.venvPython) &&
    fs.existsSync(p.ffmpeg);

  let cudaWorks = state?.cudaWorks ?? null;
  if (!packagesReady) {
    if (!fs.existsSync(p.uv)) {
      report('uv', 'Downloading the installer', 0, 'installer');
      await installUv(p, (bytes) => report('uv', 'Downloading the installer', bytes, 'installer'), signal);
      base += UV_BYTES;
    }
    report('python', 'Installing Python', 0, 'python');
    // Keep it in our folder: no python3.12.exe in ~/.local/bin, no PEP 514 registry entry (uv does both by default on Windows).
    await uv(p, ['python', 'install', '--no-bin', '--no-registry', PYTHON_VERSION], signal);
    base += PYTHON_BYTES;

    const variantParams = { variant: status.variant };
    report('packages', `Downloading the separation engine (${variant.label})`, 0, 'engine', variantParams);
    await uv(p, ['venv', '--clear', '--python', PYTHON_VERSION, p.venv], signal);
    const syncArgs = ['pip', 'sync', '--python', p.venvPython, '--require-hashes'];
    if (variant.extraIndex) syncArgs.push('--extra-index-url', variant.extraIndex, '--index-strategy', 'unsafe-best-match');
    syncArgs.push(path.join(sidecarDir, 'locks', variant.lock));
    // uv prints no machine-readable progress: the growth of its cache stands in for it.
    let polling = true;
    const poll = setInterval(async () => {
      const size = await directorySize(p.cache);
      if (polling) report('packages', `Downloading the separation engine (${variant.label})`, Math.min(size / variant.unpackedBytes, 0.97) * variant.downloadBytes, 'engine', variantParams);
    }, 1000);
    try {
      await uv(p, syncArgs, signal);
    } finally {
      polling = false;
      clearInterval(poll);
    }
    base += variant.downloadBytes;
    await linkFfmpeg(p);

    report('verify', 'Checking the engine', 0, 'verify');
    const info = await runSidecar(sidecarDir, ['info'], { signal });
    cudaWorks = status.variant.endsWith('-cuda') ? info.device === 'cuda' : null;
    await fsp.writeFile(
      p.state,
      JSON.stringify(
        { engineVersion: ENGINE_VERSION, variant: status.variant, lockSha256, python: PYTHON_VERSION, cudaWorks, device: info, installedAt: new Date().toISOString() },
        null,
        2
      )
    );
    // The venv holds copies (UV_LINK_MODE=copy), so the download cache can go.
    await fsp.rm(p.cache, { recursive: true, force: true });
  }

  await fsp.mkdir(p.models, { recursive: true });
  for (const [id, model] of Object.entries(MODEL_FILES)) {
    if (modelPresent(p, id)) continue;
    const label = id === 'sw' ? 'Downloading the best-quality model' : 'Downloading the fast model';
    const step = id === 'sw' ? 'bestModel' : 'fastModel';
    report('models', label, 0, step);
    await downloadVerified(model.urls, path.join(p.models, model.file), {
      sha256: model.sha256,
      onBytes: (bytes) => report('models', label, bytes, step),
      signal,
    });
    base += model.bytes;
  }
  onProgress?.({ phase: 'done', label: 'Ready', step: 'ready', done: total, total });
  return engineStatus(sidecarDir);
}

/**
 * Run the sidecar in the engine's venv. Resolves the JSON object it prints last.
 * @param {string} sidecarDir
 * @param {string[]} args
 * @param {{ onEvent?: (event: object) => void, signal?: AbortSignal }} [options]
 */
export async function runSidecar(sidecarDir, args, { onEvent, signal } = {}) {
  const p = paths();
  if (!fs.existsSync(p.venvPython)) throw codedError('The stem engine is not installed.', 'stemEngine.notInstalled');
  const env = {
    ...process.env,
    PYTHONPATH: sidecarDir,
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
    // The sidecar sources sit in the app (or the repo): keep them free of __pycache__.
    PYTHONDONTWRITEBYTECODE: '1',
    // Apple GPUs miss a few ops; let torch run those on the CPU instead of failing.
    PYTORCH_ENABLE_MPS_FALLBACK: '1',
  };
  const messages = [];
  const { code, stdout } = await run(p.venvPython, ['-W', 'ignore', '-m', 'demucs_sidecar', ...args], {
    env,
    cwd: os.tmpdir(),
    signal,
    onStderrLine: (line) => {
      if (line.startsWith('STEM_EVENT ')) {
        try {
          onEvent?.(JSON.parse(line.slice('STEM_EVENT '.length)));
        } catch {
          /* malformed event line: ignore */
        }
      } else {
        messages.push(line);
      }
    },
  });
  if (code !== 0) {
    // Windows' access violation (0xC0000005): torch or CUDA crashed without a word, mostly when the
    // computer runs out of memory. The editor's error dialog then suggests freeing memory.
    const crashed = code === 0xc0000005 || code === -1073741819;
    const fallback = crashed ? 'stem engine crashed (0xC0000005, often out of memory)' : `stem engine exited with code ${code}`;
    const told = messages.filter((line) => line.startsWith('stem-engine:')).join('\n') || messages.slice(-6).join('\n');
    // The engine's own words stay as they are (a tool's output); only our fallback has a code.
    if (told) throw new Error(told);
    throw crashed ? codedError(fallback, 'stemEngine.crashed') : codedError(fallback, 'stemEngine.exited', { code });
  }
  const last = stdout.trim().split(/\r?\n/).pop();
  return JSON.parse(last);
}

function modelArgs(input, outDir, ffmpeg) {
  return [input, '-o', outDir, '--models-dir', paths().models, '--ffmpeg', ffmpeg || engineFfmpeg() || 'ffmpeg'];
}

/** Time both models on one window of the song; see demucs_sidecar/cli.py `probe`. */
export function probeSong(sidecarDir, { input, outDir, ffmpeg, onEvent, signal }) {
  return runSidecar(sidecarDir, ['probe', ...modelArgs(input, outDir, ffmpeg)], { onEvent, signal });
}

/**
 * Split a song into six MP3 stems; resolves the manifest (stems: name -> path). `moves` { guitar: 'bass' }:
 * stems the song does not have, added to another stem instead of getting a file (src/stemEngine/stemMoves.js).
 */
export function separateSong(sidecarDir, { input, outDir, model, moves = {}, ffmpeg, onEvent, signal }) {
  const moveArgs = Object.entries(moves).flatMap(([source, target]) => ['--move', `${source}=${target}`]);
  return runSidecar(sidecarDir, ['separate', ...modelArgs(input, outDir, ffmpeg), '--model', model, ...moveArgs], { onEvent, signal });
}

/**
 * Split a guitar stem into one MP3 per guitar part, from the parts' notes (demucs_sidecar/guitar_parts.py).
 * Resolves the manifest: tracks [{ name, file }], partTracks (per part: track indices), remainder
 * { mode: track | other | shared, file? }, other (the Other stem with the remainder mixed in, or null).
 * @param {string} sidecarDir
 * @param {{ input: string, outDir: string, parts: { name: string, notes: object[] }[], maxTracks: number,
 *   other?: string, ffmpeg?: string, onEvent?: (event: object) => void, signal?: AbortSignal }} params
 */
export async function splitGuitars(sidecarDir, { input, outDir, parts, maxTracks, other, ffmpeg, onEvent, signal }) {
  await fsp.mkdir(outDir, { recursive: true });
  const partsFile = path.join(outDir, 'parts.json');
  await fsp.writeFile(partsFile, JSON.stringify(parts));
  const args = ['guitar-split', input, '-o', outDir, '--parts', partsFile, '--max-tracks', String(maxTracks), '--ffmpeg', ffmpeg || engineFfmpeg() || 'ffmpeg'];
  if (other) args.push('--other', other);
  return runSidecar(sidecarDir, args, { onEvent, signal });
}

/**
 * Audio files → Ogg Vorbis as the editor saves stems (src/utils/stemEncoding.js: quality 6, 48 kHz), several at once.
 * With the engine's own ffmpeg: the one in the installers has no Vorbis encoder.
 *
 * @param {{ input: string, output: string }[]} files
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function encodeVorbis(files, { signal } = {}) {
  const ffmpeg = engineFfmpeg();
  if (!ffmpeg) throw new Error('The stem engine has no ffmpeg');
  const queue = [...files];
  const work = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      signal?.throwIfAborted();
      const args = ['-v', 'error', '-nostdin', '-y', '-i', file.input, '-vn', '-c:a', 'libvorbis', '-q:a', '6', '-ar', '48000', '-f', 'ogg', file.output];
      const { code, stderr } = await run(ffmpeg, args, { signal });
      signal?.throwIfAborted();
      if (code !== 0) throw new Error(`ffmpeg could not write ${file.output}: ${stderr.trim()}`);
    }
  };
  const atOnce = Math.min(files.length, Math.max(1, Math.floor(os.availableParallelism() / 2)));
  await Promise.all(Array.from({ length: atOnce }, work));
}
