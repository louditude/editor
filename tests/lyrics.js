/**
 * Lyrics model tests (services/LyricsService.js, services/psarc-lyrics.js).
 * Usage: node --import ./tests/alias-register.mjs tests/lyrics.js [path/to/song_p.psarc ...]
 * With PSARC paths it also reads their vocals and prints a short summary.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  lyricsFromRocksmithVocals,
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
import { readPsarcLyricsTracks } from '../src/services/psarc-lyrics.js';
import { readPsarc } from '../src/psarc/psarc.js';
import { ScoreDataExtractor } from '../src/services/ScoreDataExtractor.js';
import * as at from '@coderline/alphatab';
import { listScoreLyricsSources, lyricsFromScoreTrack } from '../src/services/LyricsService.js';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function near(a, b, eps = 1e-6) {
  return Math.abs(a - b) <= eps;
}

function testRocksmith() {
  const vocals = [
    { Time: 1.0, Length: 0.2, Note: 72, Lyrics: 'Shake-' },
    { Time: 1.5, Length: 0.2, Note: 72, Lyrics: 'down+' },
    { Time: 3.0, Length: 0.5, Note: 72, Lyrics: 'Cool ' },
    { Time: 3.6, Length: 0.5, Note: 254, Lyrics: 'kids+' },
  ];
  const track = lyricsFromRocksmithVocals(vocals, { name: 'Vocals', timeOffset: -0.5 });
  assert(track.lines.length === 2, 'RS: `+` must end lines');
  assert(lineDisplayText(track.lines[0]) === 'Shakedown', 'RS: `-` must join syllables');
  assert(lineDisplayText(track.lines[1]) === 'Cool kids', 'RS: trailing space must be trimmed');
  assert(near(track.lines[0].syllables[0].time, 0.5), 'RS: time offset must apply');
  assert(track.lines[0].syllables[0].midi === undefined, 'RS: a single placeholder note must be dropped');

  const melodic = lyricsFromRocksmithVocals([
    { Time: 0, Length: 0.1, Note: 60, Lyrics: 'a' },
    { Time: 1, Length: 0.1, Note: 62, Lyrics: 'b' },
    { Time: 2, Length: 0.1, Note: 254, Lyrics: 'c' },
  ]);
  const syl = melodic.lines[0].syllables;
  assert(syl[0].midi === 60 && syl[1].midi === 62 && syl[2].midi === undefined, 'RS: real melody kept, 254 dropped');
}

function testLineGrouping() {
  const mk = (text, time, duration, join) => ({ text, time, duration, originalTime: time, originalDuration: duration, ...(join ? { join } : {}) });
  const lines = groupSyllablesIntoLines([
    mk('Shake', 0, 0.5),
    mk('down', 0.5, 0.5),
    mk('Cool', 1.2, 0.3), // 0.2 s rest + capital → new line
    mk('kids', 1.5, 0.3),
    mk('nev', 3.0, 0.2, true), // 1.2 s rest → new line
    mk('er', 3.2, 0.2),
  ]);
  assert(lines.length === 3, `grouping: expected 3 lines, got ${lines.length}`);
  assert(lineDisplayText(lines[2]) === 'never', 'grouping: joined word');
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

/** Score path: GP-style lyrics on beats (alphaTex), headless tickCache like tools/psarc-verify. */
function testScoreLyrics() {
  const tex = `
\\tempo 120
.
\\track "Lead Vocals"
\\lyrics "Shake down nine- teen _ Cool kids nev- er"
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
  assert(syl[2].text === 'nine' && syl[2].join === true, 'score: `-` suffix joins');
  assert(near(syl[3].duration, 1.0), 'score: `_` beat extends the previous syllable (melisma)');
  assert(near(syl[7].duration, 1.5), 'score: tied/unsung beats extend the last syllable until the rest');
  assert(syl[0].midi === 60, 'score: pitch from the note');
}

async function summarizePsarc(file) {
  const psarc = await readPsarc(new Uint8Array(fs.readFileSync(file)));
  const key = path.basename(file).replace(/_[pm]\.psarc$/i, '');
  const vocalsEntry = psarc.entries.find((e) => /bin\/generic\/.*_vocals\.sng$/i.test(e.name));
  const songKey = vocalsEntry ? vocalsEntry.name.replace(/^.*\/(.+)_vocals\.sng$/i, '$1') : key;
  const tracks = await readPsarcLyricsTracks(psarc, songKey);
  assert(tracks.length > 0, `${file}: no lyrics tracks`);
  tracks.forEach((t) => {
    console.log(`  ${path.basename(file)} | ${t.name} (${t.lang || '-'}) lines=${t.lines.length} | ${lineDisplayText(t.lines[0])}`);
  });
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
  testRocksmith();
  testLineGrouping();
  testEditing();
  testSyncAndShift();
  testDisplayLine();
  testScoreLyrics();
  for (const file of process.argv.slice(2)) {
    await summarizePsarc(file);
  }
  console.log('lyrics: OK');
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
