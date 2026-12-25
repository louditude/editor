/**
 * Importers (game ADR 0145): the signed package, the manifest, repository addresses, the song draft.
 *
 *   node tests/importer-package.js
 */
import assert from 'node:assert/strict';
import { fileKinds, importsThatTake, pickerFilter, wantsFile } from '../src/importers/fileMatch.js';
import { cleanText, comparePackages, compareVersions, readManifest, readPackage } from '../src/importers/packageFormat.js';
import { lookUp, resolveAddress } from '../src/importers/repository.js';
import { readWindow } from '../src/importers/importerWindow.js';
import { readSongDraft } from '../src/importers/songDraft.js';
import { makeKeyPair, packImporter } from '../tools/importer-kit/pack.mjs';

const failsWith = (code) => (error) => {
  assert.equal(error.code, `importers.${code}`, error.stack);
  return true;
};
const MANIFEST = {
  id: 'louditude.test', version: '1.2.0', api: 1, name: 'Test', author: 'Someone',
  editions: ['full', 'light'], imports: [{ id: 'file', title: 'Test file', extensions: ['.TST'] }],
};
const manifest = (changes) => ({ ...MANIFEST, ...changes });

// --- manifest
{
  const named = { id: 'named', extensions: ['.abc'], startsWith: [] };
  const lettered = { id: 'lettered', extensions: [], startsWith: ['CON ', 'LIVE'] };
  const own = { id: 'own', extensions: [], startsWith: [] };
  const ids = async (content, name) => (await importsThatTake([named, lettered, own], new File([content], name))).map(({ id }) => id);
  assert.deepEqual([await ids('CON 123', 'song_rb'), await ids('LIVE', 'a.ABC'), await ids('CO', 'x'), await ids('', 'x.abc'), await ids('xCON ', 'x')], [['lettered'], ['named', 'lettered'], [], ['named'], []]);
  assert.deepEqual([named, lettered, own].map((entry) => [wantsFile(entry), fileKinds(entry), pickerFilter(entry)]), [[true, '.abc', '.abc'], [true, 'CON / LIVE', ''], [false, '', '']]);
  assert.deepEqual(await importsThatTake([named, lettered], { name: 'gone', slice: () => ({ arrayBuffer: () => Promise.reject(new Error('gone')) }) }), [], 'a file that cannot be read');
}

{
  const read = readManifest(JSON.stringify({ ...MANIFEST, surprise: 1 }));
  assert.equal(read.surprise, undefined, 'unknown fields are dropped');
  assert.deepEqual(read.imports[0], { id: 'file', title: 'Test file', description: '', icon: 'mdi-puzzle-outline', extensions: ['.tst'], startsWith: [], batch: '' });
  assert.equal(readManifest(manifest({ imports: [{ id: 'a', title: 'A', extensions: ['.a'], batch: 'Many A' }] })).imports[0].batch, 'Many A');
  assert.deepEqual(readManifest(manifest({ imports: [{ id: 'a', title: 'A', startsWith: ['ABC ', 'ABC '], batch: 'Many A' }] })).imports[0].startsWith, ['ABC '], 'files without an ending');
  for (const [changes, why] of [
    [{ id: 'Test' }, 'id'], [{ id: '../x.y' }, 'id with a path'], [{ version: '1.2' }, 'version'], [{ api: undefined }, 'api'],
    [{ editions: [] }, 'no edition'], [{ editions: ['full', 'other'] }, 'unknown edition'], [{ name: ' \u202e ' }, 'an invisible name'],
    [{ editions: ['full'], internet: 'yes' }, 'internet as a text'], [{ internet: true }, 'the internet in the light edition'],
    [{ imports: [] }, 'no import'],
    [{ imports: [{ id: 'a', title: 'A', extensions: ['.sngzip'] }] }, "the editor's own file"],
    [{ imports: [{ id: 'a', title: 'A', batch: 'Many A' }] }, 'a batch without files'], [{ imports: [{ id: 'a', title: 'A', startsWith: ['AB'] }] }, 'two letters fit too many files'], [{ imports: [{ id: 'a', title: 'A', startsWith: ['\u0000abc'] }] }, 'a start that is not text'], [{ imports: [{ id: 'a', title: 'A', startsWith: [1234] }] }, 'a start that is a number'], [{ imports: [{ id: 'a', title: 'A', startsWith: ['    '] }] }, 'a start of spaces'], [{ imports: [{ id: 'a', title: 'A', extensions: ['.a'], batch: true }] }, 'a batch tile without a title'],
    [{ updates: ['http://example.com/x.json'] }, 'an update without https'], [{ updates: ['https://me:pw@example.com/'] }, 'a login'],
  ]) assert.throws(() => readManifest(manifest(changes)), failsWith('badManifest'), why);
  assert.throws(() => readManifest(manifest({ api: 2 })), failsWith('needsNewerEditor'));
  const internet = (changes) => readManifest(manifest({ editions: ['full'], ...changes })).internet;
  assert.deepEqual([internet({}), internet({ internet: true }), internet({ internet: false })], [false, true, false]);
  assert.ok(compareVersions('1.10.0', '1.9.9') > 0);
}

// --- package and signature
const keys = makeKeyPair();
const CODE = 'louditude.onImport(async () => {}); // ünïcode';
const source = packImporter({ manifest: MANIFEST, code: CODE, privateKey: keys.privateKey });
const installed = await readPackage(source);
assert.equal(installed.code, CODE);
assert.equal(installed.manifest.version, '1.2.0');
const changed = (change) => {
  const raw = JSON.parse(source);
  change(raw);
  return JSON.stringify(raw);
};
await assert.rejects(readPackage(changed((p) => { p.code += ' '; })), failsWith('badSignature'));
await assert.rejects(readPackage(changed((p) => { p.manifest = p.manifest.replace('Someone', 'Anybody'); })), failsWith('badSignature'));
await assert.rejects(readPackage(changed((p) => { p.signature = ''; })), failsWith('badSignature'));
// Text moved from one field to the other keeps the joined bytes; the lengths in the signed head catch it.
await assert.rejects(readPackage(changed((p) => { p.code = p.manifest.slice(-1) + p.code; p.manifest = p.manifest.slice(0, -1); })), failsWith('badSignature'));
await assert.rejects(readPackage('{}'), failsWith('notAPackage'));
await assert.rejects(readPackage('PK\u0003\u0004'), failsWith('notAPackage'));

const version = (value, privateKey = keys.privateKey, id = MANIFEST.id) =>
  readPackage(packImporter({ manifest: manifest({ version: value, id }), code: CODE, privateKey }));
assert.equal(comparePackages(null, installed), 'install');
assert.equal(comparePackages(installed, await version('1.3.0')), 'update');
assert.equal(comparePackages(installed, await version('1.2.0')), 'same');
assert.equal(comparePackages(installed, await version('1.1.9')), 'older');
const stranger = await version('9.0.0', makeKeyPair().privateKey);
assert.throws(() => comparePackages(installed, stranger), failsWith('otherAuthor'));
const other = await version('9.0.0', keys.privateKey, 'louditude.other');
assert.throws(() => comparePackages(installed, other), failsWith('otherImporter'));

// --- addresses
const GH = 'https://raw.githubusercontent.com/me/tool/HEAD/louditude-importer.json';
const GL = 'https://gitlab.com/api/v4/projects/me%2Ftool/repository/files/louditude-importer.json/raw?ref=HEAD';
for (const [given, expected] of [
  ['https://github.com/me/tool', GH], ['github.com/me/tool/', GH], ['https://www.github.com/me/tool.git', GH],
  ['https://github.com/me/tool/tree/dev', GH.replace('HEAD', 'dev')], ['https://github.com/me/tool/issues', GH],
  ['https://github.com/me/tool/blob/main/out/a.ltimporter', 'https://raw.githubusercontent.com/me/tool/main/out/a.ltimporter'],
  ['https://gitlab.com/me/tool', GL], ['https://gitlab.com/me/tool/-/tree/dev', GL.replace('HEAD', 'dev')],
  ['https://gitlab.com/group/sub/tool', GL.replace('me%2Ftool', 'group%2Fsub%2Ftool')],
  ['https://gitlab.com/me/tool/-/raw/main/out/a.ltimporter', 'https://gitlab.com/api/v4/projects/me%2Ftool/repository/files/out%2Fa.ltimporter/raw?ref=main'],
  ['https://example.com/tools/list.json', 'https://example.com/tools/list.json'],
  ['https://example.com/tools', 'https://example.com/tools/louditude-importer.json'],
]) assert.equal(resolveAddress(given).url, expected, given);
assert.equal(resolveAddress('https://github.com/me/tool/blob/main/out/a.json').file('b.ltimporter'), 'https://raw.githubusercontent.com/me/tool/main/out/b.ltimporter');
for (const given of ['', 'http://github.com/me/tool', 'github.com/me', 'https://gitlab.com/me', 'file:///C:/x.ltimporter', 'javascript:alert(1)', 'https://a:b@example.com/x.json']) {
  assert.throws(() => resolveAddress(given), failsWith('badAddress'), given);
}

const pages = new Map([
  [GH, JSON.stringify({ id: MANIFEST.id, version: '1.2.0', package: 'test.ltimporter' })],
  [GH.replace('louditude-importer.json', 'test.ltimporter'), source],
  ['https://example.com/evil.json', JSON.stringify({ package: '../../other/x.ltimporter' })],
  ['https://example.com/page.html', '<html>'],
]);
const asked = [];
const fetchImpl = async (url) => {
  asked.push(url);
  return pages.has(url) ? new Response(pages.get(url)) : new Response('', { status: 404 });
};
const found = await lookUp('github.com/me/tool', { fetchImpl });
assert.deepEqual([found.id, found.version, asked.length], [MANIFEST.id, '1.2.0', 1], 'the version is known without the package');
assert.equal((await readPackage(await found.packageText())).manifest.id, MANIFEST.id);
for (const given of ['https://example.com/evil.json', 'https://example.com/page.html', 'https://github.com/me/nothing']) {
  await assert.rejects(lookUp(given, { fetchImpl }), failsWith('notFound'), given);
}
// The catalogue's entry outlives a repository; a chain of moves is not followed.
pages.set('https://example.com/moved.json', JSON.stringify({ movedTo: 'https://github.com/me/tool' }));
pages.set('https://example.com/chain.json', JSON.stringify({ movedTo: 'https://example.com/moved.json' }));
assert.equal((await lookUp('https://example.com/moved.json', { fetchImpl })).address, 'https://github.com/me/tool');
await assert.rejects(lookUp('https://example.com/chain.json', { fetchImpl }), failsWith('notFound'));
await assert.rejects(lookUp('github.com/me/tool', { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }), failsWith('unreachable'));
await assert.rejects(lookUp('gitlab.com/me/tool', { fetchImpl: async () => new Response('Rate limit exceeded', { status: 429 }) }), (error) => {
  assert.equal(error.params.host, 'gitlab.com');
  return failsWith('tooManyRequests')(error);
});

// --- the song draft
const audioFile = new Blob(['audio'], { type: 'audio/mpeg' });
const DRAFT = {
  title: 'A\u0000song', audio: [{ file: audioFile }], score: { file: new Uint8Array([1, 2]), name: 'C:\\x\\score.gp5' },
  parts: [{ name: 'Lead', type: 'guitar', tracks: [0], capo: 2, presets: [{ name: 'Clean' }] }], barStarts: [0, 1.5, 3], extra: 'x',
};
const draft = readSongDraft(DRAFT);
assert.equal(draft.title, 'A song');
assert.equal(draft.score.name, 'score.gp5');
assert.equal(draft.a4, 440);
assert.equal(draft.extra, undefined);
assert.ok(draft.score.file instanceof Blob);
for (const [changes, why] of [
  [{ audio: [{ file: 'https://example.com/a.mp3' }] }, 'an address for a file'],
  [{ score: null }, 'no score'], [{ score: { file: audioFile, name: 'score.exe' } }, 'an unknown score format'],
  [{ parts: [] }, 'no parts'], [{ parts: [{ type: 'toString', tracks: [0] }] }, 'an unknown part type'],
  [{ parts: [{ type: 'bass', tracks: [-1] }] }, 'a track that cannot be'], [{ barStarts: [0, 2, 1] }, 'bars going back'],
  [{ barStarts: [0, NaN] }, 'a bar without a time'],
]) assert.throws(() => readSongDraft({ ...DRAFT, ...changes }), failsWith('badSong'), why);
assert.throws(() => readSongDraft(null), failsWith('badSong'));

// An address that only looks like a known repository: an escaped slash or ".." would lead to another one.
for (const address of [
  'https://github.com/known/tool/blob/..%2F..%2Fother%2Ftool%2FHEAD/louditude-importer.json',
  'https://github.com/known/tool/blob/%2E%2E%2Fother/louditude-importer.json',
  'https://github.com/known/tool/raw/main/..%2Fx.json',
  'https://gitlab.com/known/tool%2F..%2Fother/-/raw/main/louditude-importer.json',
]) {
  assert.throws(() => resolveAddress(address), failsWith('badAddress'), address);
}
assert.equal(resolveAddress('https://github.com/me/tool/blob/a?b/x.json').url.startsWith('https://raw.githubusercontent.com/me/tool/'), true);

// A server that does not say how much it sends is cut off; one that leads away from https is not read.
let sent = 0;
const endless = () => new Response(new ReadableStream({ pull(controller) { sent += 1; controller.enqueue(new Uint8Array(16384)); } }));
await assert.rejects(lookUp('github.com/me/tool', { fetchImpl: async () => endless() }), failsWith('tooBig'));
assert.ok(sent < 10, `stopped after ${sent} pieces`);
await assert.rejects(lookUp('github.com/me/tool', { fetchImpl: async () => Object.defineProperty(new Response('{}'), 'url', { value: 'http://192.168.0.1/' }) }), failsWith('unreachable'));

// Direction characters in what an importer says.
assert.equal(cleanText('a\u202eb\u061cc\nd'), 'a b c d');

assert.throws(() => readSongDraft({ ...draft, audio: [] }), failsWith('noAudio'));

// The window an importer describes: known elements and fields only, with limits.
const cover = new Blob(['x'], { type: 'image/png' });
const shown = readWindow({
  title: 'Pick', extra: 1, wide: 'yes',
  content: [
    'Plain\u202e text', false, '',
    { type: 'text', value: 'abc', change: 4, onclick: 'x' },
    { type: 'row', content: [{ type: 'image', file: { blob: 1 } }, { type: 'image', file: { blob: 2 } }] },
    { type: 'choice', options: ['a', { value: 'b', note: 'n', image: { blob: 1 } }], value: 'b' },
    { type: 'table', columns: ['Track', { title: 'Kind', width: 90 }], rows: [['Lead', { type: 'switch', value: 1, change: 5 }]] },
  ],
  buttons: [null, { label: 'Go', primary: true, click: 7 }, { label: 'No call', click: 'alert(1)' }],
}, new Map([[1, cover]]));
assert.deepEqual([shown.title, shown.wide, shown.extra], ['Pick', false, undefined]);
assert.deepEqual(shown.content.map(({ type, key }) => `${type}@${key}`), ['paragraph@0', 'text@3', 'row@4', 'choice@5', 'table@6'], 'gaps keep the places');
assert.equal(shown.content[0].text, 'Plain text');
assert.deepEqual([shown.content[1].value, shown.content[1].change, shown.content[1].onclick], ['abc', 4, undefined]);
assert.deepEqual(shown.content[2].content.map(({ file }) => file), [cover, null], 'only files it announced');
assert.deepEqual(shown.content[3].options.map(({ label, image }) => [label, image]), [['a', null], ['b', cover]]);
assert.deepEqual(shown.content[4].rows[0].map(([cell]) => cell.type), ['paragraph', 'switch']);
assert.equal(shown.content[4].rows[0][1][0].value, false, 'a switch is true or false');
assert.deepEqual(shown.buttons.map(({ label, click }) => [label, click]), [['Go', 7], ['No call', null]]);
let deep = { type: 'row', content: [] };
for (let i = 0; i < 20; i++) deep = { type: 'row', content: [deep] };
for (const content of [
  'x',
  [{ type: 'html', html: '<b>' }],
  [{ type: 'choice', options: 'x' }],
  [{ type: 'choices', options: ['a', 'a'] }],
  [deep],
  Array(10001).fill('x'),
]) {
  assert.throws(() => readWindow({ content }), failsWith('failed'));
}
assert.throws(() => readWindow(null), failsWith('failed'));

console.log('importer-package: all checks passed');
