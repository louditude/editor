/**
 * Parts of several score tracks (Import parts, docs/flows/import-notation.md § Parts of several tracks): bars compared
 * on an alphaTab score, copies found, merged tracks built and written as GP7, the table's parts, hands, suggestions and
 * presets.
 *
 * Run: node --import ./tests/alias-register.mjs tests/part-merge.js
 */
import assert from 'node:assert/strict';
import * as at from '@coderline/alphatab';
import { INSTRUMENT_TYPE } from '../src/constants/instrumentTypes.js';
import { planBarMerge, sourceRuns, suggestBarMerges, NEAR_FIT_CONFLICT_SHARE } from '../src/services/partMerge/barPlan.js';
import { barsOfScoreTrack, runsSoundSchedule, stringsOfScoreTrack, trackCopies, withMergedTracks } from '../src/services/partMerge/scoreBars.js';
import { applySuggestion, initialRows, partsOf, problemOf, suggestionsOf } from '../src/services/partMerge/scoreParts.js';
import { exportScoreGp7 } from '../src/services/pianoPart/guitarToPiano.js';
import { loadScoreHeadless } from '../src/utils/loadScoreHeadless.js';
import { presetsFromSchedule } from '../src/tones/soundPresets.js';

const STANDARD = '\\tuning (e4 b3 g3 d3 a2 e2)';

function scoreFromTex(tex) {
  const importer = new at.importer.AlphaTexImporter();
  importer.initFromString(`\\tempo 120\n${tex}`, new at.Settings());
  return importer.readScore();
}

/** Per bar of a track: the struck pitches with marks (t = tied in, h = hammer-on start), or "r". */
function barsText(score, trackIndex) {
  return score.tracks[trackIndex].staves[0].bars.map((bar) => bar.voices[0].beats
    .map((beat) => beat.notes.map((note) => `${note.realValue}${note.isTieDestination ? 't' : ''}${note.isHammerPullOrigin ? 'h' : ''}`).join('+') || 'r')
    .join(' '));
}

function compared(score, kinds) {
  return kinds.map((kind, trackIndex) => ({ partId: trackIndex, kind, ...stringsOfScoreTrack(score, trackIndex), bars: barsOfScoreTrack(score, trackIndex) }));
}

// --- Two tracks that never clash: one part; a hammer-on into the other track's bar loses its lead ---
{
  const score = scoreFromTex(`\\track "Gtr A" \\instrument 30 ${STANDARD}
5.3.4 5.3.4 5.3.4 7.3{h}.4 | r.1 | r.1 |
\\track "Gtr B" \\instrument 29 ${STANDARD}
r.1 | 8.3.2 -.3.2 | -.3.1 |`);
  const tracks = compared(score, ['guitar', 'guitar']);
  assert.deepEqual(tracks[1].bars.map((bar) => [bar.played, bar.held]), [[false, false], [true, false], [false, true]]);
  assert.deepEqual(suggestBarMerges(tracks), [{ kind: 'guitar', partIds: [0, 1] }], 'no clash: one part');

  const plan = planBarMerge(tracks);
  assert.deepEqual(plan.sources, [0, 1, 1], 'the held bar stays with the track that holds it');
  assert.equal(plan.conflicts.length, 0);
  const { score: merged, trackIndexes } = withMergedTracks(score, [{ partIds: [0, 1], plan, name: 'Lead' }]);
  assert.deepEqual(trackIndexes, [2], 'the merged track comes after the file\'s tracks');
  assert.equal(merged.tracks.length, 3);
  assert.equal(merged.tracks[2].name, 'Lead');
  assert.deepEqual(barsText(merged, 2), ['60 60 60 62', '63 63t', '63t'], 'bars from both tracks, the lead of the hammer-on dropped');
  assert.deepEqual(barsText(merged, 0), barsText(score, 0), 'the file\'s tracks stay as they are');

  // Written as GP7 and read back: the song keeps this score.
  const again = loadScoreHeadless(exportScoreGp7(merged)).score;
  assert.equal(again.tracks.length, 3);
  assert.deepEqual(barsText(again, 2), barsText(merged, 2));

  // Each track keeps its own sound: the second switches in at its first bar.
  const schedule = runsSoundSchedule(sourceRuns(plan.sources), [0, 2, 4], (partId) => ({
    instrumentId: score.tracks[partId].playbackInfo.program,
    trackName: score.tracks[partId].name,
  }));
  assert.deepEqual(schedule.map(({ instrumentId, time }) => [instrumentId, time]), [[30, 0], [29, 2]]);
  const presets = presetsFromSchedule({ schedule, kind: 'guitar', trackName: 'Gtr A' });
  assert.deepEqual(presets.map(({ template, timestamps }) => [template, timestamps]), [['distortion', [0]], ['drive', [2]]]);
}

// --- A clash: the first track wins unless the author picks another; a tie from a bar not taken goes ---
{
  const score = scoreFromTex(`\\track "Gtr A" ${STANDARD}
5.3.1 | 7.3.1 | r.1 |
\\track "Gtr B" ${STANDARD}
r.1 | 9.3.2 9.3.2 | -.3.2 10.3.2 |`);
  const tracks = compared(score, ['guitar', 'guitar']);
  const plan = planBarMerge(tracks);
  assert.deepEqual(plan.conflicts.map(({ startBar, endBar, winner }) => [startBar, endBar, winner]), [[1, 1, 0]]);
  assert.deepEqual(plan.stats, { 0: { played: 2, kept: 2 }, 1: { played: 2, kept: 1 } });
  const merged = withMergedTracks(score, [{ partIds: [0, 1], plan, name: '' }]).score;
  assert.deepEqual(barsText(merged, 2), ['60', '62', 'r 65'], 'the tie into a bar of the other track becomes a rest');
  assert.equal(merged.tracks[2].name, 'Gtr A', 'no name given: the first track\'s');

  const chosen = planBarMerge(tracks, { 1: 1 });
  assert.deepEqual(chosen.sources, [0, 1, 1]);
  assert.deepEqual(barsText(withMergedTracks(score, [{ partIds: [0, 1], plan: chosen }]).score, 2), ['60', '64 64', '64t 65'], 'the tie stays within one track');
}

// --- Almost fit: a few bars to choose, at most a tenth of the bars the group plays ---
{
  const bars = (count, from, to, fret) => Array.from({ length: count }, (_, bar) => (bar >= from && bar <= to ? `${fret}.3.1` : 'r.1')).join(' | ');
  const score = scoreFromTex(`\\track "A" ${STANDARD}
${bars(10, 0, 8, 5)} |
\\track "B" ${STANDARD}
${bars(10, 8, 9, 7)} |
\\track "C" ${STANDARD}
${bars(10, 6, 9, 9)} |`);
  const tracks = compared(score, ['guitar', 'guitar', 'guitar']);
  assert.deepEqual(suggestBarMerges(tracks), [], 'every pair clashes');
  assert.deepEqual(suggestBarMerges(tracks.slice(0, 2), [], { conflictShare: NEAR_FIT_CONFLICT_SHARE }), [{ kind: 'guitar', partIds: [0, 1], conflictBars: 1 }],
    'one bar of ten to choose');
  assert.deepEqual(suggestBarMerges([tracks[0], tracks[2]], [], { conflictShare: NEAR_FIT_CONFLICT_SHARE }), [], 'three bars of ten: too many');
}

// --- Copies: a staff of another track, an octave lower ---
{
  const score = scoreFromTex(`\\track "Piano (RH)" \\instrument 1
\\staff {score} c5.4 d5.4 e5.4 f5.4 | g5.1 |
\\staff {score} \\clef F4 c3.2 g3.2 | c3.1 |
\\track "Piano (LH)" \\instrument 1
\\staff {score} \\clef F4 c3.2 g3.2 | c3.1 |
\\track "Piano (LH) Print" \\instrument 1
\\staff {score} \\clef F4 c2.2 g2.2 | c2.1 |
\\track "Strings" \\instrument 48
\\staff {score} c3.2 g3.2 | c4.1 |`);
  const copies = trackCopies(score, [0, 1, 2, 3].map((trackIndex) => ({ trackIndex, kind: 'piano' })));
  assert.deepEqual([...copies], [[1, 0], [2, 0]], 'the left hand of the first track, also an octave lower; a different bar is no copy');

  // The table: the copies start unticked, so no RH / LH pair is made of them.
  const options = score.tracks.map((track, value) => ({ value, title: track.name, type: INSTRUMENT_TYPE.PIANO, noteCount: 4,
    staffHands: track.staves.length > 1, copyOf: copies.get(value) ?? null, imported: false }));
  const rows = initialRows(options, () => true);
  assert.deepEqual(rows.map((row) => [row.selected, row.part, row.hand]), [
    [true, '1', 'staves'], [false, '2', 'left'], [false, '3', 'left'], [true, '4', 'none'],
  ]);
}

// --- The table: hand pairs, parts, problems, suggestions ---
{
  const score = scoreFromTex(`\\track "Gtr 1" ${STANDARD}
5.3.1 | r.1 | r.1 |
\\track "Gtr 2" ${STANDARD}
r.1 | 7.3.1 | r.1 |
\\track "Drop D" \\tuning (e4 b3 g3 d3 a2 d2)
r.1 | r.1 | 0.6.1 |
\\track "Keys RH" \\instrument 0
\\staff {score} c5.1 | c5.1 | c5.1 |
\\track "Keys LH" \\instrument 0
\\staff {score} \\clef F4 c3.1 | c3.1 | c3.1 |`);
  const types = [INSTRUMENT_TYPE.GUITAR, INSTRUMENT_TYPE.GUITAR, INSTRUMENT_TYPE.GUITAR, INSTRUMENT_TYPE.PIANO, INSTRUMENT_TYPE.PIANO];
  const facts = new Map(score.tracks.map((_, index) => [index, { ...stringsOfScoreTrack(score, index), bars: barsOfScoreTrack(score, index) }]));
  const options = score.tracks.map((track, value) => ({ value, title: track.name, type: types[value], noteCount: 3, staffHands: false, copyOf: null, imported: false }));
  const rows = initialRows(options, () => true);
  assert.deepEqual(rows.map((row) => [row.part, row.hand]), [['1', 'none'], ['2', 'none'], ['3', 'none'], ['4', 'right'], ['4', 'left']],
    'the hands of one keys part by their names');

  const { fit, near } = suggestionsOf(rows, facts);
  assert.deepEqual(fit.map(({ rows: members }) => members.map((row) => row.value)), [[0, 1]], 'Drop D does not fit the standard tuning');
  assert.equal(near.length, 0);
  applySuggestion(fit[0], true);
  let parts = partsOf(rows, facts);
  assert.deepEqual(parts.map((part) => [part.number, part.trackIndexes, part.byBars, part.name]), [
    ['1', [0, 1], true, 'Gtr 1'], ['3', [2], false, 'Drop D'], ['4', [3, 4], false, 'Keys'],
  ]);
  assert.deepEqual(parts[2].hands, ['R', 'L']);
  assert.equal(parts[2].oneHandOnly, false);
  assert.equal(problemOf(parts), null);

  rows[4].hand = 'none';
  assert.equal(partsOf(rows, facts)[2].oneHandOnly, true, 'one hand alone gives the part none');

  rows[2].part = '1';
  parts = partsOf(rows, facts);
  assert.equal(problemOf(parts).reason, 'tracksDoNotFit', 'another tuning cannot be one part');
  rows[2].part = '4';
  assert.equal(problemOf(partsOf(rows, facts)).reason, 'mixedKinds', 'a guitar and keys cannot be one part');
  rows[2].part = '3';

  applySuggestion(fit[0], false);
  assert.deepEqual(partsOf(rows, facts).map((part) => part.trackIndexes), [[0], [1], [2], [3, 4]], 'unticked: their own parts again');
}

console.log('part-merge: all checks passed');
