/**
 * How often the editor asks for newer importers (`checkForUpdates`, src/importers/importerStore.js): GitLab answers
 * 60 requests an hour from one network. No network: `fetch` and the storage are replaced.
 *
 *   node --import ./tests/alias-register.mjs tests/importer-updates.js
 */
/* global globalThis */
import assert from 'node:assert/strict';

const stored = new Map();
globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
let now = Date.UTC(2026, 11, 20);
Date.now = () => now;

const asked = [];
let version = '1.0.0';
let refuse = null;
globalThis.fetch = async (url) => {
  asked.push(new URL(url).hostname);
  if (refuse) return refuse();
  if (url.includes('catalogue.example')) return new Response(JSON.stringify({ id: 'me.tool', movedTo: 'https://gitlab.com/me/tool' }));
  return new Response(JSON.stringify({ id: 'me.tool', version, package: 'me.tool.ltimporter' }));
};

const { checkForUpdates, importerState } = await import('../src/importers/importerStore.js');
const manifest = { id: 'me.tool', version: '1.0.0', updates: ['https://gitlab.com/me/tool', 'https://catalogue.example/me.tool.json'] };
importerState.items = [{ manifest, address: 'https://gitlab.com/me/tool' }];
const check = async (minutesLater = 0) => {
  now += minutesLater * 60000;
  asked.length = 0;
  await checkForUpdates();
  return asked.slice().sort();
};

const BOTH = ['catalogue.example', 'gitlab.com'];
assert.deepEqual(await check(), BOTH, 'the repository is asked once, although the catalogue leads to it');
version = '1.1.0';
assert.deepEqual(await check(59), [], 'not again within the hour');
assert.deepEqual(importerState.updates, {});
assert.deepEqual(await check(2), BOTH);
assert.equal(importerState.updates['me.tool'].version, '1.1.0');

// After a restart within the hour the update is still known; once installed it is not offered any more.
importerState.updates = {};
assert.deepEqual(await check(1), []);
assert.equal(importerState.updates['me.tool'].address, 'https://gitlab.com/me/tool');
manifest.version = '1.1.0';
await check(1);
assert.deepEqual(importerState.updates, {});

// A refusal counts as asked; no connection does not.
refuse = () => new Response('Rate limit exceeded', { status: 429 });
assert.deepEqual(await check(61), BOTH);
assert.deepEqual(await check(1), []);
refuse = () => { throw new TypeError('Failed to fetch'); };
assert.deepEqual(await check(61), BOTH);
assert.deepEqual(await check(1), BOTH);

// A window closed during the check leaves nothing behind, and a clock set back does not stop the checks.
refuse = null;
const closed = new AbortController();
closed.abort();
const before = stored.get('louditude-editor.importers.checks');
await checkForUpdates({ signal: closed.signal });
assert.equal(stored.get('louditude-editor.importers.checks'), before);
await check();
assert.deepEqual(await check(-600), BOTH);

console.log('importer-updates: all checks passed');
