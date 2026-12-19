/**
 * The check for newer importers (`checkForUpdates`, src/importers/importerStore.js) behind the Import window's button:
 * one request per importer, because GitLab answers 60 an hour from one network. No network: `fetch` is replaced.
 *
 *   node --import ./tests/alias-register.mjs tests/importer-updates.js
 */
/* global globalThis */
import assert from 'node:assert/strict';

const REPOSITORY = 'https://code.example/tool/louditude-importer.json';
const CATALOGUE = 'https://catalogue.example/me.tool.json';
const MOVED = 'https://new.example/tool/louditude-importer.json';
const asked = [];
const pages = new Map();
globalThis.fetch = async (url, { signal }) => {
  signal.throwIfAborted();
  asked.push(url);
  const page = pages.get(url);
  if (page instanceof Error) throw page;
  return page === undefined ? new Response('', { status: 404 }) : page === 429 ? new Response('Rate limit exceeded', { status: 429 }) : new Response(JSON.stringify(page));
};
const offer = (version, id = 'me.tool') => ({ id, version, package: `${id}.ltimporter` });
const failsWith = (code) => (error) => {
  assert.equal(error.code, `importers.${code}`, error.stack);
  return true;
};

const { checkForUpdates, importerState } = await import('../src/importers/importerStore.js');
const tool = { manifest: { id: 'me.tool', version: '1.0.0', updates: [REPOSITORY, CATALOGUE] }, address: REPOSITORY };
importerState.items = [tool];
/** One press of the button: the addresses asked and the update offered. */
const press = async () => {
  asked.length = 0;
  let error = null;
  await checkForUpdates().catch((failure) => { error = failure; });
  return { asked: asked.slice(), offered: importerState.updates['me.tool']?.version ?? null, error };
};

pages.set(REPOSITORY, offer('1.0.0')).set(CATALOGUE, { id: 'me.tool', movedTo: MOVED }).set(MOVED, offer('1.2.0'));
assert.deepEqual(await press(), { asked: [REPOSITORY], offered: null, error: null }, 'one request');
pages.set(REPOSITORY, offer('1.1.0'));
assert.deepEqual(await press(), { asked: [REPOSITORY], offered: '1.1.0', error: null });
tool.manifest.version = '1.1.0';
assert.deepEqual(await press(), { asked: [REPOSITORY], offered: null, error: null }, 'installed: not offered any more');

// Gone, without an answer, or somebody else's: the catalogue knows where it lives now.
for (const gone of [undefined, new TypeError('Failed to fetch'), offer('9.0.0', 'other.tool')]) {
  pages.set(REPOSITORY, gone);
  assert.deepEqual(await press(), { asked: [REPOSITORY, CATALOGUE, MOVED], offered: '1.2.0', error: null });
  assert.equal(importerState.updates['me.tool'].address, MOVED);
}

// A server that refuses is not asked again by way of the catalogue, and the window gets the reason.
pages.set(REPOSITORY, 429);
const refused = await press();
assert.deepEqual(refused.asked, [REPOSITORY]);
failsWith('tooManyRequests')(refused.error);

// One importer that fails does not hide the other's update.
importerState.items = [{ manifest: { id: 'me.lost', version: '1.0.0', updates: [] }, address: 'https://lost.example/x.json' }, tool];
importerState.updates = {};
pages.set(REPOSITORY, offer('1.3.0'));
const mixed = await press();
assert.equal(mixed.offered, '1.3.0');
failsWith('notFound')(mixed.error);

// From a file, without an address: nothing to ask.
importerState.items = [{ manifest: { id: 'me.tool', version: '1.0.0', updates: [] }, address: '' }];
assert.deepEqual((await press()).asked, []);

// The window is closed during the check.
importerState.items = [tool];
await assert.rejects(checkForUpdates({ signal: AbortSignal.abort() }));

console.log('importer-updates: all checks passed');
