/**
 * Trim the end -> song data (src/utils/songTrim.js): everything timed at or after the new end leaves, what runs over
 * it is cut, and the pre-sync copies (notesOriginal, _beatsOriginal) lose the same items, so Clear sync cannot bring
 * them back. Run: npm run test:song-trim
 */
import { cutBendValues, parseSongTime, trimPreview, trimSongData } from '../src/utils/songTrim.js';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const clone = (value) => JSON.parse(JSON.stringify(value));

const note = (time, duration, extra = {}) => ({ midi: 60, time, duration, originalTime: time - 1, originalDuration: duration, string: 1, fret: 0, ...extra });
const group = (time, notes, extra = {}) => ({ time, originalTime: time - 1, g: notes, ...extra });

function song() {
  const notes = [
    group(1, [note(1, 0.5)]),
    group(8, [note(8, 4, { bendValues: [{ position: 0.25, step: 1 }, { position: 0.75, step: 2 }], bend: 2, maxBend: 2 })]),
    group(9, [], { cursorOnly: true, duration: 2 }),
    group(10, [note(10, 1), note(10, 1)]),
    group(12, [note(12, 1)]),
  ];
  return {
    instruments: [{
      name: 'Lead',
      notes,
      notesOriginal: clone(notes).map((g) => ({ ...g, time: g.originalTime })),
      measures: [0, 4, 8, 12],
      presets: [{ name: 'Clean', timestamps: [0, 9.5] }, { name: 'Drive', timestamps: [5, 10, 11] }],
      loudnessCurve: { step: 0.5, t0: 0, durationSec: 13, lufs: Array.from({ length: 26 }, (_, i) => -20 - i / 10), held: Array(26).fill(false) },
    }],
    beats: [{ data: [0, 1, 2, 3] }, { data: [4, 5, 6, 7] }, { data: [8, 9, 10, 11] }, { data: [12, 13] }],
    beatsOriginal: [{ data: [0.5, 1.5, 2.5, 3.5] }, { data: [4.5, 5.5, 6.5, 7.5] }, { data: [8.5, 9.5, 10.5, 11.5] }, { data: [12.5, 13.5] }],
    syncPoints: [{ start: 4 }, { start: 10 }],
    lyrics: { tracks: [{ name: 'Vocals', timing: 'audio', lines: [
      { syllables: [{ text: 'one', time: 2, duration: 1, originalTime: 2, originalDuration: 1 }] },
      { syllables: [{ text: 'two', time: 9.5, duration: 1, originalTime: 9.5, originalDuration: 1 }, { text: 'three', time: 10.5, duration: 1 }] },
      { syllables: [{ text: 'four', time: 11, duration: 1 }] },
    ] }] },
    lights: { primary: { blocks: [{ start: 0, end: 9 }, { start: 9, end: 12, fade: 3 }, { start: 12, end: null }] }, accent: { blocks: [{ start: 10.0002, end: null }] } },
  };
}

// parseSongTime
assert(parseSongTime('3:41.5') === 221.5, 'm:ss.s');
assert(parseSongTime('3:41,25') === 221.25, 'decimal comma');
assert(parseSongTime('221,5') === 221.5, 'seconds with a comma');
assert(parseSongTime('  10 ') === 10, 'plain seconds');
assert(parseSongTime('3:75') === null && parseSongTime('abc') === null && parseSongTime('') === null, 'bad input');

// A bend curve cut to half the note: the points stretch, the value at the new end stays
const bend = cutBendValues([{ position: 0.25, step: 1 }, { position: 0.75, step: 2 }], 0.5);
assert(bend.length === 2 && near(bend[0].position, 0.5) && bend[0].step === 1 && near(bend[1].position, 1) && near(bend[1].step, 1.5), `bend cut: ${JSON.stringify(bend)}`);

// What a trim at 10 s would remove, and that the preview changes nothing
const original = song();
const before = JSON.stringify(original);
const preview = trimPreview(original, 10);
assert(JSON.stringify(original) === before, 'the preview changed the song');
assert(preview.notes === 3 && preview.parts[0].notes === 3, `preview notes ${preview.notes}`);
assert(preview.presetChanges === 2 && preview.lightBlocks === 2 && preview.syncPoints === 1 && preview.lyricLines === 1, `preview ${JSON.stringify(preview)}`);
assert(preview.bars === 1, `preview bars ${preview.bars}`);

// The trim itself
const data = song();
const { removed } = trimSongData(data, 10);
const part = data.instruments[0];
assert(removed.notes === 3, `removed notes ${removed.notes}`);
assert(part.notes.length === 3, `groups left ${part.notes.length}`);
assert(part.notes.every((g) => g.time < 10), 'a group at or after the end is left');
const bent = part.notes[1].g[0];
assert(near(bent.duration, 2) && near(bent.originalDuration, 2), `rung-over note cut: ${bent.duration}`);
assert(bent.bendValues.length === 2 && near(bent.bendValues[1].position, 1) && bent.maxBend === bent.bend && near(bent.maxBend, 1.5), `bend after cut ${JSON.stringify(bent.bendValues)}`);
assert(part.notes[2].cursorOnly && near(part.notes[2].duration, 1), 'cursor-only group cut to the end');
assert(part.notesOriginal.length === 3 && part.notesOriginal.every((g) => g.originalTime < 9), 'notesOriginal lost the same groups');
assert(near(part.notesOriginal[1].g[0].duration, 2) && part.notesOriginal[1].g[0].bendValues.length === 2, 'notesOriginal twin cut too');
assert(JSON.stringify(part.measures) === '[0,4,8]', `measures ${part.measures}`);
assert(JSON.stringify(part.presets.map((p) => p.timestamps)) === '[[0,9.5],[5]]', `preset timestamps ${JSON.stringify(part.presets)}`);
assert(part.loudnessCurve.lufs.length === 20 && part.loudnessCurve.held.length === 20 && part.loudnessCurve.durationSec === 10, 'loudness curve cut');

assert(data.beats.length === 3 && JSON.stringify(data.beats[2].data) === '[8,9]', `beats ${JSON.stringify(data.beats)}`);
assert(data.beatsOriginal.length === 3 && JSON.stringify(data.beatsOriginal[2].data) === '[8.5,9.5]', `beatsOriginal ${JSON.stringify(data.beatsOriginal)}`);
assert(data.syncPoints.length === 1 && data.syncPoints[0].start === 4, 'sync points');

const lines = data.lyrics.tracks[0].lines;
assert(lines.length === 2 && lines[1].syllables.length === 1 && near(lines[1].syllables[0].duration, 0.5) && near(lines[1].syllables[0].originalDuration, 0.5), `lyrics ${JSON.stringify(lines)}`);
assert(data.lights.primary.blocks.length === 2 && data.lights.accent.blocks.length === 0, 'light blocks (1 ms tolerance)');
assert(data.lights.primary.blocks[1].end === 10 && data.lights.primary.blocks[1].fade === 1, `a block over the end ends there, its fade fits: ${JSON.stringify(data.lights.primary.blocks[1])}`);

// A trim past every item removes nothing
const untouched = song();
const none = trimSongData(untouched, 60).removed;
assert(!none.notes && !none.presetChanges && !none.lightBlocks && !none.syncPoints && !none.lyricLines && !none.bars, 'a trim past the end removed something');
assert(JSON.stringify(untouched) === before, 'a trim past the end changed the song');

console.log('song-trim: all checks passed');
