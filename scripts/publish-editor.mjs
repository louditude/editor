/**
 * Publishes the editor in one go (docs/architecture/updates.md § Publishing):
 * the Full app pack every installed shell updates itself from, the Windows installer (built
 * here) and the universal Mac DMG (built on MacBook Pro 2019), and the Full download page go to
 * the Full edition's own host (Bunny, game ADR 0117), with the Linux deb (built in the `lt-build` WSL distro by the
 * game repo's tools/linux-build/build.sh, game ADR 0119); the Light web editor goes to
 * editor.louditude.com on the VPS. The pack manifest is signed with the pack key.
 *
 *   npm run publish:editor -- --notes "What changed"     next patch version, channel full
 *   … --minor | --version 0.3.0                          another version
 *   … --channel test [--no-mac] [--no-linux]             test channel (no commit, tag or Light)
 *   … --rollback 0.2.0                                   full channel back to a published version, Light back one publish
 *   … --rollback-light                                   only Light back one publish
 *   … --light-only                                       only the Light web editor (no pack, installers, Mac)
 *   … --init-keys                                        once: make the signing keys
 *
 * Channel full needs a clean music-editor tree; it bumps the version, commits it
 * ("Editor X: notes") and tags editor-vX. Nothing is pushed. A full release is posted to the
 * game's Discord when ~/.louditude/discord-webhooks.json has a webhook (a failed post only warns).
 * --light-only also needs a clean tree and commits and tags the same way; it posts nothing.
 * Needs: ssh aliases `mac2019` and `louditude`, keys in ~/.louditude/keys/, the Bunny zone password in
 * ~/.louditude/bunny-full.json (scripts/bunny-storage.mjs).
 */
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { BUNNY_FILE, bunnyConfig, eachLimit, list as bunnyList, put as bunnyPut, putFile as bunnyPutFile, readText as bunnyRead, remove as bunnyRemove } from './bunny-storage.mjs';
import { assertLightIsClean } from './check-light-bundle.mjs';
import { BANNED_IN_RELEASE_TEXT, LIGHT_URL, PACKS, landingPath, renderLanding } from './landing-page.mjs';
import { listPack, makePack, packDir } from './make-pack.mjs';
import { root } from './pack-files.mjs';

const require = createRequire(import.meta.url);
const core = require('../shell/updater-core.cjs');
const { PUBLIC_KEYS } = require('../shell/keys.cjs');

/** The oldest shell (shell/main.cjs SHELL_VERSION) this pack runs on. Raise it with the shell. 2 = mirrors. */
const MIN_SHELL = 2;
/**
 * On the Full host the app packs are under PACKS ('editor'): `files/<sha256>`, `<channel>/manifest.json`,
 * `<channel>/history/<version>.json`, `installers/Louditude-Editor-<version>-…`; the shell's mirror addresses
 * end in that folder. The download page is at the root (landing-page.mjs).
 * History manifests kept per channel; their blobs and installers stay too, so they can be rolled back to.
 */
const KEEP_HISTORY = 3;
const MAC_HOST = 'mac2019';
const MAC_DIR = 'net-test/editor-publish';
const MAC_PATH = '$HOME/net-test/tools/node-v22.20.0-darwin-x64/bin:/usr/bin:/bin:/usr/sbin:/sbin';
const VPS_HOST = 'louditude';
const LINUX_DISTRO = 'lt-build';
const KEYS_DIR = path.join(os.homedir(), '.louditude', 'keys');
const PRIMARY_KEY = path.join(KEYS_DIR, 'editor-pack-ed25519.pem');
const BACKUP_KEY = path.join(KEYS_DIR, 'editor-pack-backup-ed25519.pem');
const stage = path.join(root, '.pack');
const tarExe = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

function fail(message) {
  console.error(`\npublish-editor: ${message}`);
  process.exit(1);
}

/** The import's refusal of the game's own archives (game ADR 0114) is switched off for the owner's local builds
 *  (game T-452): no release goes out while it is. */
function assertGameArchiveCheckOn() {
  const text = fs.readFileSync(path.join(root, 'src', 'psarc', 'game-archives.js'), 'utf8');
  if (!/export const GAME_ARCHIVE_CHECK = true;/.test(text)) {
    fail('src/psarc/game-archives.js has GAME_ARCHIVE_CHECK off: turn it back on before a release (game T-452, ADR 0114)');
  }
}

function step(message) {
  console.log(`\n▶ ${message}`);
}

function run(command, args, options = {}) {
  execFileSync(command, args, { cwd: root, stdio: 'inherit', ...options });
}

function capture(command, args, options = {}) {
  return execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();
}

/** Runs a command with its output in `logFile` (piped: Windows OpenSSH fails on a file handle). */
function runAsync(command, args, { logFile, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], ...options });
    const log = fs.createWriteStream(logFile, { flags: 'a' });
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    child.on('error', reject);
    child.on('close', (code) => {
      log.end();
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(command)} ${args[0]} exited with ${code} (see ${path.relative(root, logFile)})`));
    });
  });
}

const node = (script, args, options) => run(process.execPath, [path.join(root, script), ...args], options);
const git = (...args) => capture('git', ['-C', root, ...args]);

function parseArgs(argv) {
  const args = { channel: 'full', mac: true, linux: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) fail(`${arg} needs a value`);
      return argv[++i];
    };
    if (arg === '--notes') args.notes = value();
    else if (arg === '--minor') args.minor = true;
    else if (arg === '--version') args.version = value();
    else if (arg === '--channel') args.channel = value();
    else if (arg === '--no-mac') args.mac = false;
    else if (arg === '--no-linux') args.linux = false;
    else if (arg === '--rollback') args.rollback = value();
    else if (arg === '--rollback-light') args.rollbackLight = true;
    else if (arg === '--init-keys') args.initKeys = true;
    else if (arg === '--light-only') args.lightOnly = true;
    else fail(`unknown option ${arg}`);
  }
  if (args.lightOnly && (args.channel !== 'full' || args.rollback)) fail('--light-only goes with neither --channel nor --rollback');
  if (!['full', 'test'].includes(args.channel)) fail('--channel is full or test');
  if (!args.mac && args.channel !== 'test') fail('a full publish needs MacBook Pro 2019 (--no-mac only with --channel test)');
  if (!args.linux && args.channel !== 'test') fail('a full publish builds the Linux deb (--no-linux only with --channel test)');
  return args;
}

// ── Keys ────────────────────────────────────────────────────────────────────

function initKeys() {
  if (fs.existsSync(PRIMARY_KEY) || fs.existsSync(BACKUP_KEY)) fail(`keys already exist in ${KEYS_DIR}`);
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  const publics = [];
  for (const file of [PRIMARY_KEY, BACKUP_KEY]) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    publics.push(publicKey.export({ type: 'spki', format: 'pem' }).trim());
  }
  const keysFile = path.join(root, 'shell', 'keys.cjs');
  fs.writeFileSync(
    keysFile,
    `'use strict'\n\n` +
      `// Public halves of the editor pack signing keys (scripts/publish-editor.mjs --init-keys).\n` +
      `// Private halves: ~/.louditude/keys/ on the owner's PC; first = primary, second = backup.\n` +
      `// A shell trusts a manifest signed by either. Docs: docs/architecture/updates.md § Keys.\n` +
      `exports.PUBLIC_KEYS = ${JSON.stringify(publics, null, 2)}\n`,
  );
  console.log(`Keys written to ${KEYS_DIR} and ${path.relative(root, keysFile)}. Back up ${KEYS_DIR} somewhere off this PC.`);
}

function signingKey() {
  const file = fs.existsSync(PRIMARY_KEY) ? PRIMARY_KEY : BACKUP_KEY;
  if (!fs.existsSync(file)) fail(`no signing key in ${KEYS_DIR} (run with --init-keys once)`);
  return fs.readFileSync(file, 'utf8');
}

// ── Versions ────────────────────────────────────────────────────────────────

const readPkg = () => JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!m) fail(`version ${v} is not X.Y.Z`);
  return m.slice(1).map(Number);
}

function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

function bump(v, minor) {
  const [major, min, patch] = parseVersion(v);
  return minor ? `${major}.${min + 1}.0` : `${major}.${min}.${patch + 1}`;
}

function checkSsh(host, message) {
  try {
    capture('ssh', ['-o', 'ConnectTimeout=6', '-o', 'BatchMode=yes', host, 'true']);
  } catch {
    fail(message);
  }
}

// ── Full host (Bunny) ───────────────────────────────────────────────────────

function bunny() {
  const cfg = bunnyConfig();
  if (!cfg) fail(`no Bunny credentials in ${BUNNY_FILE} (docs/architecture/updates.md § Host)`);
  return cfg;
}

/** A channel's manifest straight from storage (not through the CDN cache), checked; null when there is none. */
async function publishedManifest(cfg, channel) {
  const text = await bunnyRead(cfg, `${PACKS}/${channel}/manifest.json`);
  return text === null ? null : core.parseManifest(text, PUBLIC_KEYS, channel);
}

const landingUrl = (cfg, channel = 'full') => `${cfg.cdnUrl}/${landingPath(channel)}`;

/** Sizes of the installers on the host, by file name. */
async function installerSizes(cfg) {
  const sizes = {};
  for (const object of await bunnyList(cfg, `${PACKS}/installers`)) if (!object.IsDirectory) sizes[object.ObjectName] = object.Length;
  return sizes;
}

/** The page and its assets (landing/assets/ → assets/). */
async function uploadLanding(cfg, body) {
  const html = renderLanding(body, await installerSizes(cfg));
  const assets = path.join(root, 'landing', 'assets');
  for (const name of fs.readdirSync(assets)) await bunnyPutFile(cfg, `assets/${name}`, path.join(assets, name));
  await bunnyPut(cfg, landingPath(body.channel), html);
}

/**
 * Keeps per channel the current manifest and the KEEP_HISTORY newest history manifests, the blobs and
 * installers those use; removes the rest. Gives up (removes nothing) if a kept manifest cannot be read.
 */
async function pruneHost(cfg) {
  const kept = [];
  for (const channel of ['full', 'test']) {
    const current = await bunnyRead(cfg, `${PACKS}/${channel}/manifest.json`);
    if (current !== null) kept.push(current);
    const history = (await bunnyList(cfg, `${PACKS}/${channel}/history`))
      .filter((object) => !object.IsDirectory)
      .sort((a, b) => String(b.LastChanged).localeCompare(String(a.LastChanged)));
    for (const entry of history.slice(0, KEEP_HISTORY)) {
      const text = await bunnyRead(cfg, `${PACKS}/${channel}/history/${entry.ObjectName}`);
      if (text === null) return console.warn(`prune skipped: ${channel}/history/${entry.ObjectName} could not be read`);
      kept.push(text);
    }
    for (const entry of history.slice(KEEP_HISTORY)) await bunnyRemove(cfg, `${PACKS}/${channel}/history/${entry.ObjectName}`);
  }
  if (!kept.length) return;
  const blobs = new Set();
  const installers = new Set();
  for (const text of kept) {
    const body = JSON.parse(JSON.parse(text).body);
    for (const file of body.files) blobs.add(file.sha256);
    for (const link of Object.values(body.installers || {})) installers.add(path.posix.basename(link));
  }
  const unused = (objects, keep) => objects.filter((object) => !object.IsDirectory && !keep.has(object.ObjectName)).map((object) => object.ObjectName);
  const oldBlobs = unused(await bunnyList(cfg, `${PACKS}/files`), blobs);
  const oldInstallers = unused(await bunnyList(cfg, `${PACKS}/installers`), installers);
  await eachLimit(oldBlobs, 8, (name) => bunnyRemove(cfg, `${PACKS}/files/${name}`));
  for (const name of oldInstallers) await bunnyRemove(cfg, `${PACKS}/installers/${name}`);
  console.log(`host: ${blobs.size} blobs in use, ${oldBlobs.length} removed; ${oldInstallers.length} old installer(s) removed`);
}

/** Storage must hold the new manifest; the CDN should serve it too (its cache is set by the pull zone's Edge Rules). */
async function verifyPublished(cfg, channel, serial, installers) {
  const body = await publishedManifest(cfg, channel);
  if (!body || body.serial !== serial) fail(`the Full host does not hold the new ${channel} manifest`);
  const cdnUrl = `${cfg.cdnUrl}/${PACKS}/${channel}/manifest.json`;
  try {
    const response = await fetch(`${cdnUrl}?t=${Date.now()}`, { cache: 'no-store' });
    const served = response.ok ? core.parseManifest(await response.text(), PUBLIC_KEYS, channel) : null;
    if (!served || served.serial !== serial) {
      console.warn(`warning: ${cdnUrl} still serves ${served ? served.version : `HTTP ${response.status}`}; installed editors see the new version once the CDN cache lets go (Edge Rules: docs/architecture/updates.md § Host).`);
    }
  } catch (error) {
    console.warn(`warning: ${cdnUrl}: ${error.message}`);
  }
  for (const [url, file] of installers) {
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    const size = Number(response.headers.get('content-length'));
    if (!response.ok || size !== fs.statSync(file).size) fail(`${url}: HTTP ${response.status}, ${size} bytes`);
  }
}

// ── Builds ──────────────────────────────────────────────────────────────────

/** A production build (a custom mode such as `full` would otherwise build in development mode). */
function vueBuild(version, args, env = {}) {
  node('node_modules/@vue/cli-service/bin/vue-cli-service.js', ['build', ...args], {
    env: { ...process.env, NODE_ENV: 'production', EDITOR_VERSION: version, ...env },
  });
}

function builderArgs(version) {
  return ['--publish', 'never', `-c.extraMetadata.version=${version}`];
}

async function buildWindows(version) {
  const out = path.join(stage, 'win');
  fs.rmSync(out, { recursive: true, force: true });
  await runAsync(process.execPath, [path.join(root, 'node_modules', 'electron-builder', 'cli.js'), '--win', 'nsis', ...builderArgs(version), `-c.directories.output=${out}`], {
    logFile: path.join(stage, 'win.log'),
  });
  const exe = path.join(out, `Louditude-Editor-${version}-win-x64.exe`);
  if (!fs.existsSync(exe)) throw new Error(`Windows installer missing: ${exe}`);
  checkAsar(path.join(out, 'win-unpacked', 'resources', 'app.asar'));
  if (!fs.existsSync(path.join(out, 'win-unpacked', 'resources', 'ffmpeg', 'ffmpeg.exe'))) {
    throw new Error('no bundled FFmpeg in the Windows build (third-party/ffmpeg/build-ffmpeg.sh)');
  }
  return exe;
}

/** The shell's asar holds the loader only; the editor is in resources/app-pack. */
function checkAsar(file) {
  const asar = require('@electron/asar');
  const entries = asar.listPackage(file);
  if (entries.some((entry) => entry.includes('node_modules'))) throw new Error(`${file} contains node_modules`);
  if (fs.statSync(file).size > 1024 * 1024) throw new Error(`${file} is over 1 MB`);
}

/** `C:\a\b` → `/mnt/c/a/b` for WSL. */
const wslPath = (file) => `/mnt/${file[0].toLowerCase()}${file.slice(2).replace(/\\/g, '/')}`;

/**
 * The Linux deb (game ADR 0119), built in the `lt-build` WSL distro from the staged app pack by the game repo's
 * tools/linux-build/build.sh `editor-publish`. Only the deb: the AppImage needs --no-sandbox on Ubuntu 23.10+.
 */
async function buildLinux(version) {
  const script = path.join(root, '..', 'tools', 'linux-build', 'build.sh');
  if (!fs.existsSync(script)) throw new Error(`no ${script} (the game repo's Linux build)`);
  await runAsync('wsl.exe', ['-d', LINUX_DISTRO, '-u', 'root', '--', 'bash', wslPath(script), 'editor-publish', version], {
    logFile: path.join(stage, 'linux.log'),
  });
  const deb = path.join(stage, 'linux', `Louditude-Editor-${version}-linux-amd64.deb`);
  if (!fs.existsSync(deb)) throw new Error(`Linux installer missing: ${deb}`);
  return deb;
}

async function buildMac(version) {
  const log = path.join(stage, 'mac.log');
  const files = [
    'package.json',
    'package-lock.json',
    'scripts/pack-mac.mjs',
    'scripts/after-pack.cjs',
    'build/icon.icns',
    'third-party/ffmpeg/darwin-universal/ffmpeg',
    ...fs.readdirSync(path.join(root, 'shell')).map((name) => `shell/${name}`),
    '.pack/app-pack',
  ];
  const list = path.join(stage, 'mac-files.txt');
  const tar = path.join(stage, 'mac-src.tar');
  fs.writeFileSync(list, `${files.join('\n')}\n`);
  run(tarExe, ['-cf', tar, '-C', root, '-T', list]);
  const ssh = (command) => runAsync('ssh', [MAC_HOST, command], { logFile: log });
  await ssh(`mkdir -p ~/${MAC_DIR} && cd ~/${MAC_DIR} && find . -mindepth 1 -maxdepth 1 ! -name node_modules ! -name .lock-sha -exec rm -rf {} +`);
  await runAsync('scp', ['-q', tar, `${MAC_HOST}:${MAC_DIR}.tar`], { logFile: log });
  await ssh(
    [
      `cd ~/${MAC_DIR}`,
      `tar xf ../editor-publish.tar`,
      `rm ../editor-publish.tar`,
      `export PATH=${MAC_PATH}`,
      `LOCK=$(shasum -a 256 package-lock.json | cut -d' ' -f1)`,
      `if [ ! -d node_modules ] || [ "$(cat .lock-sha 2>/dev/null)" != "$LOCK" ]; then npm ci --ignore-scripts --no-audit --no-fund && echo "$LOCK" > .lock-sha; fi`,
      `EDITOR_VERSION=${version} caffeinate -i node scripts/pack-mac.mjs`,
    ].join(' && '),
  );
  const name = `Louditude-Editor-${version}-universal.dmg`;
  const out = path.join(stage, 'mac');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  await runAsync('scp', ['-q', `${MAC_HOST}:${MAC_DIR}/release/mac/${name}`, out], { logFile: log });
  // The Mac is short on disk: keep node_modules (next npm ci is skipped), drop the build.
  await ssh(`rm -rf ~/${MAC_DIR}/release`);
  return path.join(out, name);
}

// ── Light (VPS) ─────────────────────────────────────────────────────────────

/** Runs scripts/server/install-editor.sh on the VPS: `light` with .pack/light uploaded, or `light-rollback`. */
function lightOnServer(action, version) {
  const uploadDir = path.join(stage, 'upload');
  fs.rmSync(uploadDir, { recursive: true, force: true });
  fs.mkdirSync(uploadDir, { recursive: true });
  if (action === 'light') fs.cpSync(path.join(stage, 'light'), path.join(uploadDir, 'light'), { recursive: true });
  fs.copyFileSync(path.join(root, 'scripts', 'server', 'install-editor.sh'), path.join(uploadDir, 'install-editor.sh'));
  const tar = path.join(stage, 'upload.tar');
  run(tarExe, ['-cf', tar, '-C', uploadDir, '.']);
  console.log(`uploading ${(fs.statSync(tar).size / 1048576).toFixed(0)} MB…`);
  run('scp', ['-q', tar, `${VPS_HOST}:/tmp/louditude-editor.tar`]);
  run('ssh', [
    VPS_HOST,
    [
      'rm -rf /tmp/louditude-editor',
      'mkdir -p /tmp/louditude-editor',
      'tar xf /tmp/louditude-editor.tar -C /tmp/louditude-editor',
      'rm /tmp/louditude-editor.tar',
      "sed -i 's/\\r$//' /tmp/louditude-editor/install-editor.sh",
      `sudo bash /tmp/louditude-editor/install-editor.sh ${action} ${version}`,
    ].join(' && '),
  ]);
  fs.rmSync(uploadDir, { recursive: true, force: true });
  fs.rmSync(tar, { force: true });
}

/** The Light build names its scripts by content hash: find app.<hash>.js in index.html. */
async function verifyLight(version) {
  const index = await (await fetch(`${LIGHT_URL}/?t=${Date.now()}`, { cache: 'no-store' })).text();
  const app = /src="(\/js\/app[^"]*\.js)"/.exec(index);
  const script = app ? await (await fetch(`${LIGHT_URL}${app[1]}`, { cache: 'no-store' })).text() : '';
  if (!script.includes(`"${version}"`) && !script.includes(`\\"${version}\\"`)) fail(`${LIGHT_URL} does not serve ${version}`);
}

// ── Discord ─────────────────────────────────────────────────────────────────

/**
 * Posts a full-channel release to the game's Discord server (game repo Docs/Workflows/Release.md § Discord).
 * Webhook from ~/.louditude/discord-webhooks.json ("editor", else "builds"); none = no post. Never throws.
 */
async function postToDiscord(version, notes, downloadPage) {
  let url;
  try {
    const hooks = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.louditude', 'discord-webhooks.json'), 'utf8'));
    url = hooks.editor || hooks.builds;
  } catch {
    // no webhooks file: nothing to post to
  }
  if (!url) return;
  const message = {
    allowed_mentions: { parse: [] },
    embeds: [{
      title: `Louditude Music Editor ${version}`,
      url: downloadPage,
      description: notes.slice(0, 3500),
      color: 0xfd6f00, // the site's accent
      fields: [{ name: 'Download', value: `[Windows, macOS and Linux](${downloadPage}) · [Light, in the browser](${LIGHT_URL})` }],
      footer: { text: 'Installed editors update at their next start.' },
      timestamp: new Date().toISOString(),
    }],
  };
  try {
    const response = await fetch(`${url}?wait=true`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'LouditudeRelease/1.0' },
      body: JSON.stringify(message),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} ${await response.text()}`);
    console.log('Posted to Discord.');
    return (await response.json()).id;
  } catch (error) {
    console.warn(`Discord post failed, the release is fine: ${error.message}`);
  }
}

// ── Publish / rollback ──────────────────────────────────────────────────────

/**
 * --light-only: the Light web editor alone (game ADR 0117). Same version rule, tests, commit and tag as a full
 * publish, so every live build has its tag; no app pack, installers, Mac build or Discord post.
 */
async function publishLight(args) {
  if (!args.notes) fail('--notes "what changed" is required (the commit message of the release)');

  step('Preflight');
  checkSsh(VPS_HOST, 'the VPS (ssh louditude) is not reachable.');
  const dirty = git('status', '--porcelain');
  if (dirty) fail(`music-editor has uncommitted changes; commit them first:\n${dirty}`);
  const pkg = readPkg();
  const version = args.version || bump(pkg.version, args.minor);
  const tag = `editor-v${version}`;
  const retry = version === pkg.version && git('tag', '--list', tag) === tag && git('rev-list', '-n', '1', tag) === git('rev-parse', 'HEAD');
  if (!retry && git('tag', '--list', tag)) fail(`tag ${tag} exists already`);
  if (!retry && compareVersions(version, pkg.version) <= 0) fail(`${version} is not newer than ${pkg.version}`);
  console.log(`Light ${version}`);

  const previousPkg = fs.readFileSync(path.join(root, 'package.json'));
  const previousLock = fs.readFileSync(path.join(root, 'package-lock.json'));
  try {
    if (!retry) {
      run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['version', version, '--no-git-tag-version', '--allow-same-version'], {
        shell: process.platform === 'win32',
      });
    }
    step('Tests');
    node('node_modules/@vue/cli-service/bin/vue-cli-service.js', ['lint', '--no-fix']);
    for (const test of ['tests/stem-apply.js', 'tests/project-store-clear.js', 'tests/lyrics.js']) {
      run(process.execPath, ['--import', './tests/alias-register.mjs', test]);
    }
    step('Light build');
    vueBuild(version, ['--dest', '.pack/light'], { EDITOR_PUBLIC_PATH: '/' });
    assertLightIsClean(path.join(root, '.pack', 'light'));
  } catch (error) {
    if (!retry) {
      fs.writeFileSync(path.join(root, 'package.json'), previousPkg);
      fs.writeFileSync(path.join(root, 'package-lock.json'), previousLock);
    }
    fail(`${error.message}${retry ? '' : ' (version bump undone)'}`);
  }

  if (!retry) {
    step(`Commit and tag ${tag}`);
    capture('git', ['-C', root, 'add', 'package.json', 'package-lock.json']);
    capture('git', ['-C', root, 'commit', '-m', `Editor ${version} (Light only): ${args.notes}`]);
    capture('git', ['-C', root, 'tag', tag]);
  }

  step('Upload');
  lightOnServer('light', version);

  step('Check');
  await verifyLight(version);
  console.log(`\nPublished Light ${version}: ${LIGHT_URL}\nNot pushed: git -C music-editor push && git -C music-editor push --tags when wanted.`);
}

async function publish(args) {
  const { channel } = args;
  const key = signingKey();
  if (!args.notes) fail('--notes "what changed" is required (shown in the update window and on the download page)');
  const banned = BANNED_IN_RELEASE_TEXT.exec(args.notes);
  if (banned) fail(`the notes name "${banned[1]}": release texts say "CDLC and tabs" (game ADR 0117)`);

  step('Preflight');
  assertGameArchiveCheckOn();
  const cfg = bunny();
  if (args.mac) checkSsh(MAC_HOST, 'MacBook Pro 2019 is not reachable over SSH: wake it up (lid open, on the home Wi-Fi) and run again.');
  if (channel === 'full') checkSsh(VPS_HOST, 'the VPS (ssh louditude) is not reachable.');
  if (args.linux) {
    try {
      capture('wsl.exe', ['-d', LINUX_DISTRO, '-u', 'root', '--', 'true']);
    } catch {
      fail(`the WSL distro ${LINUX_DISTRO} does not start (game repo tools/linux-build/setup-wsl.sh)`);
    }
  }
  const dirty = git('status', '--porcelain');
  const published = await publishedManifest(cfg, 'full');
  const pkg = readPkg();
  const serial = Math.floor(Date.now() / 1000);

  let version;
  let retry = false;
  if (channel === 'full') {
    if (dirty) fail(`music-editor has uncommitted changes; commit them first:\n${dirty}`);
    version = args.version || bump(pkg.version, args.minor);
    const tag = `editor-v${version}`;
    retry = version === pkg.version && git('tag', '--list', tag) === tag && git('rev-list', '-n', '1', tag) === git('rev-parse', 'HEAD');
    if (published && compareVersions(version, published.version) <= 0) fail(`${version} is not newer than the published ${published.version}`);
    if (!retry && git('tag', '--list', tag)) fail(`tag ${tag} exists already`);
  } else {
    version = `${args.version || pkg.version}-test.${serial}`;
  }
  console.log(`${channel} ${version} (serial ${serial}); published full: ${published ? published.version : 'none'}`);

  const previousPkg = fs.readFileSync(path.join(root, 'package.json'));
  const previousLock = fs.readFileSync(path.join(root, 'package-lock.json'));
  const bumped = channel === 'full' && !retry;
  try {
    if (bumped) {
      run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['version', version, '--no-git-tag-version', '--allow-same-version'], {
        shell: process.platform === 'win32',
      });
    }

    step('Tests');
    node('node_modules/@vue/cli-service/bin/vue-cli-service.js', ['lint', '--no-fix']);
    node('scripts/test-updater.mjs', []);
    for (const test of ['tests/stem-apply.js', 'tests/project-store-clear.js', 'tests/lyrics.js']) {
      run(process.execPath, ['--import', './tests/alias-register.mjs', test]);
    }

    step('Full build and app pack');
    vueBuild(version, ['--mode', 'full']);
    makePack(version);

    step('Light build');
    if (channel === 'full') {
      vueBuild(version, ['--dest', '.pack/light'], { EDITOR_PUBLIC_PATH: '/' });
      // The public web editor carries no PSARC / SNG code (game ADR 0114) and names no other product (ADR 0117).
      assertLightIsClean(path.join(root, '.pack', 'light'));
    }
  } catch (error) {
    if (bumped) {
      fs.writeFileSync(path.join(root, 'package.json'), previousPkg);
      fs.writeFileSync(path.join(root, 'package-lock.json'), previousLock);
    }
    fail(`${error.message}${bumped ? ' (version bump undone)' : ''}`);
  }

  let commit = git('rev-parse', 'HEAD');
  if (channel === 'full') {
    if (bumped) {
      step(`Commit and tag editor-v${version}`);
      capture('git', ['-C', root, 'add', 'package.json', 'package-lock.json']);
      capture('git', ['-C', root, 'commit', '-m', `Editor ${version}: ${args.notes}`]);
      capture('git', ['-C', root, 'tag', `editor-v${version}`]);
      commit = git('rev-parse', 'HEAD');
    }
  } else if (dirty) {
    commit += '-dirty';
  }

  const exeName = `Louditude-Editor-${version}-win-x64.exe`;
  const dmgName = `Louditude-Editor-${version}-universal.dmg`;
  const debName = `Louditude-Editor-${version}-linux-amd64.deb`;
  const body = {
    format: core.FORMAT,
    product: core.PRODUCT,
    channel,
    version,
    serial,
    minShell: MIN_SHELL,
    notes: args.notes,
    commit,
    created: new Date().toISOString(),
    files: listPack(packDir),
    // Relative to the mirror the manifest came from (shell 2 resolves them), so they move with the files.
    installers: {
      win: `installers/${exeName}`,
      ...(args.mac ? { mac: `installers/${dmgName}` } : {}),
      ...(args.linux ? { linux: `installers/${debName}` } : {}),
    },
  };
  const text = core.signManifest(body, key);
  core.parseManifest(text, PUBLIC_KEYS, channel);
  fs.writeFileSync(path.join(packDir, core.PACK_FILE), text);
  renderLanding(body, {}); // the page's word check before hours of building

  step(`Installers: Windows here${args.mac ? ', Mac on MacBook Pro 2019 (log: .pack/mac.log)' : ''}${args.linux ? `, Linux in WSL ${LINUX_DISTRO} (log: .pack/linux.log)` : ''}`);
  for (const log of ['mac.log', 'win.log', 'linux.log']) fs.rmSync(path.join(stage, log), { force: true });
  let exe;
  let dmg;
  let deb;
  try {
    [exe, dmg, deb] = await Promise.all([
      buildWindows(version),
      args.mac ? buildMac(version) : Promise.resolve(null),
      args.linux ? buildLinux(version) : Promise.resolve(null),
    ]);
  } catch (error) {
    fail(`${error.message}\nLogs: .pack/win.log, .pack/mac.log, .pack/linux.log.${channel === 'full' ? ` Commit and tag editor-v${version} stay; run again with --version ${version} to retry.` : ''}`);
  }

  // Blobs, installers and history first, the manifest last: an editor that sees the manifest finds everything.
  step(`Upload to the Full host (${cfg.cdnUrl})`);
  const have = new Set((await bunnyList(cfg, `${PACKS}/files`)).map((object) => object.ObjectName));
  const blobs = [...new Map(body.files.filter((file) => !have.has(file.sha256)).map((file) => [file.sha256, file])).values()];
  console.log(`${body.files.length} pack files, ${blobs.length} new (${(blobs.reduce((sum, file) => sum + file.size, 0) / 1048576).toFixed(1)} MB)`);
  await eachLimit(blobs, 6, (file) => bunnyPutFile(cfg, `${PACKS}/files/${file.sha256}`, path.join(packDir, file.path)));
  const installers = [[exe, exeName], ...(dmg ? [[dmg, dmgName]] : []), ...(deb ? [[deb, debName]] : [])];
  for (const [file, name] of installers) {
    console.log(`uploading ${name} (${(fs.statSync(file).size / 1048576).toFixed(0)} MB)…`);
    await bunnyPutFile(cfg, `${PACKS}/installers/${name}`, file);
  }
  await bunnyPut(cfg, `${PACKS}/${channel}/history/${version}.json`, text);
  await bunnyPut(cfg, `${PACKS}/${channel}/manifest.json`, text);
  await uploadLanding(cfg, body);

  if (channel === 'full') {
    step('Light on the VPS');
    lightOnServer('light', version);
  }

  step('Check');
  await verifyPublished(cfg, channel, serial, installers.map(([file, name]) => [`${cfg.cdnUrl}/${PACKS}/installers/${name}`, file]));
  if (channel === 'full') await verifyLight(version);
  await pruneHost(cfg).catch((error) => console.warn(`prune failed, the release is fine: ${error.message}`));
  console.log(`\nPublished ${channel} ${version}.\n  ${landingUrl(cfg, channel)}`);
  if (channel === 'full') console.log(`  ${LIGHT_URL}\nNot pushed: git -C music-editor push && git -C music-editor push --tags when wanted.`);
  if (channel === 'full') await postToDiscord(version, args.notes, landingUrl(cfg));
}

async function rollback(args) {
  const key = signingKey();
  const cfg = bunny();
  checkSsh(VPS_HOST, 'the VPS (ssh louditude) is not reachable.');
  const target = args.rollback;
  parseVersion(target);
  const text = await bunnyRead(cfg, `${PACKS}/full/history/${target}.json`);
  if (text === null) fail(`${target} is not in the host's history (the last ${KEEP_HISTORY} publishes are kept)`);
  const old = core.parseManifest(text, PUBLIC_KEYS, 'full');
  const serial = Math.floor(Date.now() / 1000);
  const body = { ...old, serial, created: new Date().toISOString(), notes: old.notes };
  const signed = core.signManifest(body, key);
  step(`Rollback full to ${target}`);
  await bunnyPut(cfg, `${PACKS}/full/history/${target}.json`, signed);
  await bunnyPut(cfg, `${PACKS}/full/manifest.json`, signed);
  await uploadLanding(cfg, body);
  await verifyPublished(cfg, 'full', serial, []);
  step('Light back one publish');
  lightOnServer('light-rollback', target);
  console.log(`Full channel serves ${target} again (serial ${serial}); Light went back one publish.`);
}

async function rollbackLight() {
  checkSsh(VPS_HOST, 'the VPS (ssh louditude) is not reachable.');
  step('Light back one publish');
  lightOnServer('light-rollback', 'previous');
  console.log(`${LIGHT_URL} serves the Light build before the last publish.`);
}

const args = parseArgs(process.argv.slice(2));
if (args.initKeys) initKeys();
else if (args.rollbackLight) await rollbackLight();
else if (args.rollback) await rollback(args);
else if (args.lightOnly) await publishLight(args);
else await publish(args);
