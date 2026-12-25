/* global globalThis */
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { INSTRUMENT_TYPE } from '../src/constants/instrumentTypes.js';
import { resolveInstrumentTypeFromTrack } from '../src/services/ScoreImportService.js';
import { estimateDifficulty } from '../src/services/difficulty/DifficultyEstimator.js';
import { readChecklistSnapshot, songChecklistSteps } from '../src/services/songChecklist.js';
import { loadScoreHeadless } from '../src/utils/loadScoreHeadless.js';
import { projectStore } from '../src/store/project.js';
import { isBassTuning, scoreTrackRole, typeForRole } from '../src/utils/scoreTracks.js';
import { Tuning, applyMusicXmlTuning } from '../src/utils/tuning.js';

const GUITAR7 = [35, 40, 45, 50, 55, 59, 64];
const GUITAR8 = [30, ...GUITAR7];
const BASS5 = [23, 28, 33, 38, 43];
const BASS6 = [...BASS5, 48];
const BASS_VI = [28, 33, 38, 43, 47, 52];

for (const [tuning, program, role, name] of [
  [GUITAR7, null, 'guitar'], [GUITAR8, null, 'guitar'],
  [BASS5, null, 'bass'], [BASS5, 25, 'bass'], [BASS5, 35, 'bass'],
  [BASS6, null, 'bass'], [BASS6, 29, 'bass'],
  [BASS_VI, null, 'guitar', 'Bass VI'], [BASS_VI, 25, 'guitar', 'Bass VI'],
  [BASS_VI, 33, 'bass', 'Bass VI'],
]) {
  assert.equal(isBassTuning(tuning, program), role === 'bass');
  assert.equal(scoreTrackRole({ name, tuning, program }), role);
  assert.equal(resolveInstrumentTypeFromTrack({ name, staves: [{ tuning }], playbackInfo: { program } }), typeForRole(role));
}
assert.equal(isBassTuning(BASS5, 48), false, 'a MIDI strings patch does not become a bass');

const dom = new JSDOM();
globalThis.DOMParser = dom.window.DOMParser;
const steps = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'];
function tuningXml(tuning, program) {
  const midiInstrument = program == null ? '' : `<midi-instrument id="I"><midi-program>${program + 1}</midi-program></midi-instrument>`;
  const lines = tuning.map((midi, index) => `<staff-tuning line="${index + 1}">
    <tuning-step>${steps[midi % 12]}</tuning-step>
    <tuning-alter>${[1, 3, 6, 8, 10].includes(midi % 12) ? 1 : 0}</tuning-alter>
    <tuning-octave>${Math.floor(midi / 12) - 1}</tuning-octave>
  </staff-tuning>`).reverse().join('');
  return `<score-partwise><part-list><score-part id="P1"><part-name>Track</part-name>${midiInstrument}
    </score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions>
    <clef><sign>TAB</sign></clef><staff-details><staff-lines>${tuning.length}</staff-lines>
    ${lines}</staff-details></attributes><note><pitch><step>E</step><octave>3</octave></pitch><duration>1</duration>
    <type>quarter</type><notations><technical><string>${tuning.length}</string><fret>0</fret></technical></notations>
    </note></measure></part></score-partwise>`;
}
const detector = new Tuning();
for (const [tuning, program] of [[GUITAR7, null], [GUITAR8, 26], [BASS5, 26], [BASS6, 33], [BASS_VI, 33]]) {
  assert.deepEqual(detector.detect(tuningXml(tuning, program), 'P1'), tuning);
  assert.deepEqual(detector.detect(tuningXml(tuning.map(midi => midi + 12), program), 'P1'), tuning);
}
assert.deepEqual(detector.detect(tuningXml(BASS6, null), 'P1'), BASS6);
assert.deepEqual(detector.detect(tuningXml(GUITAR7.map(midi => midi + 2), 25), 'P1', { capo: 2 }), GUITAR7);
{
  const xml = tuningXml(GUITAR7.map(midi => midi + 12), 29);
  const { score } = loadScoreHeadless(new TextEncoder().encode(xml));
  const track = score.tracks[0];
  const staff = track.staves[0];
  const note = staff.bars[0].voices[0].beats[0].notes[0];
  assert.equal(note.realValue, GUITAR7[0] + 12);
  applyMusicXmlTuning(track, detector.detect(xml, 'P1'));
  assert.equal(note.realValue, GUITAR7[0]);
  assert.deepEqual(staff.tuning, GUITAR7.slice().reverse());
}
dom.window.close();

// Build note groups directly (one open note per string, repeated for the difficulty model).
function makeNoteGroups(tuning) {
  return Array.from({ length: tuning.length * 2 }, (_, i) => {
    const string = (i % tuning.length) + 1;
    return { g: [{ string, fret: 0, midi: tuning[string - 1] }], time: i * 0.5, duration: 0.25, measure: Math.floor(i / 4) };
  });
}
const guitarNotes = makeNoteGroups(GUITAR7);
const beats = [{ from: 0, to: 2, data: [0, 0.5, 1, 1.5] }, { from: 2, to: 4, data: [2, 2.5, 3, 3.5] }];
const difficulty = estimateDifficulty({ kind: 'guitar', notes: guitarNotes, beats });
assert.ok(Number.isFinite(difficulty?.score), 'difficulty rates a part using all seven strings');

// Build a project package in memory and load it into the project store.
{
  const makeNotesJson = (tuning) => ({
    notes: makeNoteGroups(tuning),
    measures: [{ from: 0, to: tuning.length }],
  });
  const manifest = {
    manifestMeta: { title: 'Extended Range', artist: 'Test' },
    audios: [],
    instruments: [
      { name: 'Guitar 7', type: INSTRUMENT_TYPE.GUITAR, tuning: GUITAR7.slice().reverse(), capo: 0, hz: 440 },
      { name: 'Bass 5', type: INSTRUMENT_TYPE.BASS, tuning: BASS5.slice().reverse(), capo: 0, hz: 440 },
    ],
  };
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest));
  zip.file('notes0.json', JSON.stringify(makeNotesJson(GUITAR7)));
  zip.file('notes1.json', JSON.stringify(makeNotesJson(BASS5)));
  await projectStore.applyProjectObject(zip);
  projectStore.addInstrument(INSTRUMENT_TYPE.GUITAR, [], [], GUITAR8.slice().reverse());
  projectStore.addInstrument(INSTRUMENT_TYPE.BASS, [], [], BASS6.slice().reverse());
  const checks = songChecklistSteps(readChecklistSnapshot(projectStore));
  assert.deepEqual(projectStore.getSaveObject().instruments.map(part => part.tuning.length), [7, 5, 8, 6]);
  projectStore.getInstruments().forEach((part) => {
    part.tuning = part.tuning.slice(0, part.type === INSTRUMENT_TYPE.BASS ? 4 : 6);
  });
  assert.deepEqual(songChecklistSteps(readChecklistSnapshot(projectStore)), checks);
  projectStore.clear();
}

console.log('Extended range: track roles, MusicXML, difficulty and project store round trip passed.');
