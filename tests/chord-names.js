/**
 * Chord names: Rocksmith's spellings, shapes named from their notes, and the timeline rules for marks
 * whose name we do not read (docs/reference/chord-names.md). Run: node tests/chord-names.js
 */
import assert from 'node:assert/strict';
import { chordText, parseChordSymbol, qualityIntervals, tuningShift } from '../src/services/chords/chordSymbols.js';
import { SHAPE_QUALITIES, chordFromPitches } from '../src/services/chords/chordShape.js';
import { buildChordTimeline } from '../src/services/chords/songChords.js';

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}\n     ${error.message}`);
  }
}

const parsed = (text) => {
  const c = parseChordSymbol(text);
  return c && { text: c.text, root: c.root, bass: c.bass, intervals: c.intervals };
};

check("Rocksmith's Maj spellings", () => {
  assert.deepEqual(parsed('EbMaj7'), { text: 'Ebmaj7', root: 3, bass: 3, intervals: [0, 4, 7, 11] });
  assert.deepEqual(parsed('CMaj9').intervals, [0, 2, 4, 7, 11]);
  assert.deepEqual(parsed('DMaj7/F#'), { text: 'Dmaj7/F#', root: 2, bass: 6, intervals: [0, 4, 7, 11] });
  assert.deepEqual(parsed('CMaj'), { text: 'C', root: 0, bass: 0, intervals: [0, 4, 7] });
  assert.deepEqual(parsed('FMajb5').intervals, [0, 4, 6]);
});

check('left-out tones and a bracket after the bass', () => {
  assert.deepEqual(parsed('EMaj7(no 3)').intervals, [0, 7, 11]);
  assert.deepEqual(parsed('C/E(no 5)'), { text: 'C(no5)/E', root: 0, bass: 4, intervals: [0, 4] });
  assert.deepEqual(parsed('FMaj7(#11)').intervals, [0, 4, 6, 7, 11]);
});

check('ordinary names unchanged, words still rejected', () => {
  assert.deepEqual(parsed('Cmaj7').intervals, [0, 4, 7, 11]);
  assert.deepEqual(parsed('Am7'), { text: 'Am7', root: 9, bass: 9, intervals: [0, 3, 7, 10] });
  assert.deepEqual(parsed('G/B').bass, 11);
  assert.deepEqual(parsed('F#m7b5').intervals, [0, 3, 6, 10]);
  assert.equal(parseChordSymbol('Chorus'), null);
  assert.equal(parseChordSymbol(''), null);
});

check('shape qualities parse back to their intervals', () => {
  for (const q of SHAPE_QUALITIES) {
    assert.deepEqual(qualityIntervals(q.suffix), q.iv, `"${q.suffix}"`);
  }
});

// Open strings, low to high, E standard; frets null = not played.
const STD = [40, 45, 50, 55, 59, 64];
const shape = (frets, capo = 0) =>
  chordFromPitches(frets.flatMap((f, s) => (f === null ? [] : [STD[s] + capo + f])));
const named = (c) => c && `${c.root}:${c.suffix}:${c.bass}`;

check('shapes in the frame of extended guitar and bass tunings', () => {
  const guitarShift = tuningShift([62, 57, 53, 48, 43, 38, 33]);
  assert.equal(guitarShift, -2);
  assert.equal(chordText(parseChordSymbol('D'), -guitarShift), 'E');
  const bassShift = tuningShift([44, 39, 34, 29, 24], { bass: true });
  assert.equal(bassShift, 1);
  assert.equal(chordText(parseChordSymbol('F'), -bassShift), 'E');
});

check('shapes: open chords', () => {
  assert.equal(named(shape([null, 3, 2, 0, 1, 0])), '0::0'); // C
  assert.equal(named(shape([null, 3, 2, 0, 0, 0])), '0:maj7:0'); // Cmaj7
  assert.equal(named(shape([null, 3, 2, 3, 1, 0])), '0:7:0'); // C7
  assert.equal(named(shape([null, 3, 2, 0, 0, 0], 3)), '3:maj7:3'); // Ebmaj7 (capo 3, Kiss Me)
  assert.equal(named(shape([null, 0, 2, 2, 1, 0])), '9:m:9'); // Am
  assert.equal(named(shape([0, 2, 2, 1, 0, 0])), '4::4'); // E
});

check('shapes: inversions, a left-out fifth, the bass decides C6 / Am7', () => {
  assert.equal(named(shape([0, 3, 2, 0, 1, 0])), '0::4'); // C/E
  assert.equal(named(chordFromPitches([48, 52, 58])), '0:7:0'); // C E Bb: C7 without its fifth
  assert.equal(named(chordFromPitches([48, 52, 55, 57])), '0:6:0'); // C E G A over C
  assert.equal(named(chordFromPitches([45, 48, 52, 55])), '9:m7:9'); // A C E G over A
});

check('shapes: two notes', () => {
  assert.equal(named(shape([0, 2, 2, null, null, null])), '4:5:4'); // E5 with its octave
  assert.equal(shape([null, null, null, 0, 0, null]), null); // G + B: a third, several chords
  assert.equal(named(shape([null, null, 2, 2, null, null])), '9:5:4'); // E + A: A5/E, a fifth below its root
  assert.equal(chordFromPitches([52, 64]), null); // one pitch class
});

check('shapes: only a seventh chord leaves out its fifth', () => {
  assert.equal(chordFromPitches([48, 55, 58]), null); // C G Bb: no third, no chord
  assert.equal(named(chordFromPitches([48, 52, 57])), '9:m:0'); // C E A: Am/C, not C6 without a fifth
});

// A score with four bars of 4/4 (960 ticks per quarter) and one guitar track.
const BAR = 3840;
const score = {
  masterBars: [0, 1, 2, 3, 4, 5].map((i) => ({
    start: i * BAR,
    calculateDuration: () => BAR,
    timeSignatureNumerator: 4,
    timeSignatureDenominator: 4,
  })),
};
const strum = (bar, pitches) => pitches.map((pitch) => ({ start: bar * BAR, end: (bar + 1) * BAR, pitch, isBass: false }));
const guitar = (marks, notes, role = 'pitched') => ({
  trackIndex: 0,
  name: 'Guitar',
  role,
  tuning: STD.slice().reverse(),
  capo: 0,
  frameShift: 0,
  notes: notes.flat().sort((a, b) => a.start - b.start),
  marks: marks.map(([bar, text]) => ({ tick: bar * BAR, text, id: '', staffIndex: 0, voiceIndex: 0 })),
});
const names = (timeline) => timeline.entries.map((e) => `${e.tick / BAR}:${e.chord.root}:${e.chord.intervals.join(',')}:${e.source}${e.shape ? ':shape' : ''}`);

const C = [48, 52, 55, 60, 64];
const CMAJ7 = [48, 52, 55, 59, 64];
const C7 = [48, 52, 58, 60, 64];
const F = [53, 57, 60, 65];

check('timeline: Rocksmith names read (Kiss Me intro)', () => {
  const src = guitar(
    [[0, 'C'], [1, 'CMaj7'], [2, 'C7'], [3, 'CMaj7']],
    [strum(0, C), strum(1, CMAJ7), strum(2, C7), strum(3, CMAJ7)]
  );
  assert.deepEqual(names(buildChordTimeline(score, [src], { detect: false })), [
    '0:0:0,4,7:tab', '1:0:0,4,7,11:tab', '2:0:0,4,7,10:tab', '3:0:0,4,7,11:tab',
  ]);
});

check('timeline: an unnamed shape outside the chord gets its own name', () => {
  const src = guitar([[0, 'C'], [1, '']], [strum(0, C), strum(1, F)]);
  assert.deepEqual(names(buildChordTimeline(score, [src], { detect: false })), ['0:0:0,4,7:tab', '1:5:0,4,7:tab:shape']);
});

check('timeline: an unnamed part of the chord continues it', () => {
  const src = guitar([[0, 'C'], [1, '']], [strum(0, C), strum(1, [48, 55])]);
  assert.deepEqual(names(buildChordTimeline(score, [src], { detect: false })), ['0:0:0,4,7:tab']);
});

check('timeline: notes that spell no chord end the name before and go to the detector', () => {
  const src = guitar([[0, 'C'], [1, '']], [strum(0, C), strum(1, [57, 61])]);
  const off = buildChordTimeline(score, [src], { detect: false });
  assert.deepEqual(names(off), ['0:0:0,4,7:tab']);
  assert.equal(off.entries[0].until, BAR);
  const on = buildChordTimeline(score, [src], { detect: true });
  assert.ok(on.entries.some((e) => e.tick === BAR && e.source === 'detected'), names(on).join(' '));
});

check('timeline: an unread name over a strum is named from it', () => {
  const src = guitar([[0, 'C'], [1, 'Riff A']], [strum(0, C), strum(1, F)]);
  assert.deepEqual(names(buildChordTimeline(score, [src], { detect: false })), ['0:0:0,4,7:tab', '1:5:0,4,7:tab:shape']);
});

check('timeline: an unnamed octave outside the chord changes nothing', () => {
  const src = guitar([[0, 'C'], [1, '']], [strum(0, C), strum(1, [50, 62])]);
  const timeline = buildChordTimeline(score, [src], { detect: false });
  assert.deepEqual(names(timeline), ['0:0:0,4,7:tab']);
  assert.ok(timeline.entries[0].until > BAR);
});

check("timeline: a bass's unnamed double stops name nothing", () => {
  const bass = guitar([[0, 'C'], [1, '']], [strum(0, [36, 43]), strum(1, [41, 48])], 'bass');
  assert.deepEqual(names(buildChordTimeline(score, [bass], { detect: false })), ['0:0:0,4,7:tab']);
});

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log('\nall passed');
