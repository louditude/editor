/**
 * For the tests of importers: runs a packed script the way the editor does, in a worker that has no page and no Node, and
 * reads its song draft as the editor does.
 */
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { INSTRUMENT_TYPE } from '../src/constants/instrumentTypes.js';
import { readWindow } from '../src/importers/importerWindow.js';
import { readSongDraft } from '../src/importers/songDraft.js';
import { ScoreDataExtractor } from '../src/services/ScoreDataExtractor.js';
import { fitToRecording } from '../src/services/fit-to-recording.js';
import { loadScoreHeadless } from '../src/utils/loadScoreHeadless.js';

/** The importer's side of src/importers/frame.js, without Node's own globals. Sound: 16-bit WAV, or `decode`. */
const PRELUDE = `
const { parentPort } = require('node:worker_threads');
let handler;
globalThis.self = globalThis;
globalThis.console = { log() {}, warn() {}, error() {}, info() {} };
globalThis.louditude = { api: 1, onImport(callback) { handler = callback; } };
const strip = (value) => JSON.parse(JSON.stringify(value, (key, entry) => (entry instanceof Blob ? { blob: entry.size } : entry)));
const waiting = [];
const decodeAudio = async (file) => {
  const bytes = await file.arrayBuffer();
  if (new DataView(bytes).getUint32(0) !== 0x52494646) return new Promise((resolve) => { waiting.push(resolve); parentPort.postMessage({ decode: bytes }); });
  const [view, pcm] = [new DataView(bytes), new Int16Array(bytes, 44)];
  const count = view.getUint16(22, true);
  return { sampleRate: view.getUint32(24, true), channels: Array.from({ length: count }, (_, channel) => Float32Array.from({ length: pcm.length / count }, (_, index) => pcm[index * count + channel] / 32768)) };
};
parentPort.on('message', async ({ answers, decoded, file = null, batch = null, ...message }) => {
  if (decoded) return waiting.shift()(decoded);
  try {
    const draft = await handler({ ...message, file, batch, progress() {}, decodeAudio, dialog: (view, data) => new Promise((resolve, reject) => {
      (async () => {
        let done = false;
        const window = () => view(data, { close: (value) => { done = true; resolve(value); }, draw() {} });
        for (const answer of answers) {
          Object.assign(data, answer.set);
          if (answer.run) new Function('data', answer.run)(data);
          const shown = window();
          parentPort.postMessage({ window: strip(shown) });
          const button = shown.buttons.find((entry) => entry.primary);
          if (button.disabled) throw new Error('its button is off');
          await button.click();
          if (done) return;
        }
        throw new Error('the windows go on');
      })().catch(reject);
    }) });
    parentPort.postMessage({ draft });
  } catch (error) { parentPort.postMessage({ error: error.message }); }
});
for (const name of ['process', 'Buffer', 'fetch', 'global']) globalThis[name] = undefined;
(function (require, module, exports) {
`;

/**
 * @param {string} code - the packed script
 * @param {string} importId
 * @param {Array<{ set?: object, run?: string }>} answers - what the author does in each window before pressing its main
 *   button: fields to fill in, code that changes `data`
 * @param {{ language?: string, file?: File, batch?: object, decode?: (bytes: Uint8Array) => Promise<object> }} [options] -
 *   `decode`: reads what is no WAV, { sampleRate, channels }
 * @returns {Promise<{ draft: object, windows: Array<object> }>} rejects with the importer's message and the `windows` so far
 */
export function runImport(code, importId, answers, { language = 'en', file = null, batch = null, decode = null } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(`${PRELUDE}${code}\n})();`, { eval: true });
    const windows = [];
    const finish = (settle, value) => worker.terminate().then(() => settle(value));
    worker.on('error', (error) => finish(reject, error));
    worker.on('message', async ({ window, draft, error, decode: bytes }) => {
      try {
        if (bytes) {
          worker.postMessage({ decoded: await decode(new Uint8Array(bytes)) });
          return;
        }
        if (window) {
          readWindow(window);
          windows.push(window);
        } else if (error) finish(reject, Object.assign(new Error(error), { windows }));
        else finish(resolve, { draft: batch?.song === null ? draft : readSongDraft(draft), windows });
      } catch (problem) {
        finish(reject, problem);
      }
    });
    worker.postMessage({ answers, file, batch, importId, language, edition: 'light' });
  });
}

/** The parts as the editor builds them from the draft (SongDraftImportService.js), without its store. */
export async function editorNotes(draft) {
  const { score, tickCache } = loadScoreHeadless(new Uint8Array(await draft.score.file.arrayBuffer()));
  const extractor = new ScoreDataExtractor();
  // One entry for every track: the hands of a keys part are tracks of their own.
  const instruments = draft.parts.flatMap(({ type, tracks }) => tracks.map((index) => {
    const track = score.tracks[index];
    const tuning = type === INSTRUMENT_TYPE.PIANO || type === INSTRUMENT_TYPE.DRUMS ? [] : extractor.extractTuning(track);
    return { type, tuning, notes: extractor.extractNotes(track, score, tickCache, tuning, null), measures: extractor.extractMeasures(score, tickCache).slice() };
  }));
  const beats = extractor.extractBeats(score, tickCache);
  assert.equal(beats.length, draft.barStarts.length, 'a time for every bar');
  fitToRecording({ beats, instruments, originalMeasureStarts: draft.barStarts });
  // Every bar of every voice is exactly full.
  for (const track of score.tracks) {
    for (const bar of track.staves[0].bars) {
      // As written: played, a grace note takes its time from the beat before.
      const filled = bar.voices[0].beats.filter(({ graceType }) => !graceType).reduce((sum, beat) => sum + beat.displayDuration, 0);
      assert.ok(Math.abs(filled - bar.masterBar.calculateDuration()) <= 4, `${track.name}, bar ${bar.index + 1}: ${filled} of ${bar.masterBar.calculateDuration()} ticks`);
    }
  }
  return { score, instruments: instruments.map((entry) => ({ ...entry, list: entry.notes.flatMap(({ g }) => g).sort((a, b) => a.time - b.time) })) };
}
