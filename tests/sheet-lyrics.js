/**
 * Lyrics on the sheet music (src/services/sheet/sheetLyrics.js): score-timed
 * syllables onto a part's beats for the render, and back off afterwards.
 * Run: node tests/sheet-lyrics.js
 */
import assert from 'node:assert/strict';
import * as at from '@coderline/alphatab';
import { ScoreDataExtractor } from '../src/services/ScoreDataExtractor.js';
import { sheetLyricSyllables, sheetLyricTexts, applySheetLyrics } from '../src/services/sheet/sheetLyrics.js';

/** alphaTex score + headless tickCache (as tests/lyrics.js). 120 bpm: a quarter = 0.5 s, a bar = 2 s. */
function loadTex(tex) {
  const settings = new at.Settings();
  const importer = new at.importer.AlphaTexImporter();
  importer.initFromString(tex, settings);
  const score = importer.readScore();
  const generator = new at.midi.MidiFileGenerator(
    score, settings, new at.midi.AlphaSynthMidiFileHandler(new at.midi.MidiFile()));
  generator.generate();
  const extractor = new ScoreDataExtractor();
  return { score, tickCache: generator.tickLookup, ticksToSeconds: (tick, cache) => extractor.ticksToSeconds(tick, cache) };
}

const beatsOf = (score, trackIndex = 0) =>
  score.tracks[trackIndex].staves[0].bars.flatMap((bar) => bar.voices[0].beats);

// ---- sheetLyricTexts: words, joined syllables, a word going on at the next beat ----
assert.deepEqual(
  sheetLyricTexts([
    [{ text: 'lone', join: true }, { text: 'ly', join: false }, { text: 'road', join: false }],
    [{ text: 'some', join: true }],
    [{ text: 'bo', join: true }, { text: 'dy', join: false }],
    [],
  ]),
  ['lonely road', 'some-', 'body', '']
);

// ---- sheetLyricSyllables: the first score-timed track, by original time ----
const lyrics = {
  tracks: [
    { timing: 'audio', lines: [{ syllables: [{ text: 'typed', time: 1, originalTime: 1 }] }] },
    {
      timing: 'score',
      lines: [
        { syllables: [{ text: 'Shake', time: 9, originalTime: 0 }, { text: 'down', time: 9.5, originalTime: 0.5 }] },
        { syllables: [{ text: 'nine', time: 10, originalTime: 1.02, join: true }, { text: 'teen', time: 10.5, originalTime: 1.49 }] },
        { syllables: [{ text: 'Cool', time: 12, originalTime: 4 }, { text: 'kids', time: 12.25, originalTime: 4.25 }] },
      ],
    },
  ],
};
const syllables = sheetLyricSyllables(lyrics);
assert.deepEqual(syllables.map((s) => s.text), ['Shake', 'down', 'nine', 'teen', 'Cool', 'kids']);
assert.equal(syllables[0].time, 0, 'score time (originalTime), not the recording time');
assert.deepEqual(sheetLyricSyllables({ tracks: [lyrics.tracks[0]] }), [], 'no score-timed track: nothing');
assert.deepEqual(sheetLyricSyllables(null), []);

// ---- applySheetLyrics on a real score ----
// Bar 1: four quarters (0, 0.5, 1, 1.5 s). Bar 2: rests only (silent). Bar 3: a whole note (4 s).
const { score, tickCache, ticksToSeconds } = loadTex(`
\\tempo 120
.
\\track "Guitar"
:4 C4 D4 E4 F4 | r r r r | :1 G4 | :1 A4
`);
const beats = beatsOf(score);
beats[0].lyrics = ['own'];
const applied = applySheetLyrics(score, [0], 1, syllables.concat([{ text: 'gone', time: 2.5, join: false }]), tickCache, ticksToSeconds);
assert.deepEqual(beats[0].lyrics, ['Shake'], 'a beat\'s own text is replaced while the song\'s lyrics are on');
assert.deepEqual(beats[1].lyrics, ['down']);
assert.deepEqual(beats[2].lyrics, ['nine-'], 'a syllable 20 ms late still goes onto its beat');
assert.deepEqual(beats[3].lyrics, ['teen'], 'a syllable 10 ms early goes onto the beat it is about to start');
assert.ok(beats.slice(4, 8).every((beat) => !beat.lyrics), 'a silent bar gets no text');
assert.deepEqual(beats[8].lyrics, ['Cool kids'], 'syllables under one held note are joined');
assert.equal(applied.beats, 5);
applied.restore();
assert.deepEqual(beats[0].lyrics, ['own'], 'restore puts the beat\'s own lyrics back');
assert.ok(beats.slice(1).every((beat) => !beat.lyrics), 'restore leaves no lyrics behind');

// ---- two-track piano: the text goes onto the upper staff only ----
const piano = loadTex(`
\\tempo 120
.
\\track "Left"
:1 C3 | :1 C3
\\track "Right"
:1 C5 | :1 C5
`);
const onPiano = applySheetLyrics(piano.score, [0, 1], 0, [{ text: 'hi', time: 0, join: false }], piano.tickCache, piano.ticksToSeconds);
assert.deepEqual(beatsOf(piano.score, 1)[0].lyrics, ['hi'], 'the higher track carries the text');
assert.ok(!beatsOf(piano.score, 0)[0].lyrics, 'the lower track has none');
onPiano.restore();

// ---- nothing to place: the score is left alone ----
const untouched = applySheetLyrics(score, [0], 1, [], tickCache, ticksToSeconds);
assert.equal(untouched.beats, 0);
assert.deepEqual(beats[0].lyrics, ['own']);

console.log('sheet-lyrics: all tests passed');
