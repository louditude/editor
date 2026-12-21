// The score a song keeps and the bars it brings: another score after the parts of the first were deleted
// (src/services/ScoreImportService.js), the score file removed or replaced, presets of old packages (src/store/project.js).
// Run: node --import ./tests/alias-register.mjs tests/score-import.js
import assert from 'node:assert/strict';
import { scoreService } from '../src/services/ScoreService.js';
import { importTrackToProject } from '../src/services/ScoreImportService.js';
import { projectStore } from '../src/store/project.js';

const GUITAR = [64, 59, 55, 50, 45, 40];

/** A score of `bars` 4/4 bars at `bpm`, as the score service reads it. */
function scoreAt(bpm, bars) {
  const beats = Array.from({ length: bars }, (_, bar) => ({ data: [0, 1, 2, 3].map((beat) => ((bar * 4 + beat) * 60) / bpm) }));
  return {
    notes: beats.map((bar, measure) => ({ time: bar.data[0], measure, g: [{ s: 0, f: measure % 5, l: 0.2 }] })),
    sheets: [],
    tuning: [...GUITAR],
    measures: beats.map((bar) => bar.data[0]),
    beats,
  };
}

function importPart(score) {
  scoreService.calculateData = async () => structuredClone(score);
  return importTrackToProject({ source: null, trackIndex: 0, instrumentType: 1 });
}

const barTwo = () => projectStore.getBeats()[1].data[0];

projectStore.clear();
await importPart(scoreAt(120, 50));
assert.equal(barTwo(), 2, 'the first part brings its bars');
await importPart(scoreAt(90, 40));
assert.equal(barTwo(), 2, 'another part keeps the bars of the song');
projectStore.deleteInstrument(1);
projectStore.deleteInstrument(0);
await importPart(scoreAt(90, 40));
assert.equal(projectStore.getBeats().length, 40, 'a score imported after every part was deleted brings its own bars');
assert.ok(Math.abs(barTwo() - 8 / 3) < 1e-9, '…at its own tempo');
assert.deepEqual(projectStore.getBeatsOriginal(), projectStore.getBeats(), '…the original bars too');

const xml = new File(['<score-partwise/>'], 'wrong.musicxml');
projectStore.setScoreFile(xml, xml.name);
assert.equal(projectStore.getScoreFile(), xml);
projectStore.setScoreFile(null);
assert.equal(projectStore.getScoreFile(), null, 'a removed MusicXML score is gone');
projectStore.setScoreFile(xml, xml.name);
const gp = new File(['x'], 'right.gp');
projectStore.setScoreFile(gp, gp.name);
assert.equal(projectStore.getMusicXml(), null, 'a replaced MusicXML score is gone');
assert.equal(projectStore.getScoreFile(), gp);

projectStore.setInstrumentPresets(0, ['Lead;3;{"Elements":[]}', 'Just a name', '']);
assert.deepEqual(
  projectStore.getInstruments()[0].presets.map(({ name, code }) => [name, code]),
  [['Lead', '{"Elements":[]}'], ['Just a name', ''], ['Preset 3', '']],
  'presets of old packages keep their chain'
);

projectStore.clear();
console.log('score import: all checks passed');
