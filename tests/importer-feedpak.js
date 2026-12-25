/**
 * The FeedPak importer (importers/feedpak): builds it, writes a song package with known notes, runs the packed script on
 * it in a worker that has no page and no Node, and checks that the editor reads the same notes at the same times.
 *
 *   node tests/importer-feedpak.js [song packages …]
 *
 * With files: every one is imported and each note of its charts is looked for in the result (packages are never part of
 * the repository).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import YAML from 'yaml';
import { buildImporter } from '../importers/feedpak/build.mjs';
import { INSTRUMENT_TYPE } from '../src/constants/instrumentTypes.js';
import { readPackage } from '../src/importers/packageFormat.js';
import { encodeWav } from '../src/utils/encodeWav.js';
import { editorNotes, runImport as runPacked } from './importer-harness.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const print = console.log;
console.log = console.warn = () => {};

const near = (actual, wanted, what, error = 0.006) => assert.ok(Math.abs(actual - wanted) < error, `${what}: ${actual}, expected ${wanted}`);

// ---- the packed importer -----------------------------------------------------------------------------------------

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'importer-feedpak-'));
const { packageFile } = await buildImporter({ outDir });
const { manifest: about, code } = await readPackage(fs.readFileSync(packageFile, 'utf8'));
fs.rmSync(outDir, { recursive: true, force: true });
assert.deepEqual([about.editions, about.imports[0].extensions], [['full', 'light'], ['.feedpak']]);
assert.doesNotMatch(code, /rocksmith|psarc|ubisoft|rock ?band/i, 'nothing of another product inside');
const locales = path.join(root, 'importers/feedpak/locales');
for (const file of fs.readdirSync(locales).filter((name) => name !== 'context.json')) {
  assert.doesNotMatch(fs.readFileSync(path.join(locales, file), 'utf8'), /rocksmith|ubisoft|rock ?band|slopsmith|cdlc/i, `${file}: the importer's texts name no other product`);
}
const runImport = (file, answers = [{}], options = {}) => runPacked(code, 'feedpak', answers, { file, ...options });

// ---- a package ---------------------------------------------------------------------------------------------------

const RATE = 8000;
const SECONDS = 24;
/** A tone; it sounds between `from` and `to` seconds. */
const tone = (hz, level, from = 0, to = SECONDS) => Float32Array.from({ length: RATE * SECONDS }, (_, index) => (index >= from * RATE && index < to * RATE ? level * Math.sin((2 * Math.PI * hz * index) / RATE) : 0));
const mixed = (...tones) => tones[0].map((_, index) => tones.reduce((sum, samples) => sum + samples[index], 0));
const wav = async (samples) => new Uint8Array(await encodeWav(samples, samples, RATE).arrayBuffer());
const [guitarSound, bassSound, strings] = [tone(440, 0.2), tone(110, 0.3), tone(700, 0.2, 12)];

/** Beats: an upbeat, 1-4 in 4/4 at 120, 5 in 3/4, 6-7 in 6/8 with a beat for every eighth, 8-10 in 4/4 played unevenly. */
const beats = [];
const starts = [];
{
  let time = 0.5;
  const bar = (count, step, measure) => {
    starts[measure] = time;
    for (let beat = 0; beat < count; beat += 1) {
      beats.push({ time: Math.round(time * 1e6) / 1e6, measure: beat ? -1 : measure });
      time += typeof step === 'function' ? step(beat) : step;
    }
  };
  beats.push({ time, measure: -1 });
  time = 1;
  for (let measure = 1; measure <= 4; measure += 1) bar(4, 0.5, measure);
  bar(3, 0.5, 5);
  bar(6, 0.25, 6);
  bar(6, 0.25, 7);
  for (let measure = 8; measure <= 10; measure += 1) bar(4, (beat) => [0.5, 0.52, 0.47, 0.51][beat], measure);
}
const timeSignatures = [{ time: 0, ts: [4, 4] }, { time: starts[5], ts: [3, 4] }, { time: starts[6], ts: [6, 8] }, { time: starts[8], ts: [4, 4] }];
/** Seconds of a place in one of the even bars, counted in quarters. */
const at = (bar, quarter = 0) => Math.round((starts[bar] + quarter * 0.5) * 1e6) / 1e6;

const guitar = {
  tuning: [-2, 0, 0, 0, 0, 0], capo: 0,
  templates: [{ name: 'Em', displayName: 'Em', fingers: [-1, 2, 3, -1, -1, -1], frets: [0, 2, 2, 0, 0, 0] }, { name: '', frets: [3, 5, 5, -1, -1, -1] }],
  chords: [
    { t: at(1), id: 0, notes: [0, 2, 2, 0, 0, 0].map((f, s) => ({ s, f, sus: 0.9 })) },
    { t: at(1, 2), id: 0 }, // no notes of its own: the shape's
    { t: at(1, 3), id: 1, notes: [{ s: 0, f: 3 }, { s: 1, f: 5, pm: true }, { s: 2, f: 5 }] },
  ],
  notes: [
    { t: 0.5, s: 0, f: 0, sus: 0.4 }, // the upbeat
    { t: at(2), s: 2, f: 5, sus: 0.25 }, { t: at(2, 0.5), s: 2, f: 7, sus: 0.25, ho: true }, { t: at(2, 1), s: 2, f: 5, sus: 0.4, po: true }, // a chain
    { t: at(2, 2), s: 3, f: 7, sus: 0.5, bn: 2, bnv: [{ t: 0, v: 0 }, { t: 0.25, v: 2 }, { t: 0.5, v: 2 }] },
    { t: at(2, 3), s: 3, f: 9, sus: 0.45, bn: 1, bt: 2 }, // a pre-bend without a curve
    { t: at(3), s: 1, f: 3, sus: 0.25, sl: 5 }, { t: at(3, 0.5), s: 1, f: 5, sus: 0.25 }, // to a struck note
    { t: at(3, 1), s: 1, f: 5, sus: 0.25, sl: 8, ln: true }, { t: at(3, 1.5), s: 1, f: 8, sus: 0.25 }, // to one that is not
    { t: at(3, 2), s: 1, f: 10, sus: 0.5, sl: 7 }, // to a fret without a note
    { t: at(3, 3), s: 1, f: 12, sus: 0.45, slu: 3 },
    { t: at(4), s: 0, f: 5, sus: 0.5, ln: true }, { t: at(4, 1), s: 0, f: 5, sus: 0.45 }, // one long note in two pieces
    { t: at(4, 2), s: 4, f: 12, hm: true, sus: 0.2 }, { t: at(4, 2.5), s: 4, f: 5, hp: true, vb: true, sus: 0.2 },
    { t: at(4, 3), s: 5, f: 5, mt: true }, { t: at(4, 3.5), s: 5, f: 15, tp: true, sus: 0.2 },
    { t: at(5), s: 5, f: 3, ac: true, pkd: 0, fg: 2, sus: 0.2 }, { t: at(5, 1), s: 5, f: 3, pkd: 1, tr: true, sus: 0.4 },
    { t: at(5, 2), s: 4, f: 8, ho: true, sus: 0.2 }, // nothing to hammer from: tapped
    { t: at(6), s: 3, f: 2, sus: 0.7 }, { t: at(6, 1.5), s: 3, f: 4, sus: 0.7 },
    { t: beats.find(({ measure }) => measure === 8).time + 0.5, s: 0, f: 1, sus: 0.1 }, // the second of the uneven beats
    { t: 99, s: 0, f: 77 }, { t: 'x', s: 0, f: 1 }, null, // rubbish
  ],
  tones: { base: 'Song_clean', changes: [{ t: at(3), name: 'Song_dist' }, { t: at(5), name: 'Song_clean' }] },
};
const bass = {
  tuning: [0, 0, 0, 0, 0, 0], capo: 2, centOffset: -1200, // six strings written for four, an octave down
  // Only levels of difficulty: the hardest one counts.
  phrases: [
    { start_time: 0, end_time: at(3), levels: [{ difficulty: 0, notes: [{ t: at(1), s: 0, f: 0 }] }, { difficulty: 1, notes: [{ t: at(1), s: 0, f: 0, sus: 0.4 }, { t: at(1, 1), s: 1, f: 5, sus: 0.4, slp: true }, { t: at(1, 2), s: 1, f: 7, plk: true }] }] },
    { start_time: at(3), end_time: 99, levels: [{ difficulty: 0, notes: [{ t: at(3), s: 3, f: 4, sus: 1 }] }] },
  ],
};
const wire = (t, midi, sus, hand) => ({ t, s: Math.floor(midi / 24), f: midi % 24, sus, ...(hand && { hand }) });
const keys = { notes: [wire(at(1), 72, 0.4, 'rh'), wire(at(1), 48, 1.9, 'lh'), wire(at(1, 1), 76, 0.4, 'rh'), wire(at(1, 2), 60, 0.4)] };
const organ = {
  version: 1, instrument: 'piano', staves: [{ id: 'rh', clef: 'G2' }, { id: 'lh', clef: 'F4' }],
  measures: [
    { idx: 1, t: at(1), ts: [4, 4], staves: {
      rh: { voices: [{ beats: [
        { t: at(1), dur: 32, grace: 'p', notes: [{ midi: 90 }] }, { t: at(1), dur: 4, dot: 1, notes: [{ midi: 64 }, { midi: 67 }] }, // ink only
        { t: at(1, 1.25), dur: 32, grace: 'a', notes: [{ midi: 63 }] }, { t: at(1, 1.5), dur: 8, notes: [{ midi: 65 }] }, // one that is played
        ...[0, 1, 2].map((place) => ({ t: at(1, 2 + place / 3), dur: 8, tu: [3, 2], notes: [{ midi: 70 + place }] })), { t: at(1, 3), dur: 4, notes: [{ midi: 60 }] },
      ] }] },
      lh: { voices: [{ beats: [{ t: at(1), dur: 1, notes: [{ midi: 40 }] }] }] },
    } },
    { idx: 2, t: at(2), staves: { rh: { voices: [{ beats: [{ t: at(2), dur: 4, notes: [{ midi: 60, tied: true }] }, { t: at(2, 1), dur: 4, rest: true, notes: [] }] }] } } },
  ],
};
const hit = (t, p, more = {}) => ({ t, p, v: 100, ...more });
const kit = { version: 1, name: 'Drums', kit: [], hits: [
  hit(at(1), 'kick'), hit(at(1), 'crash_l', { v: 127 }), hit(at(1, 1), 'snare', { g: true, v: 30 }), hit(at(1, 2), 'snare', { f: true }), hit(at(1, 3), 'crash_r', { k: 80 }),
  hit(at(2), 'hh_closed'), hit(at(2, 0.5), 'hh_open'), hit(at(2, 1), 'hh_pedal'), hit(at(2, 2), 'tom_floor'), hit(at(2, 3), 'ride_bell'), hit(at(2, 3), 'cowbell'),
] };
const syllables = [['Hel-', 1], ['lo', 1.25], ['there+', 1.5], ['Sec-', 3], ['ond+', 3.25]].map(([w, t]) => ({ t, d: 0.2, w }));

const files = {
  'arrangements/guitar.json': guitar, 'arrangements/bass.json': bass, 'arrangements/keys.json': keys, 'notation_organ.json': organ, 'drums.json': kit,
  'song_timeline.json': { version: 1, beats, time_signatures: timeSignatures, sections: [{ time: at(1), name: 'intro' }, { time: at(3) + 0.02, name: 'pre_chorus' }] },
  'lyrics.json': syllables, 'lyrics_es.json': syllables.map((entry) => ({ ...entry, w: entry.w.toUpperCase() })), 'pitch.json': { version: 1, notes: [{ t: 1, d: 0.2, midi: 60 }, { t: 1.5, d: 0.2, midi: 64 }] },
  'keys.json': { version: 1, events: [{ t: 0, key: 'Em', scale: 'natural_minor' }, { t: at(3), key: 'Bb', scale: 'major' }, { t: at(5), key: 'D', scale: 'dorian' }] },
  'cover.png': Uint8Array.from([137, 80, 78, 71]),
};
const song = {
  feedpak_version: '1.19.0', title: 'Song', artist: 'Band', album: 'Album', year: 1999, duration: SECONDS, language: 'en', cover: 'cover.png',
  authors: [{ name: 'Ann', role: 'charter' }, { name: 'Bob' }],
  arrangements: [
    { id: 'lead', name: 'Lead', file: 'arrangements/guitar.json', type: 'guitar' },
    { id: 'bass', name: 'Bass', file: 'arrangements/bass.json' },
    { id: 'keys', name: 'Piano', file: 'arrangements/keys.json', type: 'piano' },
    { id: 'organ', name: 'Organ', notation: 'notation_organ.json', type: 'piano' },
    { id: 'drums', name: 'Drums', drum_tab: 'drums.json', type: 'drums' },
    { id: 'sung', name: 'Vocals', file: 'arrangements/none.json', type: 'vocals' },
  ],
  drum_tab: 'drums.json',
  stems: [{ id: 'full', file: 'stems/full.wav', default: false }, { id: 'guitar', file: 'stems/guitar.wav', default: true }, { id: 'bass', file: 'stems/bass.wav', default: true }, { id: 'click', file: 'stems/click.wav', default: false }],
  keys: 'keys.json', song_timeline: 'song_timeline.json', vocal_pitch: 'pitch.json', lyrics: 'lyrics.json',
  lyric_tracks: [{ id: 'main', file: 'lyrics.json', language: 'en', kind: 'original', name: 'Original' }, { id: 'es', file: 'lyrics_es.json', language: 'es', kind: 'translation' }],
};
const sounds = { 'stems/full.wav': await wav(mixed(guitarSound, bassSound, strings)), 'stems/guitar.wav': await wav(guitarSound), 'stems/bass.wav': await wav(bassSound), 'stems/click.wav': await wav(tone(1000, 0.5)) };

/** @param {object} [manifest] - over `song` @param {Record<string, any>} [more] - over the files; null takes one out */
async function writePack(manifest = {}, more = {}, folder = '') {
  const zip = new JSZip();
  zip.file(`${folder}manifest.yaml`, typeof manifest === 'string' ? manifest : YAML.stringify({ ...song, ...manifest }));
  for (const [name, data] of Object.entries({ ...files, ...sounds, ...more })) {
    if (data) zip.file(folder + name, data instanceof Uint8Array || typeof data === 'string' ? data : JSON.stringify(data));
  }
  return new File([await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })], 'song.feedpak');
}

// ---- the whole song ----------------------------------------------------------------------------------------------

const file = await writePack();
const { draft, windows } = await runImport(file);
assert.equal(windows[0].title, 'Band — Song');
const labels = (window) => window.content.filter((element) => element?.type === 'switch').map(({ label }) => label);
assert.deepEqual(labels(windows[0]), ['Lead', 'Bass', 'Piano', 'Organ', 'Drums', 'Use the stems inside the package: Guitar, Bass'], 'the drums once, no singer, no click');
assert.deepEqual([draft.title, draft.artist, draft.album, draft.year, draft.credits, draft.notice, draft.cover.type, draft.a4], ['Song', 'Band', 'Album', '1999', 'Ann, Bob', '', 'image/png', 440]);
assert.deepEqual(draft.parts.map(({ name, type, tracks, hands }) => [name, type, tracks, hands ?? []]), [
  ['Lead', INSTRUMENT_TYPE.GUITAR, [0], []], ['Bass', INSTRUMENT_TYPE.BASS, [1], []], ['Piano', INSTRUMENT_TYPE.PIANO, [2, 3], ['R', 'L']], ['Organ', INSTRUMENT_TYPE.PIANO, [4, 5], ['R', 'L']], ['Drums', INSTRUMENT_TYPE.DRUMS, [6], []],
]);

// The bars: an upbeat of one beat, then where the package has them.
const { score, instruments } = await editorNotes(draft);
assert.deepEqual(score.masterBars.map((bar) => `${bar.timeSignatureNumerator}/${bar.timeSignatureDenominator}`), ['1/4', '4/4', '4/4', '4/4', '4/4', '3/4', '6/8', '6/8', '4/4', '4/4', '4/4']);
[0.5, ...starts.slice(1)].forEach((time, index) => near(draft.barStarts[index], time, `bar ${index}`, 1e-5));
assert.deepEqual(score.masterBars.filter((bar) => bar.section).map((bar) => [bar.index, bar.section.text]), [[1, 'Intro'], [3, 'Pre-chorus']]);

const keySignatures = (read) => read.tracks[0].staves[0].bars.map((bar) => bar.keySignature);
assert.deepEqual(keySignatures(score), [1, 1, 1, -2, -2, 0, 0, 0, 0, 0, 0], 'E minor, B flat major, D dorian');

const [lead, low, right, left, organRight, organLeft, drums] = instruments.map(({ list }) => list);
const noteAt = (list, time, string) => {
  const found = list.filter((note) => Math.abs(note.time - time) < 0.006 && (string === undefined || note.string === string));
  assert.equal(found.length, 1, `one note at ${time}, string ${string}`);
  return found[0];
};
const onString = (time, s) => noteAt(lead, time, s + 1);
assert.deepEqual([...instruments[0].tuning].reverse(), [38, 45, 50, 55, 59, 64], 'drop D');
assert.deepEqual(lead.filter(({ time }) => Math.abs(time - at(1)) < 0.006).map(({ midi }) => midi).sort((a, b) => a - b), [38, 47, 52, 55, 59, 64]);
assert.equal(lead.filter(({ time }) => Math.abs(time - at(1, 2)) < 0.006).length, 6, 'a chord without notes is played as its shape');
assert.ok(onString(at(1, 3), 1).palmMuted);
assert.deepEqual([0, 1, 2, 3].map((s) => onString(at(1), s).leftFingering ?? null), [null, 2, 3, null], 'the fingers of the shape');
near(onString(0.5, 0).time, 0.5, 'the upbeat');
assert.ok([0, 0.5, 1].every((beat) => onString(at(2, beat), 2).hopo), 'both ends of a hammer-on and a pull-off');
near(onString(at(2), 2).duration, 0.25, 'its length');
const [bent, pre] = [onString(at(2, 2), 3), onString(at(2, 3), 3)];
assert.deepEqual([bent.bendValues, pre.bendValues], [[{ position: 0, step: 0 }, { position: 0.5, step: 2 }, { position: 1, step: 2 }], [{ position: 0, step: 1 }, { position: 1, step: 1 }]], 'a bend that is held, a pre-bend');
const slideAt = (beat) => { const { slideType, slideOutType, slideTarget } = onString(at(3, beat), 1); return [slideType, slideOutType, slideTarget]; };
assert.deepEqual([slideAt(0), slideAt(1)], [['toNext', 1, 5], ['toNext', 2, 8]], 'to a struck note, and to one that is not');
assert.deepEqual([slideAt(2), onString(at(3, 2.5), 1).fret], [['toNext', 2, 7], 7], 'a landing of its own');
assert.equal(slideAt(3)[0], 'unpitchDown');
near(onString(at(4), 0).duration, 0.95, 'two pieces of one note', 0.06);
assert.ok(!lead.some((note) => Math.abs(note.time - at(4, 1)) < 0.006 && note.string === 1), 'the second piece is not struck');
const [harmonic, pinch, dead, tapped, accent, tremolo, alone] = [[at(4, 2), 4], [at(4, 2.5), 4], [at(4, 3), 5], [at(4, 3.5), 5], [at(5), 5], [at(5, 1), 5], [at(5, 2), 4]].map(([time, s]) => onString(time, s));
assert.deepEqual([harmonic.harmonic, pinch.pinchHarmonic, Boolean(pinch.vibrato), dead.muted, tapped.tapped, accent.accent, accent.pickDirection, tremolo.pickDirection, Boolean(tremolo.tremolo), alone.tapped], [true, true, true, true, true, true, 'down', 'up', true, true]);
near(noteAt(lead, starts[8] + 0.5).time, starts[8] + 0.5, 'an uneven beat');
assert.equal(lead.length, 40 - 1, 'nothing more');
assert.deepEqual([...new Set(score.tracks[0].staves[0].bars.flatMap((bar) => bar.voices[0].beats).map((beat) => beat.chord?.name).filter(Boolean))], ['Em']);
assert.deepEqual(draft.parts[0].presets.map(({ timestamps }) => timestamps.map((time) => Math.round(time * 100) / 100)), [[0, at(5)], [at(3)]], 'two sounds, one of them twice');

assert.deepEqual([...instruments[1].tuning].reverse(), [16, 21, 26, 31], 'four strings, an octave down');
assert.equal(draft.parts[1].capo || score.tracks[1].staves[0].capo, 2);
assert.deepEqual(low.map(({ fret }) => fret), [0, 3, 5, 2], 'frets from the capo');
assert.deepEqual([noteAt(low, at(1, 1)).slapped, noteAt(low, at(1, 2)).popped], [true, true]);

assert.deepEqual([right.map(({ midi }) => midi), left.map(({ midi }) => midi)], [[72, 76], [48, 60]], 'the note without a hand goes to the nearer one');
near(left[0].duration, 1, 'cut by nothing but the next note of its key', 1);
assert.deepEqual([organRight.map(({ midi }) => midi), organLeft.map(({ midi }) => midi)], [[64, 67, 63, 65, 70, 71, 72, 60], [40]]);
near(organRight.at(-1).duration, 1, 'tied over the bar line');
near(organRight[5].time, at(1, 2 + 1 / 3), 'a triplet');
near(organRight[2].duration, 0.125, 'a grace note ends where its main note begins');
near(organLeft[0].duration, 2, 'a whole note');

const drumsAt = (time) => drums.filter((note) => Math.abs(note.time - time) < 0.006).map(({ piece, hihat, art, ghost, flam, accent }) => [piece, hihat, art, ghost && 'ghost', flam && 'flam', accent && 'accent'].filter(Boolean).join(' ')).sort();
assert.deepEqual([at(1), at(1, 1), at(1, 2), at(1, 3)].map(drumsAt), [['crash accent', 'kick'], ['snare ghost'], ['snare flam'], ['crash choke']]);
assert.deepEqual([at(2), at(2, 0.5), at(2, 1), at(2, 2), at(2, 3)].map(drumsAt), [['hihat closed'], ['hihat open'], ['hihat pedal'], ['tom3'], ['ride bell']], 'no cowbell in the kit');
assert.equal(drums.length, 10);

assert.deepEqual(draft.lyrics.map(({ name, lang }) => [name, lang]), [['Vocals', 'en'], ['Vocals (translation)', 'es']]);
assert.deepEqual(draft.lyrics[0].lines.map((line) => line.syllables.map(({ text, join, midi }) => [text, Boolean(join), midi])), [[['Hel', true, 60], ['lo', false, undefined], ['there', false, 64]], [['Sec', true, undefined], ['ond', false, undefined]]]);

// The stems, and what the full mix has beyond them.
assert.deepEqual([draft.audio.map(({ name }) => name), draft.stems], [['Guitar', 'Bass', 'Other'], null]);
const rest = new Int16Array(await draft.audio[2].file.slice(44).arrayBuffer());
const wrong = strings.reduce((most, value, index) => Math.max(most, Math.abs(rest[index * 2] / 32768 - value)), 0);
assert.ok(wrong < 0.001, `the rest is off by ${wrong}`);

// ---- choices -----------------------------------------------------------------------------------------------------

const stems = { split: true, guitars: false, moves: {} };
const whole = await runImport(file, [{ set: { useStems: false, stems }, run: "data.song.played[2].on = data.song.played[3].on = false" }]);
assert.deepEqual([whole.draft.audio.map(({ name }) => name), whole.draft.stems.split, whole.draft.parts.map(({ name }) => name)], [['Full song'], true, ['Lead', 'Bass', 'Drums']]);
assert.ok(whole.windows[0].content.some((element) => element?.type === 'stems'));
const names = async (manifest, more) => (await runImport(await writePack(manifest, more))).draft;
const stemOf = (id) => song.stems.find((stem) => stem.id === id);
assert.deepEqual((await names({}, { 'stems/full.wav': await wav(mixed(guitarSound, bassSound)) })).audio.map(({ name }) => name), ['Guitar', 'Bass'], 'stems that are the whole mix');
const foreign = await names({}, { 'stems/full.wav': await wav(strings) });
assert.deepEqual([foreign.audio.map(({ name }) => name), foreign.notice], [['Full song'], 'The stems in this package are not parts of its full mix, so only the full mix came along.']);
assert.deepEqual((await names({ stems: [stemOf('guitar'), stemOf('bass')] })).audio.map(({ name }) => name), ['Guitar', 'Bass'], 'no full mix');
assert.deepEqual((await names({ stems: [stemOf('full'), stemOf('bass')] })).audio.map(({ name }) => name), ['Bass', 'Other'], 'one stem');
const voices = { stems: [...song.stems, { id: 'vocals_en', file: 'stems/vocals.wav', default: 'on' }, { id: 'vocals_ja', file: 'stems/guitar.wav', default: 'off' }], lyric_tracks: song.lyric_tracks };
const sung = await names(voices, { 'stems/vocals.wav': await wav(strings) });
assert.deepEqual([sung.audio.map(({ name }) => name), sung.lyrics.map(({ audioIds }) => audioIds), draft.lyrics[0].audioIds], [['Guitar', 'Bass', 'Vocals'], [[2], [2]], []], 'the voice in another language stays out, the words know their stem');

// ---- one of many files -------------------------------------------------------------------------------------------

const { draft: options, windows: none } = await runPacked(code, 'feedpak', [], { batch: { song: null } });
const batched = await runImport(file, [], { batch: { song: 0, options } });
assert.deepEqual([none.length, batched.windows.length, batched.draft.stems, batched.draft.barStarts, batched.draft.parts], [0, 0, null, draft.barStarts, draft.parts]);

// ---- packages written in other ways ------------------------------------------------------------------------------

/** The bars and the notes of a package that must come out as the first one. */
const sameNotes = async (pack, what) => {
  const other = await editorNotes((await runImport(pack)).draft);
  assert.deepEqual(other.instruments[0].list.map(({ time, midi }) => [Math.round(time * 1000), midi]), lead.map(({ time, midi }) => [Math.round(time * 1000), midi]), what);
};
let measure = -1;
const numbered = beats.map((beat) => ({ time: beat.time, measure: beat.measure >= 0 ? (measure = beat.measure) : measure }));
await Promise.all([
  sameNotes(await writePack({ song_timeline: undefined }, { 'arrangements/guitar.json': { ...guitar, beats: numbered, time_signatures: timeSignatures } }), 'every beat with the number of its bar, inside a part'),
  sameNotes(await writePack({}, { 'arrangements/guitar.json': `\uFEFF// a comment\n${JSON.stringify(guitar).replace('"capo"', '/* another */ "capo"')}` }), 'comments in JSON'),
  sameNotes(await writePack({}, {}, 'Song/'), 'everything in a folder'),
]);
const other = await names({ song_timeline: undefined, arrangements: [{ ...song.arrangements[0], centOffset: 50 }, { id: 'x', name: 'Lost', file: '../secret.json', type: 'guitar' }] }, { 'arrangements/guitar.json': { ...guitar, capo: 3 } });
assert.deepEqual([...new Set(keySignatures((await editorNotes(await names({ keys: undefined }, { 'notation_organ.json': { ...organ, measures: organ.measures.map((bar, index) => ({ ...bar, ks: index ? 3 : -1 })) } }))).score))], [-1, 3], 'the key from the staves');
near(other.a4, 440 * 2 ** (50 / 1200), 'tuned a quarter tone up', 1e-6);
assert.match(other.notice, /^The package says nothing about its beats.*Could not be read: Lost\.$/);
assert.deepEqual((await editorNotes(other)).instruments[0].list.filter(({ time }) => Math.abs(time - at(2)) < 0.02).map(({ fret }) => fret), [5], 'a note behind the capo: the frets are counted from it');

// ---- files that are something else -------------------------------------------------------------------------------

await Promise.all([
  assert.rejects(runImport(new File(['hello'], 'x.feedpak')), /not a FeedPak song/),
  assert.rejects(runImport(new File([await new JSZip().file('a.txt', 'a').generateAsync({ type: 'uint8array' })], 'x.feedpak')), /not a FeedPak song/),
  assert.rejects(runImport(await writePack('title: [')), /damaged/),
  assert.rejects(runImport(await writePack({ feedpak_version: '2.0.0' })), /newer version of the format/),
  assert.rejects(runImport(await writePack({ stems: [] })), /no recording/),
  assert.rejects(runImport(await writePack({ arrangements: [], drum_tab: undefined })), ({ message, windows: shown }) => /button is off/.test(message) && shown[0].content.some((element) => element?.kind === 'warning')),
  assert.rejects(runImport(await writePack({ arrangements: [], drum_tab: undefined }), [], { batch: { song: 0, options: {} } }), /nothing to import/),
]);

// ---- real packages (pass .feedpak files as CLI arguments) --------------------------------------------------------

let decode;
try {
  const { decodeOggVorbis, readOggInfo } = await import('../importers/conpack/oggVorbis.js');
  decode = async (bytes) => {
    const parts = [];
    await decodeOggVorbis(bytes, (channels) => { parts.push(channels.map((channel) => channel.slice())); });
    const length = parts.reduce((sum, [first]) => sum + first.length, 0);
    const channels = parts[0].map(() => new Float32Array(length));
    let place = 0;
    for (const part of parts) {
      part.forEach((samples, index) => channels[index].set(samples, place));
      place += part[0].length;
    }
    return { sampleRate: readOggInfo(bytes).sampleRate, channels };
  };
} catch {
  if (process.argv.length > 2) console.warn('ogg decoder unavailable — real-file tests skipped');
}

for (const name of process.argv.slice(2)) {
  const source = new File([fs.readFileSync(name)], path.basename(name));
  try {
    const zip = await JSZip.loadAsync(fs.readFileSync(name));
    const manifest = YAML.parse(await zip.file('manifest.yaml').async('string'));
    const { draft: got } = await runImport(source, [{}], { decode });
    const { instruments: read } = await editorNotes(got);
    const report = [];
    for (const part of got.parts) {
      const entry = manifest.arrangements.find((candidate) => candidate.name === part.name);
      const chart = JSON.parse(await zip.file(entry.drum_tab ?? entry.file).async('string'));
      const strung = !entry.drum_tab;
      const wanted = new Map();
      for (const note of strung ? [...(chart.notes ?? []), ...(chart.chords ?? []).flatMap((chord) => chord.notes.map((own) => ({ ...own, t: chord.t })))] : chart.hits) wanted.set(`${note.t}/${strung ? note.s : note.p}`, note);
      // The second piece of a linked note is not struck.
      const charted = [...wanted.values()].sort((a, b) => a.t - b.t);
      const linked = new Set(charted.flatMap((note, index) => {
        const next = note.ln && !(note.sl >= 0 && note.sl !== note.f) && charted.slice(index + 1).find((candidate) => candidate.s === note.s);
        return next && next.f === note.f && next.t - note.t - (note.sus ?? 0) < 0.06 ? [next] : [];
      }));
      const left_ = [...part.tracks.flatMap((track) => read[track].list)];
      let [missing, off, short] = [0, 0, 0];
      const struck = charted.filter((note) => !linked.has(note));
      for (const note of struck) {
        const index = left_.findIndex((candidate) => Math.abs(candidate.time - note.t) < 0.03 && (!strung || (candidate.fret === note.f && candidate.string === note.s + 1)));
        if (index < 0) {
          missing += 1;
          continue;
        }
        const [candidate] = left_.splice(index, 1);
        off = Math.max(off, Math.abs(candidate.time - note.t) * 1000);
        if (strung && note.sus > 0 && !note.ln && !(note.sl >= 0) && candidate.duration < note.sus - 0.08) short += 1;
      }
      report.push(`${part.name} ${struck.length} notes, ${missing} missing, ${left_.length} extra, ${short} too short, ${off.toFixed(1)} ms off at most`);
    }
    print(`${path.basename(name)}: ${got.audio.map(({ name: track, file: sound }) => `${track} (${(sound.size / 1e6).toFixed(1)} MB)`).join(' + ')}; ${report.join('; ')}; ${got.lyrics[0]?.lines.length ?? 0} lines${got.notice && `; "${got.notice}"`}`);
  } catch (error) {
    print(`${path.basename(name)}: FAILED ${error.stack}`);
    process.exitCode = 1;
  }
}
print(`importer-feedpak: package ${(code.length / 1024).toFixed(0)} KB, all good`);
