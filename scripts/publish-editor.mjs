/**
 * Publishes the editor in one go (docs/architecture/updates.md § Publishing):
 * the Full app pack every installed shell updates itself from, the Windows installer (built
 * here) and the universal Mac DMG (built on MacBook Pro 2019), and the Light web editor on
 * editor.louditude.com. Everything is signed with the pack key and uploaded to the VPS.
 *
 *   npm run publish:editor -- --notes "What changed"     next patch version, channel full
 *   … --minor | --version 0.3.0                          another version
 *   … --channel test [--no-mac]                          test channel (no commit, tag or Light)
 *   … --rollback 0.2.0                                   full channel back to a published version
 *   … --light-only                                       only the Light web editor (no pack, installers, Mac)
 *   … --init-keys                                        once: make the signing keys
 *
 * Channel full needs a clean music-editor tree; it bumps the version, commits it
 * ("Editor X: notes") and tags editor-vX. Nothing is pushed. A full release is posted to the
 * game's Discord when ~/.louditude/discord-webhooks.json has a webhook (a failed post only warns).
 * --light-only also needs a clean tree and commits and tags the same way; it posts nothing.
 * Needs: ssh aliases `mac2019` and `louditude`, keys in ~/.louditude/keys/.
 *
 * Until the Full edition has its own host (game ADR 0117, T-345) only --light-only runs: the Full pack,
 * its installers and rollbacks lived on dl.louditude.com, which no longer carries them.
 */
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { assertLightIsClean } from './check-light-bundle.mjs';
import { listPack, makePack, packDir } from './make-pack.mjs';
import { root } from './pack-files.mjs';

const require = createRequire(import.meta.url);
const core = require('../shell/updater-core.cjs');

/** The oldest shell (shell/main.cjs SHELL_VERSION) this pack runs on. Raise it with the shell. */
const MIN_SHELL = 1;
/**
 * False until the Full edition's own host is wired in (game ADR 0117, T-345): the Full pack, installers and
 * rollback history are gone from dl.louditude.com, so a full / test publish or a rollback would put the
 * Full edition back on the game's server. Only --light-only runs meanwhile.
 */
const FULL_HOST_READY = false;
const DL_URL = 'https://dl.louditude.com/editor';
const LIGHT_URL = 'https://editor.louditude.com';
const MAC_HOST = 'mac2019';
const MAC_DIR = 'net-test/editor-publish';
const MAC_PATH = '$HOME/net-test/tools/node-v22.20.0-darwin-x64/bin:/usr/bin:/bin:/usr/sbin:/sbin';
const VPS_HOST = 'louditude';
const KEYS_DIR = path.join(os.homedir(), '.louditude', 'keys');
const PRIMARY_KEY = path.join(KEYS_DIR, 'editor-pack-ed25519.pem');
const BACKUP_KEY = path.join(KEYS_DIR, 'editor-pack-backup-ed25519.pem');
const stage = path.join(root, '.pack');
const tarExe = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

function fail(message) {
  console.error(`\npublish-editor: ${message}`);
  process.exit(1);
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
  const args = { channel: 'full', mac: true };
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
    else if (arg === '--rollback') args.rollback = value();
    else if (arg === '--init-keys') args.initKeys = true;
    else if (arg === '--light-only') args.lightOnly = true;
    else fail(`unknown option ${arg}`);
  }
  if (args.lightOnly && (args.channel !== 'full' || args.rollback)) fail('--light-only goes with neither --channel nor --rollback');
  if (!['full', 'test'].includes(args.channel)) fail('--channel is full or test');
  if (!args.mac && args.channel !== 'test') fail('a full publish needs MacBook Pro 2019 (--no-mac only with --channel test)');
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

async function publishedManifest(channel) {
  const response = await fetch(`${DL_URL}/${channel}/manifest.json?t=${Date.now()}`, { cache: 'no-store' });
  if (response.status === 404) return null;
  if (!response.ok) fail(`could not read the ${channel} manifest: HTTP ${response.status}`);
  const text = await response.text();
  return core.parseManifest(text, require('../shell/keys.cjs').PUBLIC_KEYS, channel);
}

function checkSsh(host, message) {
  try {
    capture('ssh', ['-o', 'ConnectTimeout=6', '-o', 'BatchMode=yes', host, 'true']);
  } catch {
    fail(message);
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

// ── Upload ──────────────────────────────────────────────────────────────────

function serverBlobs() {
  const listing = capture('ssh', [VPS_HOST, 'ls /srv/louditude/dl/editor/files 2>/dev/null || true']);
  return new Set(listing.split(/\s+/).filter(Boolean));
}

/** Uploads `upload/` (files/, installers/, light/, manifest.json) and runs the server install. */
function upload(uploadDir, action, channel, version) {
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
      `sudo bash /tmp/louditude-editor/install-editor.sh ${action} ${channel} ${version}`,
    ].join(' && '),
  ]);
}

async function verifyPublished(channel, serial, installers) {
  const body = await publishedManifest(channel);
  if (!body || body.serial !== serial) fail(`the server does not serve the new ${channel} manifest yet`);
  for (const [url, file] of installers) {
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    const size = Number(response.headers.get('content-length'));
    if (!response.ok || size !== fs.statSync(file).size) fail(`${url}: HTTP ${response.status}, ${size} bytes`);
  }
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
async function postToDiscord(version, notes, installers) {
  let url;
  try {
    const hooks = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.louditude', 'discord-webhooks.json'), 'utf8'));
    url = hooks.editor || hooks.builds;
  } catch {
    // no webhooks file: nothing to post to
  }
  if (!url) return;
  const names = { exe: 'Windows', dmg: 'macOS' };
  const links = installers.map(([link]) => `[${names[link.split('.').pop()]}](${link})`);
  links.push(`[Light, in the browser](${LIGHT_URL})`);
  const message = {
    allowed_mentions: { parse: [] },
    embeds: [{
      title: `Louditude Music Editor ${version}`,
      url: LIGHT_URL,
      description: notes.slice(0, 3500),
      color: 0xfd6f00, // the site's accent
      fields: [{ name: 'Download', value: links.join(' · ') }],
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

function requireFullHost() {
  if (!FULL_HOST_READY) {
    fail('the Full edition is moving off dl.louditude.com to its own host (game ADR 0117, T-345): until then only --light-only publishes.');
  }
}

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
  const uploadDir = path.join(stage, 'upload');
  fs.rmSync(uploadDir, { recursive: true, force: true });
  fs.mkdirSync(uploadDir, { recursive: true });
  fs.cpSync(path.join(stage, 'light'), path.join(uploadDir, 'light'), { recursive: true });
  upload(uploadDir, 'light', 'full', version);
  fs.rmSync(uploadDir, { recursive: true, force: true });

  step('Check');
  await verifyLight(version);
  console.log(`\nPublished Light ${version}: ${LIGHT_URL}\nNot pushed: git -C music-editor push && git -C music-editor push --tags when wanted.`);
}

async function publish(args) {
  requireFullHost();
  const { channel } = args;
  const key = signingKey();
  if (!args.notes) fail('--notes "what changed" is required (shown in the update window)');

  step('Preflight');
  if (args.mac) checkSsh(MAC_HOST, 'MacBook Pro 2019 is not reachable over SSH: wake it up (lid open, on the home Wi-Fi) and run again.');
  checkSsh(VPS_HOST, 'the VPS (ssh louditude) is not reachable.');
  const dirty = git('status', '--porcelain');
  const published = await publishedManifest('full');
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
    const files = makePack(version);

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

  const linkDir = channel === 'full' ? DL_URL : `${DL_URL}/${channel}`;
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
    installers: { win: `${linkDir}/Louditude-Editor-Setup.exe`, mac: `${linkDir}/Louditude-Editor.dmg` },
  };
  const text = core.signManifest(body, key);
  core.parseManifest(text, require('../shell/keys.cjs').PUBLIC_KEYS, channel);
  fs.writeFileSync(path.join(packDir, core.PACK_FILE), text);

  step(`Installers: Windows here${args.mac ? ', Mac on MacBook Pro 2019 (log: .pack/mac.log)' : ''}`);
  fs.rmSync(path.join(stage, 'mac.log'), { force: true });
  fs.rmSync(path.join(stage, 'win.log'), { force: true });
  let exe;
  let dmg;
  try {
    [exe, dmg] = await Promise.all([buildWindows(version), args.mac ? buildMac(version) : Promise.resolve(null)]);
  } catch (error) {
    fail(`${error.message}\nLogs: .pack/win.log, .pack/mac.log.${channel === 'full' ? ` Commit and tag editor-v${version} stay; run again with --version ${version} to retry.` : ''}`);
  }

  step('Upload');
  const uploadDir = path.join(stage, 'upload');
  fs.rmSync(uploadDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(uploadDir, 'files'), { recursive: true });
  fs.mkdirSync(path.join(uploadDir, 'installers'));
  const have = serverBlobs();
  let newBytes = 0;
  for (const file of body.files) {
    if (have.has(file.sha256) || fs.existsSync(path.join(uploadDir, 'files', file.sha256))) continue;
    fs.copyFileSync(path.join(packDir, file.path), path.join(uploadDir, 'files', file.sha256));
    newBytes += file.size;
  }
  console.log(`${body.files.length} pack files, ${(newBytes / 1048576).toFixed(1)} MB new on the server`);
  const installers = [[`${linkDir}/Louditude-Editor-Setup.exe`, exe]];
  fs.copyFileSync(exe, path.join(uploadDir, 'installers', path.basename(exe)));
  if (dmg) {
    fs.copyFileSync(dmg, path.join(uploadDir, 'installers', path.basename(dmg)));
    installers.push([`${linkDir}/Louditude-Editor.dmg`, dmg]);
  }
  fs.writeFileSync(path.join(uploadDir, 'manifest.json'), text);
  if (channel === 'full') fs.cpSync(path.join(stage, 'light'), path.join(uploadDir, 'light'), { recursive: true });
  upload(uploadDir, 'publish', channel, version);

  step('Check');
  await verifyPublished(channel, serial, installers);
  if (channel === 'full') await verifyLight(version);
  fs.rmSync(uploadDir, { recursive: true, force: true });
  console.log(`\nPublished ${channel} ${version}.`);
  for (const [url] of installers) console.log(`  ${url}`);
  if (channel === 'full') console.log(`  ${LIGHT_URL}\nNot pushed: git -C music-editor push && git -C music-editor push --tags when wanted.`);
  if (channel === 'full') await postToDiscord(version, args.notes, installers);
}

async function rollback(args) {
  requireFullHost();
  const key = signingKey();
  checkSsh(VPS_HOST, 'the VPS (ssh louditude) is not reachable.');
  const target = args.rollback;
  parseVersion(target);
  let text;
  try {
    text = capture('ssh', [VPS_HOST, `cat /srv/louditude/dl/editor/full/history/${target}.json`]);
  } catch {
    fail(`${target} is not in the server history (the last 3 publishes are kept)`);
  }
  const old = core.parseManifest(text, require('../shell/keys.cjs').PUBLIC_KEYS, 'full');
  const serial = Math.floor(Date.now() / 1000);
  const body = { ...old, serial, created: new Date().toISOString(), notes: old.notes };
  const uploadDir = path.join(stage, 'upload');
  fs.rmSync(uploadDir, { recursive: true, force: true });
  fs.mkdirSync(uploadDir, { recursive: true });
  fs.writeFileSync(path.join(uploadDir, 'manifest.json'), core.signManifest(body, key));
  step(`Rollback full to ${target}`);
  upload(uploadDir, 'rollback', 'full', target);
  await verifyPublished('full', serial, []);
  fs.rmSync(uploadDir, { recursive: true, force: true });
  console.log(`Full channel serves ${target} again (serial ${serial}); Light went back one publish.`);
}

const args = parseArgs(process.argv.slice(2));
if (args.initKeys) initKeys();
else if (args.rollback) await rollback(args);
else if (args.lightOnly) await publishLight(args);
else await publish(args);
