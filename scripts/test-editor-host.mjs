/**
 * Publishing to the Full edition's host (scripts/editor-host.mjs) without it: the real server script runs on a
 * temporary folder (Windows: in WSL `lt-build`, Linux: here), a local web server hands the folder out.
 *
 *   node scripts/test-editor-host.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { KEEP_HISTORY, checkHost, onServer, pruneHost, publishedManifest, vpsHost } from './editor-host.mjs';
import { landingEntries } from './landing-page.mjs';

const core = createRequire(import.meta.url)('../shell/updater-core.cjs');
const windows = process.platform === 'win32';
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-host-'));
const folder = path.join(temporary, 'dl', 'editor');
const linuxPath = (file) => (windows ? `/mnt/${file[0].toLowerCase()}${file.slice(2).replace(/\\/g, '/')}` : file);
const shell = (command) => execFileSync(...(windows ? ['wsl.exe', ['-d', 'lt-build', '-u', 'root', '--exec', 'bash', '-c', command]] : ['bash', ['-c', command]]), { encoding: 'utf8' });
const server = { shell, copy: (file, remote) => shell(`cp '${linuxPath(file)}' ${remote}`), sudo: '' };

const keys = crypto.generateKeyPairSync('ed25519');
const PRIVATE = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
const PUBLIC = [keys.publicKey.export({ type: 'spki', format: 'pem' }).trim()];
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

/** Serves what `read(path)` gives. */
async function serve(read) {
  const web = http.createServer((request, response) => {
    const content = read(decodeURIComponent(request.url.split('?')[0]).slice(1));
    response.writeHead(content ? 200 : 404, { 'Content-Length': content ? content.length : 0 });
    response.end(request.method === 'HEAD' ? undefined : content || undefined);
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${web.address().port}`, close: () => web.close() };
}

const onDisk = await serve((name) => fs.existsSync(path.join(folder, name)) && fs.readFileSync(path.join(folder, name)));
const host = vpsHost({ url: onDisk.url, folder: linuxPath(folder), ...server });

/** A release of one shared file, one file of its own and a Windows installer; `publish-editor.mjs` uploads in this order. */
async function release(version, serial, channel = 'full') {
  const contents = ['shared', `code of ${version}`];
  const installer = `installers/Louditude-Song-Editor-${version}-win-x64.exe`;
  const body = {
    format: core.FORMAT, product: core.PRODUCT, channel, version, serial, minShell: 1, notes: `What's new in ${version}`,
    created: new Date(serial * 1000).toISOString(),
    files: contents.map((text, i) => ({ path: `f${i}.js`, size: text.length, sha256: sha256(text) })),
    installers: { win: installer },
  };
  const text = core.signManifest(body, PRIVATE);
  await host.upload([
    ...contents.map((content) => ({ path: `files/${sha256(content)}`, content })),
    { path: installer, content: `installer ${version}` },
    { path: `${channel}/history/${version}.json`, content: text },
  ]);
  await host.upload([{ path: `${channel}/manifest.json`, content: text }, ...landingEntries(body, {})]);
  return body;
}

try {
  assert.equal((await host.files()).size, 0, 'no folder yet');
  assert.equal(await publishedManifest(host, 'full', PUBLIC), null);
  assert.deepEqual(await pruneHost(host), []);

  await release('1.0.0-test.5', 5, 'test');

  let body;
  for (let i = 0; i < 5; i++) {
    body = await release(`1.0.${i}`, 100 + i);
    await checkHost(host, body, PUBLIC);
    await pruneHost(host);
  }
  let names = [...(await host.files()).keys()];
  const history = names.filter((name) => name.startsWith('full/history/')).sort();
  assert.deepEqual(history, ['full/history/1.0.2.json', 'full/history/1.0.3.json', 'full/history/1.0.4.json']);
  assert.equal(history.length, KEEP_HISTORY);
  assert.equal(names.filter((name) => name.startsWith('installers/')).length, 4, 'three versions and the test build');
  assert.equal(names.filter((name) => name.startsWith('files/')).length, 5, 'the shared file once');
  assert(!names.some((name) => name.endsWith('.part')));
  assert.equal((await publishedManifest(host, 'full', PUBLIC)).version, '1.0.4');

  // A release that did not reach the host, or not whole, is noticed.
  await assert.rejects(checkHost(host, { ...body, serial: 999 }, PUBLIC), /still serves 1\.0\.4/);
  await assert.rejects(checkHost(host, { ...body, installers: { win: 'installers/none.exe' } }, PUBLIC), /HTTP 404/);

  // Rollback: the old manifest with a new serial becomes the newest, so cleaning up keeps it.
  const old = core.parseManifest(await host.readText('full/history/1.0.2.json'), PUBLIC, 'full');
  const signed = core.signManifest({ ...old, serial: 200 }, PRIVATE);
  await host.upload([{ path: 'full/history/1.0.2.json', content: signed }, { path: 'full/manifest.json', content: signed }]);
  await release('1.0.5', 201);
  await pruneHost(host);
  names = [...(await host.files()).keys()];
  assert.deepEqual(names.filter((name) => name.startsWith('full/history/')).sort(), ['full/history/1.0.2.json', 'full/history/1.0.4.json', 'full/history/1.0.5.json']);

  // The server script refuses what it should not touch.
  const refused = (action, argument, fill) => assert.throws(() => onServer(action, argument, { ...server, shell: (command) => shell(`${command} 2>/dev/null`), fill }));
  refused('full-remove', linuxPath(folder), (dir) => fs.writeFileSync(path.join(dir, 'remove.txt'), 'full/manifest.json\n'));
  refused('full-remove', linuxPath(folder), (dir) => fs.writeFileSync(path.join(dir, 'remove.txt'), 'files/../../game\n'));
  refused('full', '/srv/louditude/dl/game');
  refused('full', `${linuxPath(temporary)}/../editor`);
  assert.equal((await host.files()).size, names.length);
  console.log('test-editor-host: all checks passed');
} finally {
  onDisk.close();
  fs.rmSync(temporary, { recursive: true, force: true });
}
