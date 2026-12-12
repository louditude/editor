/**
 * Merge tracks (also into a picked track), Split by notes, a track split into stems in place and a fragment move (with
 * its undo) -> project (src/services/AudioTrackEditService.js, projectStore.remapAudioIds):
 * every reference to a track index (parts, loudness curve sources, lyrics, light blocks, the active track) must follow
 * the tracks. Run: npm run test:audio-track-edit
 */
import { toRaw } from 'vue';
import { projectStore } from '../src/store/project.js';
import {
  applyMergedTrack, applyMovedFragment, applyPartSplit, applyTrackStems, defaultMergedName, mergeEffects, mergedPartTypes,
  remainderTrackName, undoAudioEdit,
} from '../src/services/AudioTrackEditService.js';
import { FRAGMENT_FADE_SECONDS, fragmentWeight, moveFragmentChannels } from '../src/utils/fragmentMove.js';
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

// Merge into a picked track: it keeps its place and name; the merged track leaves, wherever it was.
function testMergeInto() {
  sixStems();
  // Other (5) into Guitar (3): Guitar stays at 3.
  assert(applyMergedTrack({ indexes: [5, 3], name: 'Guitar', file: file('m.wav', 1), into: 3 }), 'merge into applies');
  assert(same(names(), ['Drums', 'Bass', 'Vocals', 'Guitar', 'Piano']), `tracks: ${names()}`);
  assert(same(ids(), [[3], [3], [1], [4], [0]]), `Lead over Guitar + Other -> Guitar: ${JSON.stringify(ids())}`);
  assert(cue() === '3', `the light that followed Other follows Guitar: ${cue()}`);

  // Bass (1) into Piano (4): Piano moves to 3 (Bass left before it) and keeps its name.
  sixStems();
  assert(applyMergedTrack({ indexes: [1, 4], name: 'Piano', file: file('m.wav', 2), into: 4 }), 'merge into a later track');
  assert(same(names(), ['Drums', 'Vocals', 'Guitar', 'Piano', 'Other']), `tracks: ${names()}`);
  assert(same(ids(), [[2, 4], [2], [3], [3], [0]]), `Bass and Keys over Piano at 3, the rest move up: ${JSON.stringify(ids())}`);
  assert(same(projectStore.getLyricsTracks()[0].audioIds, [1]), 'lyrics follow Vocals to 1');
  assert(projectStore.getActiveAudioId() === 4, 'the active track (Other) moves up to 4');
}

/** Drums 0, Band 1, Vocals 2. Bass, Keys and Lead play over Band, Lead also over Vocals; the drums over Drums. */
function bandSong() {
  projectStore.clear();
  ['Drums', 'Band', 'Vocals'].forEach((name, i) => projectStore.addAudio(file(`${name}.mp3`, i), name));
  const add = (type, name, audioIds) => {
    projectStore.addInstrument(type, [], [], [], [], 440, 0, name);
    const inst = projectStore.getInstruments().at(-1);
    inst.audioIds = audioIds;
    inst.loudnessCurveSource = [...audioIds];
  };
  add(INSTRUMENT_TYPE.BASS, 'Bass', [1]);
  add(INSTRUMENT_TYPE.PIANO, 'Keys', [1]);
  add(INSTRUMENT_TYPE.GUITAR, 'Lead', [1, 2]);
  add(INSTRUMENT_TYPE.DRUMS, 'Drums', [0]);
  projectStore.addLyricsTrack({ name: 'Lyrics', lines: [{ syllables: [{ text: 'la', time: 1, duration: 0.5 }] }], audioIds: [2] });
  Object.assign(projectStore._manifestMeta.lights.accent.blocks[0], { source: 'audio_channel', source_param: '1' });
  projectStore.setActiveAudioId(1);
}

const stemBytes = Object.fromEntries(['drums', 'bass', 'vocals', 'guitar', 'piano', 'other'].map((name, i) => [name, new Uint8Array([i])]));

// One track of several into stems: the stems take its place, its parts get their own stem, the rest stays.
function testTrackStems() {
  bandSong();
  const band = projectStore.getAudios()[1].file;
  const revision = projectStore.audioRevision;
  const made = applyTrackStems({ sourceFile: band, stems: stemBytes, stemMoves: { drums: 'other', vocals: 'other' }, songKey: 'song' });
  assert(same(made, ['Bass', 'Guitar', 'Piano', 'Other']), `no Drums / Vocals stems (moved to Other): ${made}`);
  assert(same(names(), ['Drums', 'Bass', 'Guitar', 'Piano', 'Other', 'Vocals']), `the stems take Band's place: ${names()}`);
  assert(same(ids(), [[1], [3], [2, 5], [0]]), `Bass -> Bass, Keys -> Piano, Lead -> Guitar + Vocals, Drums stays: ${JSON.stringify(ids())}`);
  const curves = projectStore.getInstruments().map((inst) => inst.loudnessCurveSource);
  assert(same(curves, [[], [], [], [0]]), `curves over the split track are measured again: ${JSON.stringify(curves)}`);
  assert(same(projectStore.getLyricsTracks()[0].audioIds, [5]), 'lyrics did not play over Band: they follow Vocals');
  assert(cue() === '1', `the light that followed Band follows the first stem: ${cue()}`);
  assert(projectStore.getActiveAudioId() === 1, 'the active track becomes the first stem (no part picked)');
  assert(projectStore.audioRevision === revision + 1, 'the waveform reloads');
  assert(projectStore.getAudios()[2].file.name === 'song_Guitar.mp3', `file name: ${projectStore.getAudios()[2].file.name}`);

  // All six stems: names the song already has get a number; a part's moved stem goes where its sound went.
  bandSong();
  applyTrackStems({ sourceFile: projectStore.getAudios()[1].file, stems: stemBytes, songKey: 'song' });
  assert(same(names(), ['Drums', 'Drums 2', 'Bass', 'Vocals 2', 'Guitar', 'Piano', 'Other', 'Vocals']), `numbered names: ${names()}`);
  assert(same(ids(), [[2], [5], [4, 7], [0]]), `parts over their stems: ${JSON.stringify(ids())}`);

  bandSong();
  applyTrackStems({ sourceFile: projectStore.getAudios()[1].file, stems: stemBytes, stemMoves: { piano: 'guitar' } });
  assert(same(ids()[1], [4]), `Keys over Guitar, where the piano went: ${JSON.stringify(ids())}`);

  // Lyrics over the split track go to its Vocals stem.
  bandSong();
  projectStore.getLyricsTracks()[0].audioIds = [1];
  applyTrackStems({ sourceFile: projectStore.getAudios()[1].file, stems: stemBytes, stemMoves: { vocals: 'other' } });
  assert(same(projectStore.getLyricsTracks()[0].audioIds, [5]), `no Vocals stem: lyrics over Other: ${projectStore.getLyricsTracks()[0].audioIds}`);

  // The track left the song meanwhile: nothing changes. A missing stem is an error.
  bandSong();
  assert(applyTrackStems({ sourceFile: file('gone.mp3', 9), stems: stemBytes }) === null, 'a track not in the song is not split');
  assert(same(names(), ['Drums', 'Band', 'Vocals']), 'the project stays as it was');
  let threw = false;
  try {
    applyTrackStems({ sourceFile: projectStore.getAudios()[1].file, stems: { ...stemBytes, piano: null } });
  } catch {
    threw = true;
  }
  assert(threw && same(names(), ['Drums', 'Band', 'Vocals']), 'a missing stem fails before anything changes');
}

// The fragment's sound leaves one track for the other; the two still add up to the same sound everywhere.
function testFragmentMath() {
  const rate = 1000;
  const ramp = (n, f) => Float32Array.from({ length: n }, (_, i) => f(i));
  const source = { left: ramp(3000, (i) => Math.sin(i / 7)), right: ramp(3000, (i) => Math.cos(i / 5)) };
  const target = { left: ramp(2000, (i) => 0.25 * Math.sin(i / 3)), right: ramp(2000, () => 0.1) };
  const out = moveFragmentChannels(source, target, rate, 1.0, 2.5);
  assert(out.target.left.length === 2510, `the target grows to the fragment's end + half the fade: ${out.target.left.length}`);
  let worst = 0;
  for (let i = 0; i < 3000; i += 1) {
    const before = source.left[i] + (target.left[i] ?? 0);
    const after = out.source.left[i] + (out.target.left[i] ?? 0);
    worst = Math.max(worst, Math.abs(before - after));
  }
  assert(worst < 1e-6, `the sum stays the same: worst ${worst}`);
  const half = (FRAGMENT_FADE_SECONDS / 2) * rate;
  assert(out.source.left[1500] === 0 && out.source.right[2000] === 0, 'inside, the source is silent');
  assert(out.target.left[1500] === Math.fround(target.left[1500] + source.left[1500]), 'inside, the target holds both');
  assert(out.source.left[500] === source.left[500] && out.target.left[500] === target.left[500], 'before, nothing changes');
  const edge = 1000 - half - 1;
  assert(out.source.left[edge] === source.left[edge], 'nothing moves before the ramp');
  assert(Math.abs(fragmentWeight(1.0, 1.0, 2.5) - 0.5) < 1e-9, 'half the sound moves at the edge itself');
  assert(fragmentWeight(0, 0, 1) === 1, 'a fragment from 0:00 has no fade-in');
  assert(source.left[1500] !== 0, 'the inputs are not changed');
}

// Applying a move swaps both files; Ctrl+Z puts them back, unless a track changed since.
function testFragmentUndo() {
  sixStems();
  const [guitar, other] = [projectStore.getAudios()[3].file, projectStore.getAudios()[5].file];
  const [newGuitar, newOther] = [file('g.wav', 7), file('o.wav', 8)];
  const revision = projectStore.audioRevision;
  assert(applyMovedFragment({ before: [guitar, other], after: [newGuitar, newOther] }), 'the move applies');
  assert(projectStore.getAudios()[3].file === newGuitar && projectStore.getAudios()[5].file === newOther, 'both files replaced');
  assert(same(names(), ['Drums', 'Bass', 'Vocals', 'Guitar', 'Piano', 'Other']), 'names and places stay');
  const curves = projectStore.getInstruments().map((inst) => inst.loudnessCurveSource);
  assert(same(curves, [[], [], [1], [4], [0]]), `curves over the two tracks are measured again: ${JSON.stringify(curves)}`);
  assert(projectStore.audioRevision === revision + 1 && projectStore.canUndoAudio(), 'the waveform reloads, undo is there');
  assert(!applyMovedFragment({ before: [guitar, other], after: [newGuitar, newOther] }), 'old files are no longer in the song');

  assert(undoAudioEdit() === 'undone', 'Ctrl+Z');
  assert(projectStore.getAudios()[3].file === guitar && projectStore.getAudios()[5].file === other, 'the old files are back');
  assert(undoAudioEdit() === 'none' && !projectStore.canUndoAudio(), 'nothing more to undo');

  applyMovedFragment({ before: [guitar, other], after: [newGuitar, newOther] });
  applyMergedTrack({ indexes: [3, 4], name: 'Guitar', file: file('m.wav', 9) });
  assert(undoAudioEdit() === 'changed', 'a merged track cannot be undone into');
  assert(projectStore.getAudios()[4].file === newOther, 'and nothing changes');

  applyMovedFragment({ before: [projectStore.getAudios()[0].file, projectStore.getAudios()[1].file], after: [file('a', 1), file('b', 2)] });
  projectStore.clear();
  assert(!projectStore.canUndoAudio(), 'a new or opened song starts without undo');
}

const tests = [testMerge, testMergeShifts, testMergeInto, testSplitByNotes, testSplitDropped, testTrackStems, testFragmentMath, testFragmentUndo];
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
