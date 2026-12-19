/**
 * Where the Full edition is published (game ADR 0146): `https://dl.louditude.com/editor`, a folder on the game's
 * VPS, and its spare, an exact copy of that folder on Bunny. Every link inside is relative, so a copy works as it is.
 *
 *   index.html, test/index.html, assets/      the download page (landing-page.mjs)
 *   files/<sha256>                            the app packs' files, shared between versions
 *   installers/Louditude-Editor-<version>-…
 *   <channel>/manifest.json                   what an installed editor asks for; the newest KEEP_HISTORY are
 *   <channel>/history/<version>.json          kept for a rollback, with their files and installers
 *
 * A host is `{ name, url, files(), readText(path), upload(entries), remove(paths) }`: `files()` maps every path to
 * its size, an entry is `{ path, file }` (a local file) or `{ path, content }`.
 * Docs: docs/architecture/updates.md § Host. Test: scripts/test-editor-host.mjs.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { eachLimit, list as bunnyList, put as bunnyPut, readText as bunnyRead, remove as bunnyRemove } from './bunny-storage.mjs';
import { root } from './pack-files.mjs';

const core = createRequire(import.meta.url)('../shell/updater-core.cjs');

export const VPS_HOST = 'louditude';
export const HOST_URL = 'https://dl.louditude.com/editor';
export const KEEP_HISTORY = 3;
const HOST_ROOT = '/srv/louditude/dl/editor';
const CHANNELS = ['full', 'test'];
const stage = path.join(root, '.pack');
const tarExe = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

const ssh = (command) => execFileSync('ssh', [VPS_HOST, command], { encoding: 'utf8', maxBuffer: 64 * 1048576, stdio: ['ignore', 'pipe', 'inherit'] });
const scp = (file, remote) => execFileSync('scp', ['-q', file, `${VPS_HOST}:${remote}`], { stdio: 'inherit' });

/**
 * Runs scripts/server/install-editor.sh on the VPS with the files that `fill(dir)` puts next to it.
 * `shell` and `copy` stand in for ssh and scp in the test.
 */
export function onServer(action, argument, { fill = () => {}, shell = ssh, copy = scp, sudo = 'sudo ' } = {}) {
  const dir = path.join(stage, 'upload');
  const tar = path.join(stage, 'upload.tar');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fill(dir);
  fs.copyFileSync(path.join(root, 'scripts', 'server', 'install-editor.sh'), path.join(dir, 'install-editor.sh'));
  execFileSync(tarExe, ['-cf', tar, '-C', dir, '.'], { stdio: 'inherit' });
  const size = fs.statSync(tar).size / 1048576;
  if (size > 5) console.log(`uploading ${size.toFixed(0)} MB…`);
  try {
    copy(tar, '/tmp/louditude-editor.tar');
    process.stdout.write(shell([
      'rm -rf /tmp/louditude-editor',
      'mkdir -p /tmp/louditude-editor',
      'tar xf /tmp/louditude-editor.tar -C /tmp/louditude-editor',
      'rm /tmp/louditude-editor.tar',
      "sed -i 's/\\r$//' /tmp/louditude-editor/install-editor.sh",
      `${sudo}bash /tmp/louditude-editor/install-editor.sh ${action} ${argument}`,
    ].join(' && ')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(tar, { force: true });
  }
}

/** The folder on the VPS that nginx serves. */
export function vpsHost({ url = HOST_URL, folder = HOST_ROOT, ...server } = {}) {
  const shell = server.shell || ssh;
  return {
    name: 'dl.louditude.com',
    url,
    async files() {
      const lines = shell(`if [ -d ${folder} ]; then find ${folder} -type f -printf '%P|%s\\n'; fi`).split('\n').filter(Boolean);
      return new Map(lines.map((line) => line.split('|')).map(([name, size]) => [name, Number(size)]));
    },
    async readText(file) {
      const text = shell(`if [ -f ${folder}/${file} ]; then echo found; cat ${folder}/${file}; fi`);
      return text.startsWith('found\n') ? text.slice(6) : null;
    },
    async upload(entries) {
      onServer('full', folder, {
        ...server,
        fill(dir) {
          for (const { path: name, file, content } of entries) {
            const target = path.join(dir, 'full', ...name.split('/'));
            fs.mkdirSync(path.dirname(target), { recursive: true });
            if (file) fs.copyFileSync(file, target);
            else fs.writeFileSync(target, content);
          }
        },
      });
    },
    async remove(names) {
      if (names.length) onServer('full-remove', folder, { ...server, fill: (dir) => fs.writeFileSync(path.join(dir, 'remove.txt'), `${names.join('\n')}\n`) });
    },
  };
}

/** The spare: the `editor` folder of the Bunny zone (bunny-storage.mjs). */
export function bunnyHost(cfg, folder = 'editor') {
  return {
    name: 'Bunny',
    url: `${cfg.cdnUrl}/${folder}`,
    async files() {
      const found = new Map();
      const walk = async (dir) => {
        for (const object of await bunnyList(cfg, `${folder}/${dir}`)) {
          if (object.IsDirectory) await walk(`${dir}${object.ObjectName}/`);
          else found.set(`${dir}${object.ObjectName}`, object.Length);
        }
      };
      await walk('');
      return found;
    },
    readText: (file) => bunnyRead(cfg, `${folder}/${file}`),
    upload: (entries) => eachLimit(entries, 6, ({ path: name, file, content }) => bunnyPut(cfg, `${folder}/${name}`, file ? fs.readFileSync(file) : content)),
    remove: (names) => eachLimit(names, 8, (name) => bunnyRemove(cfg, `${folder}/${name}`)),
  };
}

/** A channel's manifest as the host holds it, checked; null when there is none. */
export async function publishedManifest(host, channel, publicKeys) {
  const text = await host.readText(`${channel}/manifest.json`);
  return text === null ? null : core.parseManifest(text, publicKeys, channel);
}

/**
 * Keeps per channel the current manifest and the KEEP_HISTORY newest of its history, with the files and installers
 * they name, and removes the rest. Stops before removing anything when a manifest cannot be read.
 */
export async function pruneHost(host) {
  const names = [...(await host.files()).keys()];
  const read = async (name) => JSON.parse(JSON.parse(await host.readText(name)).body);
  const keep = new Set();
  const unwanted = [];
  for (const channel of CHANNELS) {
    const history = [];
    for (const name of names.filter((n) => n.startsWith(`${channel}/history/`))) history.push({ name, body: await read(name) });
    history.sort((a, b) => b.body.serial - a.body.serial);
    unwanted.push(...history.slice(KEEP_HISTORY).map((entry) => entry.name));
    const bodies = history.slice(0, KEEP_HISTORY).map((entry) => entry.body);
    if (names.includes(`${channel}/manifest.json`)) bodies.push(await read(`${channel}/manifest.json`));
    for (const body of bodies) {
      for (const file of body.files) keep.add(`files/${file.sha256}`);
      for (const link of Object.values(body.installers || {})) keep.add(link);
    }
  }
  if (!keep.size) return [];
  unwanted.push(...names.filter((name) => /^(files|installers)\//.test(name) && !keep.has(name)));
  await host.remove(unwanted);
  return unwanted;
}

/**
 * Makes `spare` the same as `host`: new files first, the manifests and pages last, then what the host no longer has
 * goes. `local` maps paths to files on this PC, the rest is downloaded from the host.
 */
export async function copyHost(host, spare, local = new Map()) {
  const source = await host.files();
  if (!source.has('full/manifest.json')) throw new Error(`${host.name} holds no full version: the spare is left as it is`);
  const target = await spare.files();
  const entry = async (name) => {
    if (local.has(name)) return { path: name, file: local.get(name) };
    const response = await fetch(`${host.url}/${name}?t=${Date.now()}`, { cache: 'no-store' });
    const content = Buffer.from(await response.arrayBuffer());
    if (!response.ok || content.length !== source.get(name)) throw new Error(`${host.url}/${name}: HTTP ${response.status}, ${content.length} bytes`);
    return { path: name, content };
  };
  // Named by content or by version: the same name and size is the same file.
  const lasting = (name) => /^(files|installers)\//.test(name);
  const missing = [...source.keys()].filter((name) => lasting(name) && target.get(name) !== source.get(name));
  await eachLimit(missing, 4, async (name) => spare.upload([await entry(name)]));
  const changing = [...source.keys()].filter((name) => !lasting(name));
  changing.sort((a, b) => Number(a.endsWith('/manifest.json')) - Number(b.endsWith('/manifest.json')));
  for (const name of changing) await spare.upload([await entry(name)]);
  const gone = [...target.keys()].filter((name) => !source.has(name));
  await spare.remove(gone);
  return { copied: missing.length + changing.length, removed: gone };
}

/** What a player gets from the host: the manifest with this serial, the download page, the installers whole. Throws. */
export async function checkHost(host, body, publicKeys) {
  const get = async (name, method = 'GET') => {
    const response = await fetch(`${host.url}/${name}?t=${Date.now()}`, { method, cache: 'no-store' });
    if (!response.ok) throw new Error(`${host.url}/${name}: HTTP ${response.status}`);
    return response;
  };
  const served = core.parseManifest(await (await get(`${body.channel}/manifest.json`)).text(), publicKeys, body.channel);
  if (served.serial !== body.serial) throw new Error(`${host.url} still serves ${served.version} (${served.serial})`);
  const page = body.channel === 'full' ? 'index.html' : `${body.channel}/index.html`;
  if (!(await (await get(page)).text()).includes(body.version)) throw new Error(`${host.url}/${page} is not the page of ${body.version}`);
  const sizes = await host.files();
  for (const link of Object.values(body.installers || {})) {
    const size = Number((await get(link, 'HEAD')).headers.get('content-length'));
    if (!size || size !== sizes.get(link)) throw new Error(`${host.url}/${link}: ${size} bytes instead of ${sizes.get(link)}`);
  }
}
