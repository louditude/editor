/**
 * Merge tracks and Split by notes -> project (src/services/AudioTrackEditService.js, projectStore.remapAudioIds):
 * every reference to a track index (parts, loudness curve sources, lyrics, light blocks, the active track) must follow
 * the tracks. Run: npm run test:audio-track-edit
 */
import { toRaw } from 'vue';
import { projectStore } from '../src/store/project.js';
import { applyMergedTrack, applyPartSplit, defaultMergedName, mergeEffects, mergedPartTypes, remainderTrackName } from '../src/services/AudioTrackEditService.js';
import { partsForSplit } from '../src/stemEngine/guitarParts.js';
import { INSTRUMENT_TYPE } from '../src/constants/instrumentTypes.js';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const file = (name, byte) => new File([new Uint8Array([byte])], name, { type: 'audio/mpeg' });
const ids = () => projectStore.getInstruments().map((inst) => inst.audioIds);
const names = () => projectStore.getAudios().map((audio) => audio.description);
const cue = () => projectStore._manifestMeta.lights.accent.blocks[0].source_param;

/**
 * Six stems (Drums 0, Bass 1, Vocals 2, Guitar 3, Piano 4, Other 5), a split that went wrong: the lead guitar also
 * leaked into Other. Parts: Lead over Guitar + Other, Rhythm over Guitar, Bass, Keys, Drums; lyrics over Vocals;
 * the accent light follows Other.
 */
function sixStems() {
  projectStore.clear();
  ['Drums', 'Bass', 'Vocals', 'Guitar', 'Piano', 'Other'].forEach((name, i) => projectStore.addAudio(file(`song_${name}.mp3`, i), name));
  const add = (type, name, audioIds, curve) => {
    projectStore.addInstrument(type, [], [], [], [], 440, 0, name);
    const inst = projectStore.getInstruments().at(-1);
    inst.audioIds = audioIds;
    inst.loudnessCurveSource = curve ?? [...audioIds];
    return inst;
  };
  add(INSTRUMENT_TYPE.GUITAR, 'Lead', [3, 5]);
  add(INSTRUMENT_TYPE.GUITAR, 'Rhythm', [3]);
  add(INSTRUMENT_TYPE.BASS, 'Bass', [1]);
  add(INSTRUMENT_TYPE.PIANO, 'Keys', [4]);
  add(INSTRUMENT_TYPE.DRUMS, 'Drums', [0]);
  projectStore.addLyricsTrack({ name: 'Lyrics', lines: [{ syllables: [{ text: 'la', time: 1, duration: 0.5 }] }], audioIds: [2] });
  Object.assign(projectStore._manifestMeta.lights.accent.blocks[0], { source: 'audio_channel', source_param: '5' });
  projectStore.setActiveAudioId(5);
}

// Guitar (3) + Other (5) -> one track at 3; Piano (4) moves nowhere, Other's index is gone.
function testMerge() {
  sixStems();
  const effects = mergeEffects([5, 3]);
  assert(same(effects.parts, ['Lead', 'Rhythm']), `parts over the merged tracks: ${effects.parts}`);
  assert(same(effects.partly, ['Rhythm']), 'Rhythm played over only one of them: it now mutes both');
  assert(defaultMergedName(['Guitar', 'Other']) === 'Guitar', 'the shared stem role is not there: the first name');
  assert(defaultMergedName(['Lead Guitar', 'Rhythm Guitar']) === 'Guitar', 'a role every name holds');
  assert(defaultMergedName(['Lead', 'Rhythm', 'Lead & Rhythm'], [INSTRUMENT_TYPE.GUITAR, INSTRUMENT_TYPE.GUITAR]) === 'Guitar', 'guitar parts only: Guitar');
  assert(defaultMergedName(['Lead', 'Keys'], [INSTRUMENT_TYPE.GUITAR, INSTRUMENT_TYPE.PIANO]) === 'Lead', 'mixed parts: the first name');
  assert(same(mergedPartTypes([3, 5]), [INSTRUMENT_TYPE.GUITAR, INSTRUMENT_TYPE.GUITAR]), 'the parts over Guitar + Other');

  const revision = projectStore.audioRevision;
  projectStore._volumes = [1, 2, 3];
  const merged = file('merged_Guitar.wav', 42);
  assert(applyMergedTrack({ indexes: [5, 3], name: 'Guitar', file: merged }) === true, 'merge applies');
  assert(same(names(), ['Drums', 'Bass', 'Vocals', 'Guitar', 'Piano']), `tracks after the merge: ${names()}`);
  assert(projectStore.getAudios()[3].file === merged, 'the merged file takes the first track\'s place');
  assert(same(ids(), [[3], [3], [1], [4], [0]]), `parts after the merge: ${JSON.stringify(ids())}`);
  const curves = projectStore.getInstruments().map((inst) => inst.loudnessCurveSource);
  assert(same(curves, [[], [], [1], [4], [0]]), `curves over merged tracks are measured again, the rest follow: ${JSON.stringify(curves)}`);
  assert(same(projectStore.getLyricsTracks()[0].audioIds, [2]), 'lyrics stay on Vocals');
  assert(cue() === '3', `the light that followed Other follows the merged track: ${cue()}`);
  assert(projectStore.getActiveAudioId() === 3, 'the active track (Other) becomes the merged one');
  assert(projectStore._volumes.length === 0, 'volumes are measured again at save');
  assert(projectStore.audioRevision === revision + 1, 'the waveform reloads');
}

// Tracks after the merged ones move down by the number of tracks that left; tracks between them keep their place.
function testMergeShifts() {
  sixStems();
  applyMergedTrack({ indexes: [1, 3], name: 'Low end', file: file('m.wav', 1) });
  assert(same(names(), ['Drums', 'Low end', 'Vocals', 'Piano', 'Other']), `tracks: ${names()}`);
  assert(same(ids(), [[1, 4], [1], [1], [3], [0]]), `Lead: Guitar->1, Other 5->4; Keys 4->3: ${JSON.stringify(ids())}`);
  assert(cue() === '4', 'Other moved from 5 to 4');
  assert(applyMergedTrack({ indexes: [2], name: 'x', file: file('m.wav', 1) }) === false, 'one track is not a merge');
  assert(applyMergedTrack({ indexes: [2, 9], name: 'x', file: file('m.wav', 1) }) === false, 'a track that is gone does not count');
}

// One "Guitars" track with Lead and Rhythm in it -> Lead, Rhythm and the rest, in its place.
function testSplitByNotes() {
  projectStore.clear();
  ['Drums', 'Guitars', 'Vocals'].forEach((name, i) => projectStore.addAudio(file(`${name}.mp3`, i), name));
  const chord = (time, midi, extra = {}) => ({ time, g: [{ time, duration: 0.5, midi, string: 1, fret: 3, ...extra }] });
  projectStore.addInstrument(INSTRUMENT_TYPE.GUITAR, [chord(1, 64, { bend: 1, maxBend: 1 })], [], [], [], 440, 0, 'Lead');
  projectStore.addInstrument(INSTRUMENT_TYPE.GUITAR, [chord(1, 52)], [], [], [], 440, 0, 'Rhythm');
  projectStore.addInstrument(INSTRUMENT_TYPE.PIANO, [chord(2, 60, { harmonic: true, slide: 1 })], [], [], [], 440, 0, 'Synth');
  projectStore.addInstrument(INSTRUMENT_TYPE.DRUMS, [chord(1, 36)], [], [], [], 440, 0, 'Drums');
  const [lead, rhythm, synth, drums] = projectStore.getInstruments();
  lead.audioIds = [1];
  rhythm.audioIds = [1];
  synth.audioIds = [1, 2]; // left out of the split: its sound is somewhere in the new tracks
  drums.audioIds = [0];
  lead.loudnessCurveSource = [1];
  drums.loudnessCurveSource = [0];
  projectStore.addLyricsTrack({ name: 'Lyrics', lines: [{ syllables: [{ text: 'la', time: 1, duration: 0.5 }] }], audioIds: [1, 2] });
  Object.assign(projectStore._manifestMeta.lights.accent.blocks[0], { source: 'audio_channel', source_param: '2' });
  projectStore.setActiveInstrumentId(1);
  projectStore.setActiveAudioId(1);

  const parts = partsForSplit(projectStore.getInstruments());
  assert(same(parts.map((p) => p.name), ['Lead', 'Rhythm', 'Synth']), `pitched parts only, drums left out: ${parts.map((p) => p.name)}`);
  assert(parts[2].notes[0].harmonic === undefined && parts[2].notes[0].fret === undefined, 'keys send pitch and time only');
  assert(parts[0].notes[0].maxBend === 1, 'guitars keep their bends');

  const source = projectStore.getAudios()[1].file;
  const applied = applyPartSplit({
    sourceFile: source,
    tracks: [{ name: 'Lead', data: new Uint8Array([7]) }, { name: 'Rhythm', data: new Uint8Array([8]) }],
    remainder: new Uint8Array([9]),
    // StemSplit.vue keeps the raw objects (markRaw state): the store's own ones must still be found and changed
    partInstruments: [toRaw(lead), toRaw(rhythm)],
    partTracks: [[0], [1]],
    songKey: 'song',
  });
  assert(applied === true, 'the split applies while the track is in the song');
  assert(same(names(), ['Drums', 'Lead', 'Rhythm', 'Guitars other', 'Vocals']), `tracks after the split: ${names()}`);
  assert(projectStore.getAudios()[1].file.name === 'song_Lead.mp3', 'new files are named after the song and the track');
  assert(same(ids(), [[1], [2], [1, 2, 3, 4], [0]]), `parts after the split: ${JSON.stringify(ids())}`);
  assert(same(lead.loudnessCurveSource, []) && same(drums.loudnessCurveSource, [0]), 'curves over the split track are measured again');
  assert(same(projectStore.getLyricsTracks()[0].audioIds, [1, 2, 3, 4]), 'lyrics: every new track and Vocals (moved 2 -> 4)');
  assert(cue() === '4', `the light that followed Vocals follows it to 4: ${cue()}`);
  assert(projectStore.getActiveAudioId() === 2, 'the waveform shows the new track of the part being edited (Rhythm)');

  // A shared track for two parts, no remainder; another split source with a name already taken
  assert(remainderTrackName('Other') === 'Other' && remainderTrackName('') === 'Other', 'the Other stem keeps its name');
  const again = applyPartSplit({
    sourceFile: projectStore.getAudios()[3].file,
    tracks: [{ name: 'Lead', data: new Uint8Array([1]) }],
    partInstruments: [lead, rhythm],
    partTracks: [[0], [0]],
    songKey: 'song',
  });
  assert(again === true, 'second split applies');
  assert(same(names(), ['Drums', 'Lead', 'Rhythm', 'Lead 2', 'Vocals']), `a taken name gets a number: ${names()}`);
  assert(same(ids().slice(0, 2), [[1, 3], [2, 3]]), `both parts get the shared track and keep their own: ${JSON.stringify(ids())}`);
}

// The track left the song while the engine worked: nothing changes; a deleted part gets no tracks.
function testSplitDropped() {
  projectStore.clear();
  projectStore.addAudio(file('a.mp3', 1), 'A');
  projectStore.addAudio(file('b.mp3', 2), 'B');
  projectStore.addInstrument(INSTRUMENT_TYPE.GUITAR, [], [], [], [], 440, 0, 'Lead');
  const lead = projectStore.getInstruments()[0];
  lead.audioIds = [1];
  const gone = file('gone.mp3', 3);
  assert(applyPartSplit({ sourceFile: gone, tracks: [{ name: 'X', data: new Uint8Array([1]) }], partInstruments: [lead], partTracks: [[0]] }) === false, 'a track not in the song is not split');
  assert(same(names(), ['A', 'B']) && same(ids(), [[1]]), 'the project stays as it was');

  const deleted = { name: 'Deleted', audioIds: [] };
  applyPartSplit({
    sourceFile: projectStore.getAudios()[1].file,
    tracks: [{ name: 'Lead', data: new Uint8Array([1]) }, { name: 'Deleted', data: new Uint8Array([2]) }],
    partInstruments: [lead, deleted],
    partTracks: [[0], [1]],
  });
  assert(same(ids(), [[1]]), `Lead plays over its own track only: ${JSON.stringify(ids())}`);
  assert(same(deleted.audioIds, []), 'a part no longer in the song gets nothing');
}

const tests = [testMerge, testMergeShifts, testSplitByNotes, testSplitDropped];
let failed = 0;
for (const test of tests) {
  try {
    test();
    console.log(`ok   ${test.name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL ${test.name}: ${error.message}`);
  }
}
if (failed) process.exit(1);
console.log(`${tests.length} tests passed`);
