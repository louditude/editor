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
  assert(lineStartTime(track.lines[1]) >= lineEndTime(track.lines[0]), 'typed lines are in order');
  assert(lyricsTrackFromText(' \n ').lines.length === 0, 'blank text has no lines');

  // Timed from the first line: everything still untimed moves back behind it.
  setLineTiming(track, 0, 60, 63);
  assert(near(lineStartTime(track.lines[0]), 60) && near(lineEndTime(track.lines[0]), 63), 'line takes the held span');
  assert(near(track.lines[0].syllables[1].time, 61), 'syllables spread evenly');
  assert(near(track.lines[0].syllables[1].originalTime, 61), 'original time follows');
  assert(near(lineStartTime(track.lines[1]), 63), 'next line pushed behind');
  assert(lineStartTime(track.lines[2]) >= lineEndTime(track.lines[1]), 'pushed lines stay in order');

  // A later line far away is left alone.
  setLineTiming(track, 2, 90, 92);
  setLineTiming(track, 1, 70, 72);
  assert(near(lineStartTime(track.lines[2]), 90), 'line after a gap stays');

  // Pressed before the previous line ended: starts at its end.
  setLineTiming(track, 1, 61, 65);
  assert(near(lineStartTime(track.lines[1]), 63), 'cannot start before the previous end');

  // A tap gives the line a minimum length.
  setLineTiming(track, 1, 80, 80);
  assert(lineEndTime(track.lines[1]) > 80, 'a tap still has a length');
  assert(lyricsToSaveObject({ tracks: [track] }).tracks[0].lines.length === 3, 'typed track saves');
}

async function run() {
  testTypedText();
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
