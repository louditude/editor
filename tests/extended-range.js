/* global globalThis */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import { INSTRUMENT_TYPE } from '../src/constants/instrumentTypes.js';
import { scoreToGp5 } from '../src/psarc/core/score-to-gp5.js';
import { resolveInstrumentTypeFromTrack } from '../src/services/ScoreImportService.js';
import { estimateDifficulty } from '../src/services/difficulty/DifficultyEstimator.js';
import { readChecklistSnapshot, songChecklistSteps } from '../src/services/songChecklist.js';
import { classifyTrack, describeTracks } from '../src/songsterr/client.js';
import { buildGp7, extractArrangements } from '../src/songsterr/convert.js';
import { loadScoreHeadless } from '../src/utils/loadScoreHeadless.js';
import { writeSngzip } from '../src/songsterr/sngzip.js';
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
  assert.equal(classifyTrack({ tuning: tuning.slice().reverse(), instrumentId: program }), role);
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

const bars = [{ TimeNominator: 4, TimeDenominator: 4, BeatsPerMinute: 120 }];
const seven = { Name: 'Seven', NumStrings: 7, Tuning: GUITAR7.slice().reverse(), Bars: bars };
const eight = { Name: 'Eight', NumStrings: 8, Tuning: GUITAR8.slice().reverse(), Bars: bars };
const warnings = [];
const warn = console.warn;
let gp5;
try {
  console.warn = (message) => warnings.push(message);
  gp5 = scoreToGp5({ Tracks: [eight, seven] });
  assert.equal(scoreToGp5({ Tracks: [eight] }), null, 'do not write an unreadable GP5 when every track was skipped');
} finally {
  console.warn = warn;
}
assert.deepEqual(gp5, scoreToGp5({ Tracks: [seven] }));
assert.match(warnings.join('\n'), /GP5 export skipped "Eight": 8 strings/);
const { score } = loadScoreHeadless(gp5);
assert.deepEqual(score.tracks.map((track) => track.name), ['Seven']);
assert.equal(score.tracks[0].staves[0].tuning.length, 7);

// Revisions in Songsterr's data shape, one open note on every string, repeated so the difficulty model also runs.
const meta = { songId: 1, revisionId: 1, title: 'Extended Range', artist: 'Test', seconds: 4 };
const revisions = [GUITAR7, BASS5].map((lowToHigh, partId) => {
  const tuning = lowToHigh.slice().reverse();
  const instrumentId = partId === 0 ? 29 : 25; // A five-string track with the guitar sound still imports as bass.
  const beats = Array.from({ length: 8 }, (_, index) => ({
    duration: [1, 4], type: 4, notes: [{ string: index % tuning.length, fret: 0 }],
  }));
  const measures = [beats.slice(0, 4), beats.slice(4)].map((section) => ({
    signature: [4, 4], voices: [{ beats: section }],
  }));
  return {
    partId, revision: { tuning, instrumentId, measures },
    trackMeta: { partId, instrumentId, tuning, name: `Track ${partId + 1}`, isDrums: false },
  };
});
const songTracks = describeTracks({ tracks: revisions.map((entry) => entry.trackMeta) }).tracks;
const parts = songTracks.map(({ kind, partId }) => ({ kind, partIds: [partId] }));
const packedScore = buildGp7(meta, revisions);
const extracted = extractArrangements({ ...packedScore, revisions, parts, songTracks });
const difficulty = estimateDifficulty({ kind: 'guitar', notes: extracted.arrangements[0].notes, beats: extracted.beats });
assert.ok(Number.isFinite(difficulty?.score), 'difficulty rates a part using all seven strings');

const dir = await mkdtemp(join(tmpdir(), 'editor-extended-range-'));
const path = join(dir, 'extended.sngzip');
try {
  await writeSngzip({ outFile: path, meta, audios: [], ...extracted });
  const zip = await JSZip.loadAsync(await readFile(path));
  const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
  for (const [index, tuning, type] of [
    [0, GUITAR7, INSTRUMENT_TYPE.GUITAR],
    [1, BASS5, INSTRUMENT_TYPE.BASS],
  ]) {
    assert.equal(manifest.instruments[index].type, type);
    assert.deepEqual(manifest.instruments[index].tuning, tuning.slice().reverse());
    const data = JSON.parse(await zip.file(`notes${index}.json`).async('string'));
    const notes = data.notes.flatMap(group => group.g);
    const strings = new Set(notes.map(note => note.string));
    assert.deepEqual([...strings].sort(), tuning.map((_, string) => string + 1));
    for (const note of notes) assert.equal(note.midi, tuning[note.string - 1], 'MIDI pitch matches its open string');
  }
  await projectStore.applyProjectObject(zip);
  projectStore.addInstrument(INSTRUMENT_TYPE.GUITAR, [], [], GUITAR8.slice().reverse());
  projectStore.addInstrument(INSTRUMENT_TYPE.BASS, [], [], BASS6.slice().reverse());
  const checks = songChecklistSteps(readChecklistSnapshot(projectStore));
  assert.deepEqual(projectStore.getSaveObject().instruments.map(part => part.tuning.length), [7, 5, 8, 6]);
  // Tunings only describe the parts. They do not affect the editor's readiness checks.
  projectStore.getInstruments().forEach((part) => {
    part.tuning = part.tuning.slice(0, part.type === INSTRUMENT_TYPE.BASS ? 4 : 6);
  });
  assert.deepEqual(songChecklistSteps(readChecklistSnapshot(projectStore)), checks);
  projectStore.clear();
} finally {
  await unlink(path).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  await rmdir(dir);
}

console.log('Extended range: track roles, MusicXML, GP5 limits, difficulty and SNGZIP round trip passed.');
