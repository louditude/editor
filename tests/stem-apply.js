/**
 * Stem split result -> project (src/services/StemApplyService.js) and the model choice rule
 * (src/stemEngine/choice.js). Run: npm run test:stem-apply
 */
import { projectStore } from '../src/store/project.js';
import { applyStemsToProject } from '../src/services/StemApplyService.js';
import { STEM_AUDIO_ROLE_ORDER, STEM_BASS, STEM_DRUMS, STEM_GUITAR, STEM_PIANO, STEM_VOCALS, guitarTrackBudget } from '../src/constants/stemAudio.js';
import { guitarArrangementCount, guitarPartsForSplit } from '../src/stemEngine/guitarParts.js';
import { STEM_MOVE_NAMES, setStemAbsent, stemMoveTargets } from '../src/stemEngine/stemMoves.js';
import { INSTRUMENT_TYPE } from '../src/constants/instrumentTypes.js';
import { BEST_QUALITY_AUTO_LIMIT_SECONDS, STEM_MODEL_BEST, STEM_MODEL_FAST, autoStemModel, formatDuration } from '../src/stemEngine/choice.js';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function sameArray(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function fakeStems() {
  return Object.fromEntries(['drums', 'bass', 'vocals', 'guitar', 'piano', 'other'].map((name, i) => [name, new Uint8Array([i])]));
}

function setUpImportedSong() {
  projectStore.clear();
  const mix = new File([new Uint8Array([9])], 'song_full.mp3', { type: 'audio/mpeg' });
  projectStore.addAudio(mix, 'Full song');
  projectStore.addInstrument(INSTRUMENT_TYPE.GUITAR, [], [], [], [], 440, 0, 'Lead');
  projectStore.addInstrument(INSTRUMENT_TYPE.GUITAR, [], [], [], [], 440, 0, 'Rhythm');
  projectStore.addInstrument(INSTRUMENT_TYPE.BASS, [], [], [], [], 440, 0, 'Bass');
  projectStore.addInstrument(INSTRUMENT_TYPE.PIANO, [], [], [], [], 440, 0, 'Keys');
  projectStore.addInstrument(INSTRUMENT_TYPE.DRUMS, [], [], [], [], 440, 0, 'Drums');
  projectStore.addLyricsTrack({ name: 'Lyrics', lines: [{ syllables: [{ text: 'test', time: 1, duration: 0.5 }] }], audioIds: [0] });
  projectStore.setActiveAudioId(0);
  projectStore.setActiveInstrumentId(0);
  return mix;
}

function testApply() {
  const mix = setUpImportedSong();
  const revision = projectStore.audioRevision;
  const applied = applyStemsToProject({ stems: fakeStems(), mixFile: mix, songKey: 'song' });
  assert(applied === true, 'stems must apply while the mix is in the project');

  const audios = projectStore.getAudios();
  assert(sameArray(audios.map((a) => a.description), STEM_AUDIO_ROLE_ORDER), `audio tracks must be the six stems, got ${audios.map((a) => a.description)}`);
  assert(!audios.some((a) => a.file === mix), 'the mix must be removed');
  assert(audios[STEM_GUITAR].file.name === 'song_Guitar.mp3', 'stem files are named after the song key and role');

  const ids = projectStore.getInstruments().map((inst) => inst.audioIds);
  assert(sameArray(ids, [[STEM_GUITAR], [STEM_GUITAR], [STEM_BASS], [STEM_PIANO], [STEM_DRUMS]]), `parts must point at their stems, got ${JSON.stringify(ids)}`);
  assert(sameArray(projectStore.getLyricsTracks()[0].audioIds, [STEM_VOCALS]), 'lyrics must point at the vocals stem');
  assert(projectStore.getActiveAudioId() === STEM_GUITAR, 'the waveform must show the stem of the part being edited');
  assert(projectStore.audioRevision === revision + 1, 'audioRevision must bump so the waveform reloads');
}

function testDroppedWhenSongClosed() {
  setUpImportedSong();
  const otherMix = new File([new Uint8Array([7])], 'other_full.mp3', { type: 'audio/mpeg' });
  const applied = applyStemsToProject({ stems: fakeStems(), mixFile: otherMix, songKey: 'other' });
  assert(applied === false, 'stems of a mix that is not in the project must be dropped');
  assert(projectStore.getAudioCount() === 1 && projectStore.getAudios()[0].description === 'Full song', 'the project must stay untouched');
}

function testMissingStem() {
  const mix = setUpImportedSong();
  const stems = fakeStems();
  delete stems.piano;
  let threw = false;
  try {
    applyStemsToProject({ stems, mixFile: mix, songKey: 'song' });
  } catch {
    threw = true;
  }
  assert(threw, 'a missing stem must throw');
  assert(projectStore.getAudioCount() === 1, 'a failed apply must not touch the project');
}

// "This song has no guitar: move its sound to Bass": no Guitar track, the guitar parts point at Bass.
function testStemMoves() {
  const mix = setUpImportedSong();
  const stems = fakeStems();
  delete stems.guitar;
  assert(applyStemsToProject({ stems, mixFile: mix, songKey: 'song', stemMoves: { guitar: 'bass' } }) === true, 'moved stems must apply');
  const names = projectStore.getAudios().map((a) => a.description);
  assert(sameArray(names, ['Drums', 'Bass', 'Vocals', 'Piano', 'Other']), `tracks: ${names}`);
  const ids = projectStore.getInstruments().map((inst) => inst.audioIds);
  assert(sameArray(ids, [[1], [1], [1], [3], [0]]), `audioIds: ${JSON.stringify(ids)}`);
  assert(projectStore.getActiveAudioId() === 1, 'the waveform shows the stem of the part being edited');

  let moves = setStemAbsent({}, 'guitar', true);
  assert(sameArray(moves, { guitar: 'other' }), 'a ticked stem starts on Other');
  assert(sameArray(stemMoveTargets('guitar', moves), ['Drums', 'Bass', 'Vocals', 'Piano', 'Other']), 'not to itself');
  moves = { guitar: 'bass' };
  assert(sameArray(stemMoveTargets('piano', moves), ['Drums', 'Bass', 'Vocals', 'Other']), 'not to a stem that is gone');
  moves = setStemAbsent(moves, 'bass', true);
  assert(sameArray(moves, { guitar: 'other', bass: 'other' }), 'a stem that goes away gives up what it took');
  assert(!stemMoveTargets('guitar', moves).includes('Bass'), 'gone stems are no target');
  assert(sameArray(setStemAbsent(moves, 'bass', false), { guitar: 'other' }), 'unticking drops the move');

  // A vocal extract (owner 2026-12-06): everything but Vocals goes into Other; Other is never a source.
  moves = ['drums', 'bass', 'guitar', 'piano'].reduce((next, stem) => setStemAbsent(next, stem, true), {});
  assert(sameArray(stemMoveTargets('drums', moves), ['Vocals', 'Other']), `only Vocals and Other are left: ${stemMoveTargets('drums', moves)}`);
  assert(!STEM_MOVE_NAMES.includes('other'), 'Other always stays');
  const mixFile = new File([new Uint8Array([1])], 'mix.mp3', { type: 'audio/mpeg' });
  projectStore.clear();
  projectStore.addAudio(mixFile, 'Full song');
  projectStore.addInstrument(INSTRUMENT_TYPE.DRUMS, [], [], [], [], 440, 0, 'Drums');
  projectStore.addInstrument(INSTRUMENT_TYPE.BASS, [], [], [], [], 440, 0, 'Bass');
  projectStore.addLyricsTrack({ name: 'Lyrics', lines: [{ syllables: [{ text: 'la', time: 1, duration: 0.5 }] }], audioIds: [0] });
  applyStemsToProject({ stems: { vocals: new Uint8Array([2]), other: new Uint8Array([5]) }, mixFile, songKey: 'song', stemMoves: moves });
  assert(sameArray(projectStore.getAudios().map((a) => a.description), ['Vocals', 'Other']), 'two tracks: Vocals and Other');
  assert(sameArray(projectStore.getInstruments().map((inst) => inst.audioIds), [[1], [1]]), 'drums and bass play over Other');
  assert(sameArray(projectStore.getLyricsTracks()[0].audioIds, [0]), 'lyrics over Vocals');
}

function testChoice() {
  const probe = (best, fast = 60) => ({ models: { [STEM_MODEL_BEST]: { estimateSeconds: best }, [STEM_MODEL_FAST]: { estimateSeconds: fast } } });
  assert(autoStemModel(probe(90)) === STEM_MODEL_BEST, 'fast computer: best quality without asking');
  assert(autoStemModel(probe(BEST_QUALITY_AUTO_LIMIT_SECONDS)) === STEM_MODEL_BEST, 'the limit itself still runs without asking');
  assert(autoStemModel(probe(BEST_QUALITY_AUTO_LIMIT_SECONDS + 1)) === null, 'slow computer: the user chooses');
  assert(autoStemModel(probe(90), 0) === null, 'limit 0 (test override): always the dialog');
  assert(autoStemModel({ models: { [STEM_MODEL_FAST]: { estimateSeconds: 60 } } }) === STEM_MODEL_FAST, 'no best-quality estimate: fast model');
  assert(formatDuration(9000) === 'about 2 h 30 min', formatDuration(9000));
  assert(formatDuration(900) === 'about 15 min', formatDuration(900));
  assert(formatDuration(20) === 'under a minute', formatDuration(20));
}

// Guitar split: Lead, Rhythm and a shared track replace Guitar; Combo-like parts map to several.
function testGuitarApply() {
  const mix = setUpImportedSong();
  projectStore.addInstrument(INSTRUMENT_TYPE.GUITAR, [], [], [], [], 440, 0, 'Lead 2');
  const otherWithRemainder = new Uint8Array([42]);
  const guitars = {
    tracks: [{ name: 'Lead', data: new Uint8Array([10]) }, { name: 'Rhythm', data: new Uint8Array([11]) }, { name: 'Lead & Rhythm', data: new Uint8Array([12]) }],
    // guitarParts: instrument 0 (Lead) -> tracks 0 + 2, instrument 1 (Rhythm) -> 1 + 2; "Lead 2" (index 5) was not split
    guitarParts: [0, 1],
    partTracks: [[0, 2], [1, 2]],
    guitarOther: null,
    other: otherWithRemainder,
  };
  assert(applyStemsToProject({ stems: fakeStems(), mixFile: mix, songKey: 'song', guitars }) === true, 'a guitar split must apply');
  const names = projectStore.getAudios().map((a) => a.description);
  assert(sameArray(names, ['Drums', 'Bass', 'Vocals', 'Lead', 'Rhythm', 'Lead & Rhythm', 'Piano', 'Other']), `tracks: ${names}`);
  assert(projectStore.getAudios()[5].file.name === 'song_Guitar_Lead_Rhythm.mp3', projectStore.getAudios()[5].file.name);
  const ids = projectStore.getInstruments().map((inst) => inst.audioIds);
  assert(sameArray(ids, [[3, 5], [4, 5], [1], [6], [0], [3, 4, 5]]), `audioIds: ${JSON.stringify(ids)}`);
  assert(sameArray(projectStore.getLyricsTracks()[0].audioIds, [2]), 'lyrics -> Vocals');
  return projectStore.getAudios()[7].file.size === otherWithRemainder.length;
}

function testGuitarOtherTrack() {
  const mix = setUpImportedSong();
  const guitars = {
    tracks: [{ name: 'Lead', data: new Uint8Array([10]) }, { name: 'Rhythm', data: new Uint8Array([11]) }],
    guitarParts: [0, 1],
    partTracks: [[0], [1]],
    guitarOther: new Uint8Array([13]),
    other: null,
  };
  applyStemsToProject({ stems: fakeStems(), mixFile: mix, songKey: 'song', guitars });
  const names = projectStore.getAudios().map((a) => a.description);
  assert(sameArray(names, ['Drums', 'Bass', 'Vocals', 'Lead', 'Rhythm', 'Guitar other', 'Piano', 'Other']), `tracks: ${names}`);
  const ids = projectStore.getInstruments().map((inst) => inst.audioIds);
  assert(sameArray(ids.slice(0, 2), [[3], [4]]), `no part mutes "Guitar other": ${JSON.stringify(ids)}`);
  assert(projectStore.getAudioCount() <= 8, 'the game holds 8 tracks');
}

function testGuitarHelpers() {
  assert(guitarTrackBudget(1) === 3, 'a one-track project: 5 other stems + 3 guitar tracks = 8');
  assert(guitarTrackBudget(2) === 2, 'one more track leaves room for 2 guitar tracks');
  assert(guitarTrackBudget(4) === 0, 'no room left');
  const chord = (time, notes) => ({ time, g: notes.map((n) => ({ time, duration: 0.5, string: 1, ...n })) });
  const instruments = [
    { type: INSTRUMENT_TYPE.GUITAR, name: 'Lead', notes: [chord(1, [{ midi: 64, fret: 0 }]), chord(2, [{ midi: 67, fret: 3, bend: 1, maxBend: 1 }])] },
    { type: INSTRUMENT_TYPE.BASS, name: 'Bass', notes: [chord(1, [{ midi: 40 }])] },
    { type: INSTRUMENT_TYPE.GUITAR, name: 'Rhythm', notes: [chord(1, [{ midi: 52 }, { midi: 59 }])] },
    { type: INSTRUMENT_TYPE.GUITAR, name: 'Empty', notes: [] },
  ];
  const parts = guitarPartsForSplit(instruments);
  assert(sameArray(parts.map((p) => [p.index, p.name, p.notes.length]), [[0, 'Lead', 2], [2, 'Rhythm', 2]]), JSON.stringify(parts.map((p) => [p.index, p.name])));
  assert(parts[0].notes[1].maxBend === 1 && parts[0].notes[1].string === undefined, 'only the fields the split reads are sent');
  assert(guitarArrangementCount(['Lead', 'Rhythm', 'Bass']) === 2, 'Lead + Rhythm');
  assert(guitarArrangementCount(['Lead', 'Bass']) === 1, 'one guitar part');
  assert(guitarArrangementCount(['Combo', 'Lead2', 'Bass2']) === 2, 'Combo and Lead2 are guitars, Bass2 is not');
}

// Split again (the song checklist, game ADR 0084): the kept mix is not in the project, the new stems replace
// every track of the first split and the parts point at the new ones.
function testSplitAgain() {
  const mix = setUpImportedSong();
  const guitars = {
    tracks: [{ name: 'Lead', data: new Uint8Array([10]) }, { name: 'Rhythm', data: new Uint8Array([11]) }],
    guitarParts: [0, 1],
    partTracks: [[0], [1]],
    guitarOther: null,
    other: null,
  };
  applyStemsToProject({ stems: fakeStems(), mixFile: mix, songKey: 'song', guitars });
  assert(projectStore.getAudioCount() === 7, 'first split: 7 tracks');
  assert(applyStemsToProject({ stems: fakeStems(), mixFile: mix, songKey: 'song' }) === false, 'without replaceAll the kept mix is not in the project');
  const again = {
    tracks: [{ name: 'Rhythm', data: new Uint8Array([21]) }, { name: 'Lead', data: new Uint8Array([20]) }, { name: 'Lead & Rhythm', data: new Uint8Array([22]) }],
    guitarParts: [0, 1],
    partTracks: [[1, 2], [0, 2]],
    guitarOther: null,
    other: null,
  };
  assert(applyStemsToProject({ stems: fakeStems(), mixFile: mix, songKey: 'song', guitars: again, replaceAll: true }) === true, 'split again applies');
  const names = projectStore.getAudios().map((a) => a.description);
  assert(sameArray(names, ['Drums', 'Bass', 'Vocals', 'Rhythm', 'Lead', 'Lead & Rhythm', 'Piano', 'Other']), `tracks: ${names}`);
  assert(projectStore.getAudios()[4].file.size === 1 && projectStore.getAudios()[4].file.name === 'song_Guitar_Lead.mp3', 'the new Lead track');
  const ids = projectStore.getInstruments().map((inst) => inst.audioIds);
  assert(sameArray(ids, [[4, 5], [3, 5], [1], [6], [0]]), `audioIds: ${JSON.stringify(ids)}`);
  assert(sameArray(projectStore.getLyricsTracks()[0].audioIds, [2]), 'lyrics -> the new Vocals');
}

testApply();
assert(testGuitarApply(), 'the Other stem is replaced by the one with the guitar remainder');
testGuitarOtherTrack();
testGuitarHelpers();
testDroppedWhenSongClosed();
testMissingStem();
testStemMoves();
testChoice();
testSplitAgain();
projectStore.clear();
console.log('stem-apply: all checks passed');
