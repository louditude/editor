// The stem engine's download (src/stemEngine/engine.js downloadVerified): the bytes it checks land in the file, and a
// write error (a full disk, a lost drive) fails the download instead of hanging it.
// Run: node --import ./tests/alias-register.mjs tests/stem-engine-download.js
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { downloadVerified } from '../src/stemEngine/engine.js';

const chunks = [Buffer.alloc(64 * 1024, 1), Buffer.alloc(64 * 1024, 2), Buffer.alloc(1000, 3)];
const bytes = Buffer.concat(chunks);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const fetchImpl = async () =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
        controller.close();
      },
    }),
  );

/** Fails the test instead of hanging it. */
function within(ms, promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'stem-download-'));
try {
  const dest = path.join(dir, 'engine.bin');
  let seen = 0;
  await within(5000, downloadVerified(['http://test/engine.bin'], dest, { sha256, fetchImpl, onBytes: (n) => (seen = n) }));
  assert.ok(fs.readFileSync(dest).equals(bytes), 'the file holds the bytes');
  assert.equal(seen, bytes.length, 'progress counts every byte');
  assert.ok(!fs.existsSync(`${dest}.part`), 'no .part is left');

  const wrong = path.join(dir, 'wrong.bin');
  await assert.rejects(within(5000, downloadVerified(['http://test/wrong.bin'], wrong, { sha256: '0'.repeat(64), fetchImpl })), {
    code: 'stemEngine.downloadFailed',
  });
  assert.ok(!fs.existsSync(wrong) && !fs.existsSync(`${wrong}.part`), 'other bytes leave nothing');

  // The disk fills up after the first chunk.
  const open = fsp.open;
  let writes = 0;
  fsp.open = async (...args) => {
    const handle = await open(...args);
    const writeFile = handle.writeFile.bind(handle);
    handle.writeFile = async (chunk) => {
      writes += 1;
      if (writes > 1) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
      return writeFile(chunk);
    };
    return handle;
  };
  const full = path.join(dir, 'full.bin');
  try {
    await assert.rejects(within(5000, downloadVerified(['http://test/full.bin'], full, { sha256, fetchImpl })), (error) => {
      assert.equal(error.code, 'stemEngine.downloadFailed');
      assert.match(error.message, /ENOSPC/);
      return true;
    });
  } finally {
    fsp.open = open;
  }
  assert.equal(writes, 2, 'it stops at the failed write');
  assert.ok(!fs.existsSync(`${full}.part`), 'a failed write leaves no .part');

  // The folder is gone (a drive taken out): the file cannot even be opened.
  const lost = path.join(dir, 'missing', 'lost.bin');
  await assert.rejects(within(5000, downloadVerified(['http://test/lost.bin'], lost, { sha256, fetchImpl })), /ENOENT/);
} finally {
  await fsp.rm(dir, { recursive: true, force: true });
}

console.log('stem engine download: all checks passed');
