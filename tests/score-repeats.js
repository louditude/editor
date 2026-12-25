// Repeats written out (src/services/scoreRepeats.js) and tempo changes inside a bar (ScoreDataExtractor.ticksToSeconds):
// the parts hold what alphaTab plays, when it plays it.
// Run: node --import ./tests/alias-register.mjs tests/score-repeats.js
import assert from 'node:assert/strict';
import * as at from '@coderline/alphatab';
import { ScoreDataExtractor } from '../src/services/ScoreDataExtractor.js';
import { getRawBendPoints } from '../src/services/bendCurve.js';
import { exportScoreGp7 } from '../src/services/pianoPart/guitarToPiano.js';
import { draftTimesOnEveryPass, lyricsOnEveryPass, playedBarStarts, timesOnEveryPass, writeOutRepeats } from '../src/services/scoreRepeats.js';
import { groupSyllablesByCapitals, LYRICS_TIMING_SCORE } from '../src/services/LyricsService.js';
import { loadScoreHeadless } from '../src/utils/loadScoreHeadless.js';

const extractor = new ScoreDataExtractor();
const round = (value) => Math.round(value * 1000) / 1000;

function scoreFromTex(tex) {
  const importer = new at.importer.AlphaTexImporter();
  importer.initFromString(tex, new at.Settings());
  return importer.readScore();
}

/** What the player does with a score: the bars in order, every struck note (tick, pitch), and the song's end. */
function played(score) {
  const midiFile = new at.midi.MidiFile();
  const generator = new at.midi.MidiFileGenerator(score, new at.Settings(), new at.midi.AlphaSynthMidiFileHandler(midiFile));
  generator.generate();
  const tickCache = generator.tickLookup;
  const notes = midiFile.events
    .filter((event) => event.type === at.midi.MidiEventType.NoteOn)
    .map((event) => `${event.track}:${event.tick}:${event.noteKey}`)
    .sort();
  return { tickCache, notes, end: tickCache.masterBars.at(-1).end };
}

/** Seconds of a tick, walked over alphaTab's own tempo map. */
function secondsOf(tickCache, tick) {
  const changes = tickCache.masterBars.flatMap((bar) => bar.tempoChanges);
  let seconds = 0;
  changes.forEach((change, index) => {
    const until = Math.min(tick, changes[index + 1]?.tick ?? tick);
    if (until > change.tick) seconds += ((until - change.tick) / 960) * (60 / change.tempo);
  });
  return seconds;
}

function partOf(score, trackIndex = 0) {
  const { tickCache } = played(score);
  const track = score.tracks[trackIndex];
  return {
    tickCache,
    groups: extractor.extractNotes(track, score, tickCache, extractor.extractTuning(track), null).filter((group) => group.g.length),
    beats: extractor.extractBeats(score, tickCache),
    measures: extractor.extractMeasures(score, tickCache),
  };
}

/** Written out, the score sounds the same and stands in the bars one after the other. */
function checkWrittenOut(name, score, expectedBars) {
  const before = played(score);
  const result = writeOutRepeats(score);
  assert.ok(result, `${name}: written out`);
  assert.deepEqual(result.playedBars.map((bar) => bar + 1), expectedBars, `${name}: bar order`);
  // The song file keeps the score as GP7: it has to come back the same.
  for (const [which, written] of [['score', result.score], ['its GP7', loadScoreHeadless(exportScoreGp7(result.score)).score]]) {
    const after = played(written);
    assert.deepEqual(after.notes, before.notes, `${name}: the notes of ${which}`);
    assert.equal(after.end, before.end, `${name}: the length of ${which}`);
    assert.deepEqual(after.tickCache.masterBars.map((bar) => bar.masterBar.index), expectedBars.map((_, index) => index), `${name}: ${which} is played as it stands`);
    const { groups, beats, measures } = partOf(written);
    assert.equal(beats.length, expectedBars.length, `${name}: bars of ${which}`);
    assert.ok(beats.every((bar, index) => index === 0 || bar.data[0] > beats[index - 1].data.at(-1)), `${name}: bars in order`);
    assert.deepEqual(measures, beats.map((bar) => bar.data[0]));
    groups.forEach((group) => {
      const bar = group.g[0].measure;
      assert.ok(group.time >= beats[bar].data[0] - 1e-6 && group.time < (beats[bar + 1]?.data[0] ?? Infinity), `${name}: a note in its bar`);
    });
  }
  assert.equal(writeOutRepeats(result.score), null, `${name}: nothing left to write out`);
  return result;
}

const bar = (fret) => `${fret}.3.4 ${fret}.3.4 ${fret}.3.4 ${fret}.3.4`;

// --- Nothing to do: the score itself stays ---
assert.equal(writeOutRepeats(scoreFromTex(`\\tempo 120 . ${bar(1)} | ${bar(2)}`)), null);
assert.equal(writeOutRepeats(scoreFromTex(`\\tempo 120 . \\ro ${bar(1)} | ${bar(2)}`)), null, 'a repeat that never closes');

// --- A plain repeat ---
{
  const score = scoreFromTex(`\\tempo 120 . \\ro ${bar(1)} | ${bar(2)} | \\rc 2 ${bar(3)} | ${bar(4)} | ${bar(5)}`);
  const { score: written } = checkWrittenOut('repeat', score, [1, 2, 3, 1, 2, 3, 4, 5]);
  const { groups, beats } = partOf(written);
  assert.deepEqual(beats.map((entry) => entry.data[0]), [0, 2, 4, 6, 8, 10, 12, 14]);
  assert.deepEqual(groups.map((group) => group.g[0].fret), [1, 2, 3, 1, 2, 3, 4, 5].flatMap((fret) => [fret, fret, fret, fret]));
  assert.deepEqual(groups.map((group) => round(group.time)), Array.from({ length: 32 }, (_, index) => index / 2));
}

// --- Alternate endings, three passes; a repeat inside the song with a tempo of its own ---
checkWrittenOut('endings', scoreFromTex(`\\tempo 120 . \\ro ${bar(1)} | \\ae 1 \\rc 2 ${bar(2)} | \\ae 2 ${bar(3)} | ${bar(4)}`), [1, 2, 1, 3, 4]);
checkWrittenOut('endings 1-2 and 3', scoreFromTex(`\\tempo 120 . \\ro ${bar(1)} | \\ae (1 2) \\rc 3 ${bar(2)} | \\ae 3 ${bar(3)}`), [1, 2, 1, 2, 1, 3]);
{
  const score = scoreFromTex(`\\tempo 120 . ${bar(1)} | \\ro \\tempo 90 ${bar(2)} | \\rc 2 \\tempo 60 ${bar(3)} | ${bar(4)}`);
  const { score: written } = checkWrittenOut('tempo', score, [1, 2, 3, 2, 3, 4]);
  const { tickCache } = played(score);
  assert.deepEqual(partOf(written).measures.map(round), tickCache.masterBars.map((entry) => round(secondsOf(tickCache, entry.start))));
}

// --- Jumps: D.S. al Coda ---
{
  const score = scoreFromTex([1, 2, 3, 4, 5].map(bar).join(' | '));
  score.masterBars[1].addDirection(at.model.Direction.TargetSegno);
  score.masterBars[2].addDirection(at.model.Direction.JumpDaCoda);
  score.masterBars[3].addDirection(at.model.Direction.JumpDalSegnoAlCoda);
  score.masterBars[4].addDirection(at.model.Direction.TargetCoda);
  checkWrittenOut('D.S. al Coda', score, [1, 2, 3, 4, 2, 3, 5]);
}

// --- Simile marks play the bars before them ---
{
  const score = scoreFromTex(`\\tempo 120 . ${bar(1)} | \\simile simple r.1 | \\simile simple r.1 | ${bar(4)}`);
  const { score: written } = checkWrittenOut('simile', score, [1, 2, 3, 4]);
  assert.deepEqual(partOf(written).groups.map((group) => group.g[0].fret), [1, 1, 1, 4].flatMap((fret) => [fret, fret, fret, fret]));
}

// --- What a note carries: bends as the file has them, slides, hammer-ons, chord names, sections; ids of its own ---
{
  const score = scoreFromTex(`
\\tempo 120
\\chord ("Am" 0 1 2 2 0 x)
.
\\ro \\section "Verse" 5.3{b (0 4 4 0)}.4 5.3{sl}.4 7.3{h}.4 8.3.4 | \\rc 2 (0.1 1.2 2.3).2{ch "Am"} 3.3{v}.2 | 3.3.1`);
  const { score: written } = writeOutRepeats(score);
  const bars = written.tracks[0].staves[0].bars;
  const beats = bars.flatMap((entry) => entry.voices[0].beats);
  const ids = beats.map((beat) => beat.id);
  assert.equal(new Set(ids).size, ids.length, 'beat ids');
  assert.deepEqual(getRawBendPoints(bars[2].voices[0].beats[0].notes[0]), getRawBendPoints(score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0]));
  const { groups } = partOf(written);
  const strip = ({ time, originalTime, ...group }) => ({ ...group, g: group.g.map(({ time: t, originalTime: o, measure, slideId, ...note }) => note) });
  assert.deepEqual(groups.slice(6, 12).map(strip), groups.slice(0, 6).map(strip));
  assert.ok(groups[0].g[0].bendValues.length && groups[7].g[0].slide && groups[8].g[0].hopo);
  assert.deepEqual(groups.filter((group) => group.chordName).map((group) => round(group.time)), [2, 6]);
  assert.deepEqual([...new Set(groups.filter((group) => group.section).map((group) => group.g[0].measure))], [0, 2]);
}

// --- Ties over a jump ---
{
  // Bar 3 ties into bar 4; the repeat goes back to bar 2, which is tied to bar 1.
  const score = scoreFromTex('\\tempo 120 . 5.3.1 | \\ro -.3.2 7.3.2 | \\rc 2 9.3.1 | -.3.1');
  const { groups } = partOf(writeOutRepeats(score).score);
  assert.deepEqual(groups.map((group) => [group.g[0].fret, round(group.time), round(group.g[0].duration)]),
    [[5, 0, 3], [7, 3, 1], [9, 4, 2], [5, 6, 1], [7, 7, 1], [9, 8, 4]], 'struck again where nothing is held');
}
{
  const score = scoreFromTex('\\tempo 120 . 5.3.1 | \\ro -.3.2 5.3.2 | \\rc 2 5.3.1 | 9.3.1');
  const { groups } = partOf(writeOutRepeats(score).score);
  assert.deepEqual(groups.map((group) => round(group.time)), [0, 3, 4, 7, 8, 10], 'the last bar of the first pass holds the same note on');
}

// --- A pickup bar inside the repeat stays short ---
{
  const score = scoreFromTex(`\\tempo 120 . \\ac \\ro 1.3.4 | \\rc 2 ${bar(2)} | ${bar(3)}`);
  const { score: written } = checkWrittenOut('pickup', score, [1, 2, 1, 2, 3]);
  assert.deepEqual(partOf(written).measures.map(round), [0, 0.5, 2.5, 3, 5]);
  assert.deepEqual(partOf(written).beats[2].data.map(round), [2.5]);
}

// --- Two tracks, two staves ---
{
  const score = scoreFromTex(`\\tempo 120 . \\track "A" \\ro ${bar(1)} | \\rc 2 ${bar(2)} | ${bar(3)} \\track "B" ${bar(5)} | ${bar(6)} | ${bar(7)}`);
  const { score: written } = checkWrittenOut('tracks', score, [1, 2, 1, 2, 3]);
  assert.deepEqual(partOf(written, 1).groups.map((group) => group.g[0].fret), [5, 6, 5, 6, 7].flatMap((fret) => [fret, fret, fret, fret]));
}

// --- MusicXML repeats ---
{
  const note = (step) => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note>`;
  const xml = `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1">
<measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><barline location="left"><repeat direction="forward"/></barline>${note('C')}</measure>
<measure number="2"><barline location="left"><ending number="1" type="start"/></barline>${note('D')}<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline></measure>
<measure number="3"><barline location="left"><ending number="2" type="start"/></barline>${note('E')}<barline location="right"><ending number="2" type="stop"/></barline></measure>
</part></score-partwise>`;
  const { score } = loadScoreHeadless(new TextEncoder().encode(xml));
  const { score: written } = checkWrittenOut('MusicXML', score, [1, 2, 1, 3]);
  assert.deepEqual(partOf(written).groups.map((group) => group.g[0].midi % 12), [0, 2, 0, 4]);
}

// --- MusicXML slurs on every pass ---
{
  const half = (step, slur) =>
    `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>2</duration><type>half</type>${slur ? `<notations><slur type="${slur}" number="1"/></notations>` : ''}</note>`;
  // |: (C D) (E | F) :| G (A ... over the repeat's end: from F of bar 2 to G of bar 3.
  const xml = `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>P</part-name></score-part></part-list><part id="P1">
<measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><barline location="left"><repeat direction="forward"/></barline>${half('C', 'start')}${half('D', 'stop')}</measure>
<measure number="2">${half('E', 'start')}${half('F', 'stop')}<barline location="right"><repeat direction="backward"/></barline></measure>
<measure number="3">${half('G')}${half('A')}</measure>
</part></score-partwise>`;
  const shape = (score) =>
    score.tracks[0].staves[0].bars
      .map((bar) => bar.voices[0].beats.map((beat) => beat.notes.map((note) => {
        assert.ok(!note.isSlurDestination || note.slurOrigin, 'no slur end without its start: it breaks the drawing');
        return `${note.isSlurOrigin ? '(' : ''}${note.tone}${note.isSlurDestination ? ')' : ''}`;
      }).join('')).join(' '))
      .join(' | ');
  const { score } = loadScoreHeadless(new TextEncoder().encode(xml));
  const crossing = xml.replace(`${half('E', 'start')}${half('F', 'stop')}`, `${half('E')}${half('F', 'start')}`).replace(`${half('G')}${half('A')}`, `${half('G', 'stop')}${half('A')}`);
  const { score: over } = loadScoreHeadless(new TextEncoder().encode(crossing));
  assert.equal(shape(score), '(0 2) | (4 5) | 7 9');
  assert.equal(shape(writeOutRepeats(score).score), '(0 2) | (4 5) | (0 2) | (4 5) | 7 9');
  assert.equal(shape(over), '(0 2) | 4 (5 | 7) 9');
  assert.equal(shape(writeOutRepeats(over).score), '(0 2) | 4 5 | (0 2) | 4 (5 | 7) 9', 'over the end of a repeat: on the last pass');
}

// --- Bar times of a recording ---
{
  const order = [0, 1, 2, 0, 1, 2, 3, 4];
  const own = [0, 2, 4, 6, 8, 10, 12, 14];
  const perPlayed = own.map((time) => time * 1.1);
  assert.equal(playedBarStarts(perPlayed, order, own), perPlayed, 'a time per played bar is taken as it is');
  assert.deepEqual(playedBarStarts([1, 3, 5, 14, 16], order, own).map(round), [1, 3, 5, 7.25, 9.5, 11.75, 14, 16]);
  // The last bars have no first pass after them: the last known tempo goes on.
  assert.deepEqual(playedBarStarts([1, 3, 5], [0, 1, 2, 1, 2], [0, 2, 4, 6, 8]).map(round), [1, 3, 5, 7, 9]);
}

// --- An importer's lyrics and preset changes on every pass (game T-478) ---
{
  // |: 1 2 :| 3 at 120 bpm: bars of 2 s; written 1 2 3, played 1 2 1 2 3.
  const score = scoreFromTex(`\\tempo 120 . \\ro ${bar(1)} | \\rc 2 ${bar(2)} | ${bar(3)}`);
  const written = loadScoreHeadless(exportScoreGp7(score));
  const scoreFrom = extractor.extractBeats(written.score, written.tickCache).map((entry) => entry.data[0]);
  const result = writeOutRepeats(score);
  const scoreTo = partOf(result.score).beats.map((entry) => entry.data[0]);
  // alphaTab times a written bar at its first pass: bar 2 "lasts" until bar 3, after the repeat. The importer's times
  // stand on that grid, so the bar positions come back from it exactly.
  assert.deepEqual(scoreFrom.map(round), [0, 2, 8]);
  assert.deepEqual(scoreTo.map(round), [0, 2, 4, 6, 8]);
  // The recording per written bar, as an importer gives it: bar 3 starts after the repeat was played.
  const recordingFrom = [1, 3, 9];
  const recording = { from: recordingFrom, to: playedBarStarts(recordingFrom, result.playedBars, scoreTo) };
  assert.deepEqual(recording.to.map(round), [1, 3, 5, 7, 9]);
  const passes = timesOnEveryPass(result.playedBars, recording, { from: scoreFrom, to: scoreTo });

  // Preset changes: the starting sound once, a change in bar 2 on both passes, one in bar 3 once.
  const changeAt = (position) => {
    const index = Math.floor(position);
    const length = (recordingFrom[index + 1] ?? recordingFrom[index] * 2 - recordingFrom[index - 1]) - recordingFrom[index];
    return Math.round((recordingFrom[index] + (position - index) * length) * 1000) / 1000;
  };
  assert.deepEqual(passes.change(0), [0]);
  assert.deepEqual(passes.change(1), [1], 'a change on the first downbeat is the starting sound');
  assert.deepEqual(passes.change(changeAt(1.5)), [4, 8], 'half of bar 2, on both passes');
  assert.deepEqual(passes.change(changeAt(1) - 0.0004), [3, 7], 'a time rounded to just before a bar line');
  assert.deepEqual(passes.change(changeAt(2.25)), [9.5]);

  // Lyrics placed on bar grids: bar positions → seconds, then grouped into lines.
  const syllables = [
    { text: 'One', start: 0.5, end: 1 },
    { text: 'two', start: 1, end: 1.5 },
    { text: 'Three', start: 2, end: 2.5 },
  ];
  const barPosToSec = (pos, starts) => {
    const i = Math.max(0, Math.min(starts.length - 1, Math.floor(pos)));
    const len = (starts[i + 1] ?? 2 * starts[i] - (starts[i - 1] ?? starts[i])) - starts[i];
    return starts[i] + len * (pos - i);
  };
  const buildLyricsTrack = (name, syls, scoreStarts, recStarts) => ({
    name, lang: '', timing: LYRICS_TIMING_SCORE, audioIds: [],
    lines: groupSyllablesByCapitals(syls.map((s) => ({
      text: s.text,
      time: barPosToSec(s.start, recStarts),
      duration: Math.max(0, barPosToSec(s.end, recStarts) - barPosToSec(s.start, recStarts)),
      originalTime: barPosToSec(s.start, scoreStarts),
      originalDuration: Math.max(0, barPosToSec(s.end, scoreStarts) - barPosToSec(s.start, scoreStarts)),
    }))),
  });
  const track = buildLyricsTrack('Lead Vocals', syllables, scoreFrom, recordingFrom);
  assert.deepEqual(track.lines.map((line) => line.syllables.length), [2, 1]);
  const out = lyricsOnEveryPass(track, passes);
  const all = out.lines.flatMap((line) => line.syllables);
  assert.deepEqual(all.map((syllable) => syllable.text), ['One', 'two', 'One', 'two', 'Three']);
  assert.deepEqual(all.map((syllable) => syllable.time), [2, 3, 6, 7, 9]);
  assert.deepEqual(all.map((syllable) => syllable.duration), [1, 1, 1, 1, 1]);
  assert.deepEqual(all.map((syllable) => syllable.originalTime), [1, 2, 5, 6, 8]);
  assert.deepEqual(all.map((syllable) => syllable.originalDuration), [1, 1, 1, 1, 1]);
  assert.deepEqual(out.lines.map((line) => line.syllables.map((syllable) => syllable.text).join(' ')), ['One two', 'One two', 'Three']);
  assert.equal(out.timing, track.timing);
  assert.equal(out.name, 'Lead Vocals');

  // The draft import takes both grids from the score file itself.
  const fromFile = draftTimesOnEveryPass(exportScoreGp7(score), result.playedBars, recordingFrom);
  assert.deepEqual(lyricsOnEveryPass(track, fromFile), out);
  assert.deepEqual(fromFile.change(changeAt(1.5)), [4, 8]);
  // Without bar times the score's own tempo: the importer timed everything on the written score.
  const untimed = buildLyricsTrack('Lead Vocals', syllables, scoreFrom, scoreFrom);
  const onScore = lyricsOnEveryPass(untimed, draftTimesOnEveryPass(exportScoreGp7(score), result.playedBars, []));
  assert.deepEqual(onScore.lines.flatMap((line) => line.syllables.map((syllable) => syllable.time)), [1, 2, 5, 6, 8]);
  assert.equal(draftTimesOnEveryPass(exportScoreGp7(score), [0, 1, 2], recordingFrom), null, 'other bars than the editor loaded');
}

// --- Tempo changes inside a bar ---
{
  const score = scoreFromTex(`\\tempo 120 . ${[1, 2, 3, 4].map(bar).join(' | ')}`);
  score.masterBars[1].tempoAutomations.push(at.model.Automation.buildTempoAutomation(false, 0.5, 100, 2));
  score.masterBars[2].tempoAutomations.push(at.model.Automation.buildTempoAutomation(false, 0.25, 60, 2), at.model.Automation.buildTempoAutomation(false, 0.75, 240, 2));
  const { tickCache, groups, beats } = partOf(score);
  for (let tick = 0; tick <= 4 * 3840; tick += 240) {
    assert.equal(round(extractor.ticksToSeconds(tick, tickCache)), round(secondsOf(tickCache, tick)), `tick ${tick}`);
  }
  assert.deepEqual(beats.flatMap((entry) => entry.data).map(round), groups.map((group) => round(group.time)), 'bars and notes on the same beats');
  assert.deepEqual(beats[1].data.map(round), [2, 2.5, 3, 3.6]);
  assert.equal(groups.length, 16);
}

console.log('score repeats: all checks passed');
