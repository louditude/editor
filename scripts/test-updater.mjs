/**
 * shell/updater-core.cjs against a local HTTP server with throwaway keys: signed manifests,
 * delta downloads, tampered blobs, stalls, old serials, the shell version gate, mirrors, the crash guard
 * and pruning. No Electron, no network.
 *
 *   npm run test:updater
 *
 * Docs: docs/architecture/updates.md, docs/testing/test-scripts.md.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const core = require('../shell/updater-core.cjs');

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}
async function throws(name, fn, pattern) {
  try {
    await fn();
    check(name, false, 'no error');
  } catch (error) {
    check(name, !pattern || pattern.test(error.message), error.message);
  }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-test-'));
const keyPair = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { pub: publicKey.export({ type: 'spki', format: 'pem' }), priv: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
};
const key = keyPair();
const otherKey = keyPair();
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');

/** Writes a pack folder; returns the manifest entries. */
function writePack(dir, files) {
  const entries = [];
  for (const [rel, data] of Object.entries(files)) {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    entries.push({ path: rel, size: Buffer.byteLength(data), sha256: sha(data) });
  }
  return entries;
}

const bodyOf = (serial, entries, extra = {}) => ({
  format: core.FORMAT,
  product: core.PRODUCT,
  channel: 'full',
  version: `0.0.${serial}`,
  serial,
  minShell: 1,
  notes: '',
  files: entries,
  ...extra,
});

const big = crypto.randomBytes(300 * 1024);
const packA = {
  'package.json': '{"version":"0.0.100","type":"module"}',
  'electron/main.cjs': '// A',
  'dist/app.js': 'console.log("A")',
  'dist/big.bin': big,
};
const packB = { ...packA, 'electron/main.cjs': '// B', 'dist/app.js': 'console.log("B")', 'dist/new.txt': 'new in B' };

// Built-in pack A (serial 100).
const builtinDir = path.join(work, 'builtin');
const entriesA = writePack(builtinDir, packA);
fs.writeFileSync(path.join(builtinDir, 'pack.json'), core.signManifest(bodyOf(100, entriesA), key.priv));

// Server: blobs of B, plus a corrupt blob and a manifest per scenario.
const serverDir = path.join(work, 'server');
const entriesB = writePack(path.join(work, 'sourceB'), packB);
fs.mkdirSync(path.join(serverDir, 'files'), { recursive: true });
for (const entry of entriesB) fs.copyFileSync(path.join(work, 'sourceB', ...entry.path.split('/')), path.join(serverDir, 'files', entry.sha256));
const manifests = { full: core.signManifest(bodyOf(200, entriesB), key.priv) };
const corrupt = { path: 'dist/corrupt.bin', size: 5, sha256: sha('right') };
fs.writeFileSync(path.join(serverDir, 'files', corrupt.sha256), 'wrong');

const requests = [];
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  requests.push(url.pathname);
  if (url.pathname === '/editor/full/manifest.json') {
    res.end(manifests.full);
    return;
  }
  if (url.pathname.startsWith('/editor/files/stall')) {
    res.writeHead(200, { 'content-length': '10' });
    res.write('x'); // then nothing
    return;
  }
  const file = path.join(serverDir, url.pathname.replace(/^\/editor\//, ''));
  if (url.pathname.startsWith('/editor/files/') && fs.existsSync(file)) {
    res.end(fs.readFileSync(file));
    return;
  }
  res.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}/editor`;
const packsDir = path.join(work, 'packs');
const opts = { baseUrl, channel: 'full', publicKeys: [otherKey.pub, key.pub], fetchImpl: fetch };

try {
  // Manifest and decision.
  const { body, text } = await core.fetchManifest(opts);
  check('manifest signed by the second trusted key is accepted', body.serial === 200);
  let state = core.readState(packsDir);
  const local = core.candidatePacks({ builtinDir, packsDir, state })[0];
  check('built-in pack is the starting point', local.serial === 100 && local.dir === builtinDir);
  check('newer serial → update', core.decide({ local, body, state, shellVersion: 1 }) === 'update');
  check('needs a newer shell → installer', core.decide({ local, body: { ...body, minShell: 2 }, state, shellVersion: 1 }) === 'installer');
  check('same or older serial → none', core.decide({ local: { ...local, serial: 200 }, body, state, shellVersion: 1 }) === 'none');
  check('serial below one already seen → none', core.decide({ local, body, state: { ...state, seen: { full: 250 } }, shellVersion: 1 }) === 'none');
  check('a serial seen on another channel does not count', core.decide({ local, body, state: { ...state, seen: { test: 250 } }, shellVersion: 1 }) === 'update');
  check('bad serial → none', core.decide({ local, body, state: { ...state, bad: [200] }, shellVersion: 1 }) === 'none');

  // Delta install.
  requests.length = 0;
  const progress = [];
  const pack = await core.installPack({ body, text, baseUrl, packsDir, localDirs: [builtinDir], fetchImpl: fetch, onProgress: (p) => progress.push(p) });
  const downloaded = requests.filter((p) => p.startsWith('/editor/files/')).map((p) => p.split('/').pop());
  const changed = entriesB.filter((e) => !entriesA.some((a) => a.sha256 === e.sha256)).map((e) => e.sha256);
  check('only changed files are downloaded', downloaded.length === changed.length && changed.every((s) => downloaded.includes(s)), `${downloaded.length} of ${entriesB.length}`);
  check('unchanged big file is copied, not downloaded', !downloaded.includes(sha(big)));
  const last = progress[progress.length - 1];
  check('progress counts downloaded bytes', last && last.done === last.total && last.total < 1000, JSON.stringify(last));
  check('new pack is serial 200 with its pack.json', pack.serial === 200 && fs.readFileSync(path.join(pack.dir, 'pack.json'), 'utf8') === text);
  check('new pack has the right content', fs.readFileSync(path.join(pack.dir, 'dist', 'app.js'), 'utf8') === 'console.log("B")');
  check('new pack is chosen next time', core.candidatePacks({ builtinDir, packsDir, state, channel: 'full' })[0].serial === 200);
  check('pack of another channel is ignored', core.candidatePacks({ builtinDir, packsDir, state, channel: 'test' })[0].serial === 100);

  // Signature and channel.
  await throws('manifest signed by an unknown key is rejected', () => core.parseManifest(core.signManifest(bodyOf(300, entriesB), otherKey.priv), [key.pub], 'full'), /signature/);
  const tampered = JSON.parse(manifests.full);
  tampered.body = tampered.body.replace('"serial":200', '"serial":201');
  await throws('edited manifest body is rejected', () => core.parseManifest(JSON.stringify(tampered), [key.pub], 'full'), /signature/);
  await throws('manifest of another channel is rejected', () => core.parseManifest(core.signManifest(bodyOf(300, entriesB, { channel: 'test' }), key.priv), [key.pub], 'full'), /channel/);
  // A manifest only a newer app can read: signed by us, for this channel (reinstall window).
  const nextFormat = (extra = {}, pair = key) => core.signManifest({ ...bodyOf(300, []), format: core.FORMAT + 1, files: undefined, packs: {}, ...extra }, pair.priv);
  const tooNewOf = (text) => {
    try {
      core.parseManifest(text, [key.pub], 'full');
      return 'read';
    } catch (error) {
      return error.tooNew || null;
    }
  };
  check('a signed manifest of a newer format names its version', JSON.stringify(tooNewOf(nextFormat())) === '{"serial":300,"version":"0.0.300"}');
  check('…not when signed by somebody else', tooNewOf(nextFormat({}, otherKey)) === null);
  check('…nor for another channel or product', tooNewOf(nextFormat({ channel: 'test' })) === null && tooNewOf(nextFormat({ product: 'x' })) === null);
  for (const bad of ['../evil.js', '/abs.js', 'a\\b.js', 'C:/x.js', 'dist/../../x', 'pack.json']) {
    await throws(`path "${bad}" is rejected`, () => core.parseManifest(core.signManifest(bodyOf(300, [{ ...entriesB[0], path: bad }]), key.priv), [key.pub], 'full'), /not allowed/);
  }

  // Tampered blob: nothing left behind.
  const bodyC = bodyOf(300, [...entriesB, corrupt]);
  await throws('blob that does not match the manifest fails the install', () =>
    core.installPack({ body: bodyC, text: core.signManifest(bodyC, key.priv), baseUrl, packsDir, localDirs: [path.join(packsDir, '200'), builtinDir], fetchImpl: fetch }),
  /does not match/);
  check('failed install leaves no pack and no .part', !fs.existsSync(path.join(packsDir, '300')) && !fs.existsSync(path.join(packsDir, '300.part')));

  // Stalled download.
  const bodyD = bodyOf(400, [{ path: 'dist/stall.bin', size: 10, sha256: '0'.repeat(64) }]);
  await throws('stalled download gives up', () =>
    core.installPack({ body: bodyD, text: '', baseUrl: `${baseUrl}`, packsDir, localDirs: [], fetchImpl: (url, o) => fetch(url.replace(/files\/0+$/, 'files/stall'), o), stallMs: 300 }),
  /stalled/);

  // A disk that fills up during the download: the install fails, it neither hangs nor takes the app down.
  const open = fs.promises.open;
  let writes = 0;
  fs.promises.open = async (...args) => {
    const handle = await open(...args);
    handle.writeFile = async () => {
      writes += 1;
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    };
    return handle;
  };
  const bodyFull = { ...bodyC, serial: 350, files: body.files };
  await throws('full disk fails the install', () =>
    core.installPack({ body: bodyFull, text: '', baseUrl, packsDir, localDirs: [], fetchImpl: fetch, stallMs: 300 }), /ENOSPC/);
  fs.promises.open = open;
  check('…at a write, and leaves no .part', writes > 0 && !fs.existsSync(path.join(packsDir, '350.part')));

  // Offline.
  await throws('no server → error, caller runs what it has', () => core.fetchManifest({ ...opts, baseUrl: 'http://127.0.0.1:9/editor', timeoutMs: 1500 }));

  // Mirrors (shell 2, game ADR 0117).
  check('mirror list: valid http(s) only, no trailing slash, at most 8', JSON.stringify(core.parseMirrorList(JSON.stringify({
    mirrors: ['https://a.example/editor/', 'ftp://b.example', 'javascript:alert(1)', 'https://u:p@c.example', 42, 'https://d.example/x?y=1', 'http://e.example/editor', ...Array.from({ length: 10 }, (_, i) => `https://m${i}.example`)],
  }))) === JSON.stringify(['https://a.example/editor', 'http://e.example/editor', ...Array.from({ length: 6 }, (_, i) => `https://m${i}.example`)]));
  check('mirror list: nonsense → empty', ['', 'null', '{"mirrors":"x"}', '[1]', '<html>'].every((t) => core.parseMirrorList(t).length === 0));
  check('mirror order: site, remembered, built-in, each once', JSON.stringify(core.mirrorOrder({
    site: ['https://s.example/editor', 'https://b.example/editor/'],
    remembered: 'https://r.example/editor',
    builtin: ['https://b.example/editor'],
  })) === JSON.stringify(['https://s.example/editor', 'https://b.example/editor', 'https://r.example/editor']));
  check('mirror order: no site list and no memory → built-in', JSON.stringify(core.mirrorOrder({ site: [], remembered: null, builtin: ['https://b.example/editor'] })) === '["https://b.example/editor"]');
  const siteList = (body) => ({ ok: true, text: async () => body });
  check('site list read from the answer', (await core.fetchSiteMirrors({ url: 'x', fetchImpl: async () => siteList(JSON.stringify({ mirrors: [baseUrl] })) }))[0] === baseUrl);
  check('site down → empty list', (await core.fetchSiteMirrors({ url: 'http://127.0.0.1:9/api', fetchImpl: fetch, timeoutMs: 1500 })).length === 0);
  check('site error page → empty list', (await core.fetchSiteMirrors({ url: 'x', fetchImpl: async () => ({ ok: false, text: async () => '{"mirrors":["https://a.example"]}' }) })).length === 0);
  const deadMirror = 'http://127.0.0.1:9/editor';
  const wrongMirror = `${baseUrl.replace(/\/editor$/, '')}/nothing`;
  const failed = [];
  const fromMirrors = await core.fetchManifestFromMirrors({ ...opts, mirrors: [deadMirror, wrongMirror, baseUrl], timeoutMs: 1500, onError: (m) => failed.push(m) });
  check('dead and empty mirrors are skipped, the working one answers', fromMirrors.baseUrl === baseUrl && fromMirrors.body.serial === 200, `failed: ${failed.join(', ')}`);
  check('each failed mirror is reported', failed.length === 2 && failed[0] === deadMirror && failed[1] === wrongMirror);
  await throws('a mirror older than the newest seen is skipped', () => core.fetchManifestFromMirrors({ ...opts, mirrors: [baseUrl], minSerial: 250 }), /stale manifest 200/);
  const otherSigned = { ...opts, publicKeys: [otherKey.pub] };
  await throws('a mirror with a manifest signed by another key fails', () => core.fetchManifestFromMirrors({ ...otherSigned, mirrors: [baseUrl] }), /signature/);
  const answers = (text) => async () => ({ ok: true, text: async () => text });
  const tooNewFailure = await core.fetchManifestFromMirrors({ ...opts, mirrors: ['https://a.example'], fetchImpl: answers(nextFormat()) }).catch((error) => error);
  check('only a newer format on the mirrors → the error says so', tooNewFailure.tooNew?.serial === 300);
  const offlineFailure = await core.fetchManifestFromMirrors({ ...opts, mirrors: [deadMirror], timeoutMs: 1500 }).catch((error) => error);
  check('offline → nothing about reinstalling', offlineFailure instanceof Error && !offlineFailure.tooNew);
  await throws('no mirrors → error', () => core.fetchManifestFromMirrors({ ...opts, mirrors: [] }), /no mirror/);
  core.writeState(packsDir, { ...core.readState(packsDir), mirror: `${baseUrl}/` });
  check('the working mirror is remembered', core.readState(packsDir).mirror === baseUrl);
  core.writeState(packsDir, { ...core.readState(packsDir), mirror: 'file:///etc/passwd' });
  check('a remembered mirror that is not http(s) is dropped', core.readState(packsDir).mirror === null);

  // Crash guard.
  state = core.beginLaunch(state, 200);
  state = core.recordUnfinishedLaunch(state);
  check('one unfinished launch keeps the pack', !state.bad.includes(200) && state.launch.failures === 1);
  state = core.recordUnfinishedLaunch(core.beginLaunch(state, 200));
  check('two unfinished launches mark it bad', state.bad.includes(200));
  check('a bad pack falls back to the previous one', core.candidatePacks({ builtinDir, packsDir, state })[0].serial === 100);
  check('a finished launch clears the count', core.finishLaunch(core.beginLaunch(state, 100), 100).launch.pending === false);
  core.writeState(packsDir, state);
  check('state survives a restart', core.readState(packsDir).bad.includes(200));
  fs.writeFileSync(path.join(packsDir, 'state.json'), JSON.stringify({ seenSerial: 1234, bad: [] }));
  check('0.2.0 state (one seenSerial) becomes seen.full', core.readState(packsDir).seen.full === 1234);
  core.writeState(packsDir, state);

  // Pruning keeps the running pack and the next one below.
  for (const serial of [50, 150, 175]) fs.cpSync(path.join(packsDir, '200'), path.join(packsDir, String(serial)), { recursive: true });
  for (const serial of [50, 150, 175]) {
    const body = bodyOf(serial, entriesB);
    fs.writeFileSync(path.join(packsDir, String(serial), 'pack.json'), core.signManifest(body, key.priv));
  }
  fs.mkdirSync(path.join(packsDir, '999.part'));
  await core.prunePacks(packsDir, 200);
  const left = fs.readdirSync(packsDir).filter((n) => /^\d/.test(n)).sort();
  check('prune keeps the running pack and the one below', JSON.stringify(left) === JSON.stringify(['175', '200']), left.join(', '));
} finally {
  server.close();
  fs.rmSync(work, { recursive: true, force: true });
}

if (failures) {
  console.error(`\ntest:updater: ${failures} failed`);
  process.exit(1);
}
console.log('\ntest:updater OK');
