/**
 * Lyrics model tests (services/LyricsService.js).
 * Usage: node --import ./tests/alias-register.mjs tests/lyrics.js
 */
import {
  groupSyllablesIntoLines,
  applyLineEditText,
  mergeLineWithNext,
  lineDisplayText,
  lineToEditText,
  lyricsToSaveObject,
  normalizeLyrics,
  scaleLyrics,
  resetLyricsToOriginal,
  shiftLyricsTrack,
  findDisplayLineIndex,
  lyricsTrackFromText,
  setLineTiming,
  setWordTiming,
  moveSyllableStart,
  syllableStartRange,
  hasWordTimes,
  isSyllableSung,
  lineWords,
  clearLineTiming,
  moveLineTo,
  isLineTimed,
  countUntimedLines,
  timedLineOrder,
  lineStartTime,
  lineEndTime,
  LYRICS_TIMING_SCORE,
} from '../src/services/LyricsService.js';
import { ScoreDataExtractor } from '../src/services/ScoreDataExtractor.js';
import * as at from '@coderline/alphatab';
import { listScoreLyricsSources, lyricsFromScoreTrack } from '../src/services/LyricsService.js';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function near(a, b, eps = 1e-6) {
  return Math.abs(a - b) <= eps;
}

function testLineGrouping() {
  const mk = (text, time, duration, join) => ({ text, time, duration, originalTime: time, originalDuration: duration, ...(join ? { join } : {}) });
  const lines = groupSyllablesIntoLines([
    mk('Bright', 0, 0.5),
    mk('red', 0.5, 0.5),
    mk('Six', 1.2, 0.3), // 0.2 s rest + capital → new line
    mk('ships', 1.5, 0.3),
    mk('sail', 3.0, 0.2, true), // 1.2 s rest → new line
    mk('ing', 3.2, 0.2),
  ]);
  assert(lines.length === 3, `grouping: expected 3 lines, got ${lines.length}`);
  assert(lineDisplayText(lines[2]) === 'sailing', 'grouping: joined word');
}

function testEditing() {
  const track = normalizeLyrics({
    tracks: [{
      name: 'T',
      lines: [{ syllables: [
        { text: 'a', time: 0, duration: 1 },
        { text: 'b', time: 1, duration: 1 },
      ] }, { syllables: [{ text: 'c', time: 5, duration: 1 }] }],
    }],
  }).tracks[0];

  assert(lineToEditText(track.lines[0]) === 'a b', 'edit text');
  applyLineEditText(track, 0, 'x- y');
  assert(lineDisplayText(track.lines[0]) === 'xy' && track.lines[0].syllables[1].time === 1, 'same count keeps timing');

  applyLineEditText(track, 0, 'p q r / s');
  assert(track.lines.length === 3, 'slash splits the line');
  assert(near(track.lines[1].syllables[0].time, 1.5), 'changed count spreads the span evenly');

  mergeLineWithNext(track, 0);
  assert(track.lines.length === 2 && track.lines[0].syllables.length === 4, 'merge');

  applyLineEditText(track, 1, '   ');
  assert(track.lines.length === 1, 'empty text removes the line');
}

function testSyncAndShift() {
  const lyrics = normalizeLyrics({
    tracks: [
      { name: 'score', timing: LYRICS_TIMING_SCORE, lines: [{ syllables: [{ text: 'a', time: 2, duration: 2 }] }] },
      { name: 'audio', lines: [{ syllables: [{ text: 'b', time: 2, duration: 2 }] }] },
    ],
  });
  // Move the anchor at 2 s to 3 s inside [0, 10].
  scaleLyrics(lyrics, { leftBorder: 0, rightBorder: 10, oldStart: 2, newStart: 3 }, -1e9, 1e9);
  assert(near(lyrics.tracks[0].lines[0].syllables[0].time, 3), 'score timing follows sync points');
  assert(near(lyrics.tracks[1].lines[0].syllables[0].time, 2), 'audio timing ignores sync points');
  resetLyricsToOriginal(lyrics);
  assert(near(lyrics.tracks[0].lines[0].syllables[0].time, 2), 'reset restores original time');

  shiftLyricsTrack(lyrics.tracks[1], 0.25);
  const s = lyrics.tracks[1].lines[0].syllables[0];
  assert(near(s.time, 2.25) && near(s.originalTime, 2.25), 'shift moves current and original time');

  const saved = lyricsToSaveObject(lyrics);
  assert(saved.tracks.length === 2 && saved.tracks[1].timing === 'audio', 'save object');
  assert(!('join' in saved.tracks[0].lines[0].syllables[0]), 'join omitted when false');
}

function testDisplayLine() {
  const track = normalizeLyrics({
    tracks: [{ name: 'T', lines: [
      { syllables: [{ text: 'a', time: 10, duration: 1 }] },
      { syllables: [{ text: 'b', time: 20, duration: 1 }] },
    ] }],
  }).tracks[0];
  assert(findDisplayLineIndex(track, 5) === -1, 'nothing long before the first line');
  assert(findDisplayLineIndex(track, 8.5) === 0, 'line shows lead seconds early');
  assert(findDisplayLineIndex(track, 10.5) === 0, 'line shows while sung');
  assert(findDisplayLineIndex(track, 15) === -1, 'nothing in a long gap');
  assert(findDisplayLineIndex(track, 19) === 1, 'next line shows early');
}

/** Score path: GP-style lyrics on beats (alphaTex), headless tick cache. */
function testScoreLyrics() {
  const tex = `
\\tempo 120
.
\\track "Lead Vocals"
\\lyrics "Bright red lan- tern _ Six ships sail- ing"
:4 C4 D4 E4 F4 | G4 G4 r A4 | B4 C5 {t} C5 D5 | r r r r
`;
  const settings = new at.Settings();
  const importer = new at.importer.AlphaTexImporter();
  importer.initFromString(tex, settings);
  const score = importer.readScore();
  const generator = new at.midi.MidiFileGenerator(
    score, settings, new at.midi.AlphaSynthMidiFileHandler(new at.midi.MidiFile()));
  generator.generate();
  const extractor = new ScoreDataExtractor();

  const sources = listScoreLyricsSources(score);
  assert(sources.length === 1 && sources[0].syllableCount === 8, 'score: one lyrics line with 8 syllables');

  const track = lyricsFromScoreTrack(score.tracks[0], score, generator.tickLookup, 0,
    (tick, cache) => extractor.ticksToSeconds(tick, cache));
  const syl = track.lines.flatMap((l) => l.syllables);
  assert(track.timing === LYRICS_TIMING_SCORE, 'score: score timing');
  assert(syl.length === 8, `score: expected 8 syllables, got ${syl.length}`);
  assert(syl[2].text === 'lan' && syl[2].join === true, 'score: `-` suffix joins');
  assert(near(syl[3].duration, 1.0), 'score: `_` beat extends the previous syllable (melisma)');
  assert(near(syl[7].duration, 1.5), 'score: tied/unsung beats extend the last syllable until the rest');
  assert(syl[0].midi === 60, 'score: pitch from the note');
}

function testTypedText() {
  const track = lyricsTrackFromText('Hello dar- ling\r\n\r\n  second line / third\n');
  assert(track.timing === 'audio', 'typed text is audio timing');
  assert(track.lines.length === 3, `typed lines: ${track.lines.length}`);
  assert(lineDisplayText(track.lines[0]) === 'Hello darling', lineDisplayText(track.lines[0]));
  assert(lineDisplayText(track.lines[2]) === 'third', lineDisplayText(track.lines[2]));
  assert(lyricsTrackFromText(' \n ').lines.length === 0, 'blank text has no lines');

  // Nobody timed it yet: no line has a time, so nothing is shown at any moment.
  assert(countUntimedLines(track) === 3 && track.lines.every((line) => line.syllables.every((s) => s.time === null)), 'typed lines have no time');
  for (let t = 0; t < 30; t += 0.5) assert(findDisplayLineIndex(track, t) === -1, `untimed line shown at ${t}`);

  // Holding the key gives a time to that line only.
  setLineTiming(track, 0, 60, 63);
  assert(near(lineStartTime(track.lines[0]), 60) && near(lineEndTime(track.lines[0]), 63), 'line takes the held span');
  assert(near(track.lines[0].syllables[1].time, 61), 'syllables spread evenly');
  assert(near(track.lines[0].syllables[1].originalTime, 61), 'original time follows');
  assert(!isLineTimed(track.lines[1]) && !isLineTimed(track.lines[2]), 'the next lines still have no time');
  assert(findDisplayLineIndex(track, 61) === 0, 'the timed line shows');
  assert(findDisplayLineIndex(track, 66) === -1, 'nothing shows after it');

  // A tap still has a length.
  setLineTiming(track, 1, 80, 80);
  assert(lineEndTime(track.lines[1]) > 80, 'a tap still has a length');

  // Any order, and overlaps: the other lines never move.
  setLineTiming(track, 2, 61, 65);
  assert(near(lineStartTime(track.lines[0]), 60) && near(lineEndTime(track.lines[0]), 63), 'overlapped line stays');
  assert(near(lineStartTime(track.lines[1]), 80), 'line sung later stays');
  assert(timedLineOrder(track).join() === '0,2,1', 'lines by time');
  assert(findDisplayLineIndex(track, 64) === 2 && findDisplayLineIndex(track, 79) === 1, 'shown by time, not by text order');

  clearLineTiming(track, 0);
  assert(!isLineTimed(track.lines[0]) && countUntimedLines(track) === 1, 'time taken away');
  assert(near(lineStartTime(track.lines[2]), 61), 'the others keep theirs');
}

/** A line timed syllable by syllable (an import) keeps its rhythm when it is moved or stretched. */
function testMoveAndStretch() {
  const track = normalizeLyrics({ tracks: [{ name: 'T', lines: [
    { syllables: [{ text: 'a', time: 10, duration: 0.5 }, { text: 'b', time: 11.5, duration: 0.5 }] },
    { syllables: [{ text: 'c', time: 20, duration: 1 }] },
    { syllables: [{ text: 'd' }] },
    { syllables: [{ text: 'e', time: 5, duration: 1 }] },
  ] }] }).tracks[0];
  setLineTiming(track, 0, 30, 34);
  const [a, b] = track.lines[0].syllables;
  assert(near(a.time, 30) && near(a.duration, 1) && near(b.time, 33) && near(b.duration, 1), 'rhythm stretched');
  moveLineTo(track, 0, 12);
  assert(near(a.time, 12) && near(b.time, 15) && near(lineEndTime(track.lines[0]), 16), 'moved, same length');
  assert(near(lineStartTime(track.lines[1]), 20), 'moving one line moves no other');
  moveLineTo(track, 0, 13, { later: true });
  assert(near(a.time, 13) && near(lineStartTime(track.lines[1]), 21), 'later lines move along');
  assert(near(lineStartTime(track.lines[3]), 5) && !isLineTimed(track.lines[2]), 'earlier and untimed lines stay');
  moveLineTo(track, 2, 50);
  assert(!isLineTimed(track.lines[2]), 'a line without a time cannot be moved');
  moveLineTo(track, 3, -4);
  assert(near(lineStartTime(track.lines[3]), 0), 'not before the song');
}

function testUntimedFile() {
  const track = lyricsTrackFromText('one two\nthree fo- ur\nfive');
  setLineTiming(track, 2, 10, 11);
  setLineTiming(track, 0, 20, 22);
  const saved = lyricsToSaveObject({ tracks: [track] }).tracks[0].lines;
  // The game takes the lines in file order: by time, the one without a time stays in its place.
  assert(saved.map((line) => lineDisplayText(line)).join('|') === 'five|three four|one two', 'timed lines saved by time');
  assert(JSON.stringify(saved[1].syllables) === '[{"text":"three"},{"text":"fo","join":true},{"text":"ur"}]', 'no made-up time in the file');
  const again = normalizeLyrics(JSON.parse(JSON.stringify({ tracks: [{ name: 'T', lines: saved }] }))).tracks[0];
  assert(again.lines.length === 3 && countUntimedLines(again) === 1, 'the text without a time comes back');
  assert(normalizeLyrics({ tracks: [{ lines: [{ syllables: [{ text: 'x', time: null }] }] }] }).tracks[0].lines[0].syllables[0].time === null, 'null is no time, not 0');

  // Editing: a line without a time stays without one.
  applyLineEditText(track, 1, 'three four five / six');
  assert(track.lines.length === 4 && !isLineTimed(track.lines[1]) && !isLineTimed(track.lines[2]), 'text edit gives no time');
  mergeLineWithNext(track, 1);
  assert(!isLineTimed(track.lines[1]) && track.lines[1].syllables.length === 4, 'two untimed lines merge');
  mergeLineWithNext(track, 0);
  assert(track.lines[0].syllables.length === 6 && near(lineStartTime(track.lines[0]), 20) && near(lineEndTime(track.lines[0]), 22), 'merged into the timed span');

  shiftLyricsTrack(track, 1);
  assert(near(lineStartTime(track.lines[0]), 21), 'track shift moves timed lines');
  const score = normalizeLyrics({ tracks: [{ timing: LYRICS_TIMING_SCORE, lines: [{ syllables: [{ text: 'x' }] }] }] });
  scaleLyrics(score, { leftBorder: 0, rightBorder: 10, oldStart: 2, newStart: 3 }, -1e9, 1e9);
  resetLyricsToOriginal(score);
  assert(score.tracks[0].lines[0].syllables[0].time === null, 'sync points give no time');
}

/** Only the start and the end of a line, or every word by hand. */
function testWordTiming() {
  const track = lyricsTrackFromText('one twen- ty three\nsolo\nleft alone');
  const line = track.lines[0];
  const starts = () => line.syllables.map((s) => Math.round(s.time * 1000) / 1000).join(' ');
  assert(JSON.stringify(lineWords(line)) === '[{"first":0,"last":0},{"first":1,"last":2},{"first":3,"last":3}]', 'joined syllables are one word');

  // One press for the line: nothing is known about its words.
  setLineTiming(track, 0, 10, 14);
  setLineTiming(track, 1, 20, 21);
  assert(line.whole === true && !hasWordTimes(line), 'a line timed as a whole says so');
  assert(!track.lines[1].whole && hasWordTimes(track.lines[1]), 'a line of one word has nothing more to know');
  assert(!isSyllableSung(line, 3, 9.9) && isSyllableSung(line, 3, 10), 'a whole line lights up at once');
  const file = lyricsToSaveObject({ tracks: [track] }).tracks[0].lines;
  assert(file[0].whole === true && !('whole' in file[1]) && !('whole' in file[2]), 'the mark is in the file only where it holds');
  assert(normalizeLyrics({ tracks: [{ lines: file }] }).tracks[0].lines[0].whole === true, 'and comes back');
  assert(!('whole' in normalizeLyrics({ tracks: [{ lines: [{ whole: true, syllables: [{ text: 'x' }] }] }] }).tracks[0].lines[0]), 'no time, no mark');

  // One press per word.
  setWordTiming(track, 0, [10, 11], 14);
  assert(line.whole === true, 'too few presses change nothing');
  setWordTiming(track, 0, [30, 31, 33], 35);
  assert(starts() === '30 31 32 33' && near(lineEndTime(line), 35) && hasWordTimes(line), `words where they were pressed: ${starts()}`);
  assert(isSyllableSung(line, 1, 31) && !isSyllableSung(line, 3, 32), 'filled word by word');
  assert(line.syllables.every((s) => s.originalTime === s.time && s.originalDuration === s.duration), 'original times follow');

  // The border between two words.
  moveSyllableStart(track, 0, 1, 31.4);
  assert(starts() === '30 31.4 32 33' && near(line.syllables[0].duration, 1.4) && near(line.syllables[1].duration, 0.6), 'one border moved');
  setWordTiming(track, 0, [40, 41, 43], 45);
  assert(near(line.syllables[2].time, 41 + 2 * (0.6 / 1.6)), 'a word pressed again keeps the rhythm of its syllables');
  moveSyllableStart(track, 0, 3, 99);
  assert(near(line.syllables[3].time, syllableStartRange(line, 3).to) && near(lineEndTime(line), 45), 'not past its own end');
  moveSyllableStart(track, 0, 0, 1);
  assert(near(lineStartTime(line), 40), 'the first one is the start of the line');
  const rest = normalizeLyrics({ tracks: [{ lines: [{ syllables: [{ text: 'a', time: 1, duration: 0.5 }, { text: 'b', time: 3, duration: 1 }] }] }] }).tracks[0];
  moveSyllableStart(rest, 0, 1, 2);
  assert(near(rest.lines[0].syllables[0].duration, 0.5) && near(rest.lines[0].syllables[1].duration, 2), 'a rest stays a rest');

  // The line as a whole again: moved or stretched, the words stay where they are in it.
  setLineTiming(track, 0, 50, 55);
  assert(hasWordTimes(line), 'a stretched line keeps its words');
  applyLineEditText(track, 0, 'won twen- ty three');
  assert(hasWordTimes(track.lines[0]), 'a word spelled differently keeps its time');
  applyLineEditText(track, 0, 'won three');
  assert(track.lines[0].whole === true && near(lineStartTime(track.lines[0]), 50) && near(lineEndTime(track.lines[0]), 55), 'other words: only the span is known');
  mergeLineWithNext(track, 0);
  assert(track.lines[0].whole === true && track.lines[0].syllables.length === 3, 'merged with a line whose words are not known');
  clearLineTiming(track, 0);
  assert(!('whole' in track.lines[0]), 'no time, nothing to say about it');
  setWordTiming(track, 1, [1, 1], 1);
  assert(track.lines[1].syllables.every((s) => s.duration > 0.04), 'presses on top of each other still give every word a length');
}

async function run() {
  testWordTiming();
  testTypedText();
  testMoveAndStretch();
  testUntimedFile();
  testLineGrouping();
  testEditing();
  testSyncAndShift();
  testDisplayLine();
  testScoreLyrics();
  console.log('lyrics: OK');
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
