/**
 * The song checklist's steps and rules (src/services/songChecklist.js) and the first guess of which part plays
 * over which track (src/utils/partTracks.js).
 *
 *   node tests/song-checklist.js
 */
import assert from 'node:assert/strict';
import { songChecklistSteps, missingRequiredSteps, effectiveSongKind, beatsKey, songGuitars } from '../src/services/songChecklist.js';
import { guessPartTracks, guessSplitPartTracks, splitLyricsTracks, trackRole } from '../src/utils/partTracks.js';
import { groupHandTracks, isPlayableRole, scoreTrackRole, trackHand, typeForRole } from '../src/utils/scoreTracks.js';
import { INSTRUMENT_TYPE } from '../src/constants/instrumentTypes.js';

const empty = {
  kind: null, title: '', artist: '', audioCount: 0, parts: [], syncPointCount: 0,
  hasCover: false, hasPreview: false, lyricsCount: 0, lightBlocks: 0, guitars: null, splitAgain: false,
};
const ids = (snapshot) => songChecklistSteps({ ...empty, ...snapshot }).map((step) => step.id);
const step = (snapshot, id) => songChecklistSteps({ ...empty, ...snapshot }).find((s) => s.id === id);

// The order, per kind: "link" only for separate tracks, "split" only for one file to split, right after the audio.
assert.deepEqual(ids({ kind: 'stems', audioCount: 4 }), ['info', 'audio', 'parts', 'checkParts', 'link', 'sync', 'cover', 'lyrics', 'lights']);
assert.deepEqual(ids({ kind: 'split', audioCount: 1 }), ['info', 'audio', 'split', 'parts', 'checkParts', 'sync', 'cover', 'lyrics', 'lights']);
assert.deepEqual(ids({ kind: 'single', audioCount: 1 }), ['info', 'audio', 'parts', 'checkParts', 'sync', 'cover', 'lyrics', 'lights']);

// A split song: "guitars" after the sync, optional, once two guitar parts can have tracks of their own; "link" only for
// a part that found no track.
assert.deepEqual(ids({ kind: 'split', audioCount: 6, guitars: 'shared', parts: [{ linked: true }] }),
  ['info', 'audio', 'split', 'parts', 'checkParts', 'sync', 'guitars', 'cover', 'lyrics', 'lights']);
assert.deepEqual([step({ kind: 'split', audioCount: 6, guitars: 'shared' }, 'guitars').optional, step({ kind: 'split', audioCount: 6, guitars: 'shared' }, 'guitars').done], [true, false]);
assert.equal(step({ kind: 'split', audioCount: 8, guitars: 'split' }, 'guitars').done, true);
assert.equal(step({ kind: 'stems', audioCount: 6, guitars: 'shared' }, 'guitars'), undefined);
assert.equal(step({ kind: 'split', audioCount: 6, parts: [{ linked: true }, { linked: false }] }, 'link').done, false);
assert.equal(step({ kind: 'split', audioCount: 6, parts: [{ linked: true }] }, 'link'), undefined);
assert.equal(step({ kind: 'split', audioCount: 1, parts: [{ linked: false }] }, 'link'), undefined, 'not split yet');

// A song without a kind (older songs): several tracks are separate tracks.
assert.equal(effectiveSongKind(null, 6), 'stems');
assert.equal(effectiveSongKind(undefined, 1), 'single');
assert.equal(effectiveSongKind('split', 6), 'split');

// Sync is done at the first point; the split when the stems replaced the mix.
assert.equal(step({ kind: 'single', audioCount: 1, syncPointCount: 0 }, 'sync').done, false);
assert.equal(step({ kind: 'single', audioCount: 1, syncPointCount: 1 }, 'sync').done, true);
assert.equal(step({ kind: 'split', audioCount: 1 }, 'split').done, false);
assert.equal(step({ kind: 'split', audioCount: 7, splitAgain: true }, 'split').done, true);
assert.equal(step({ kind: 'split', audioCount: 7, splitAgain: true }, 'split').again, true);

// Parts: linked = every part has tracks; checked = every part's window was opened.
const parts = [{ reviewed: true, linked: true }, { reviewed: false, linked: false }];
assert.equal(step({ kind: 'stems', audioCount: 4, parts }, 'link').done, false);
assert.equal(step({ kind: 'stems', audioCount: 4, parts: [parts[0]] }, 'link').done, true);
assert.equal(step({ kind: 'stems', audioCount: 4, parts }, 'checkParts').done, false);
assert.equal(step({ kind: 'stems', audioCount: 4, parts: [] }, 'link').done, false);

// What saving a draft names: the required steps left, never the optional ones.
const steps = songChecklistSteps({ ...empty, kind: 'split', title: 'Creep', artist: 'Radiohead', audioCount: 1 });
assert.deepEqual(missingRequiredSteps(steps).map((s) => s.id), ['split', 'parts', 'sync']);

assert.equal(beatsKey([{ data: [0.1234, 1] }, { data: [2.5] }]), '123,2500');
assert.notEqual(beatsKey([{ data: [0.1] }]), beatsKey([{ data: [0.2] }]));

// Track roles by name.
assert.equal(trackRole('Bass guitar'), 'bass');
assert.equal(trackRole('Lead vocals'), 'vocals');
assert.equal(trackRole('Kick & Snare (drums)'), 'drums');
assert.equal(trackRole('Rhodes'), 'keys');
assert.equal(trackRole('Gtr L'), 'guitar');
assert.equal(trackRole('Click'), null);

const G = INSTRUMENT_TYPE.GUITAR;
const B = INSTRUMENT_TYPE.BASS;
const D = INSTRUMENT_TYPE.DRUMS;
const P = INSTRUMENT_TYPE.PIANO;
// One track per instrument.
assert.deepEqual(
  guessPartTracks([{ type: G, name: 'Guitar' }, { type: B, name: 'Bass' }, { type: D, name: 'Drums' }], ['Drums', 'Bass', 'Vocals', 'Guitar']),
  [[3], [1], [0]],
);
// Two guitars by a shared word, a keys part with no keys track.
assert.deepEqual(
  guessPartTracks([{ type: G, name: 'Rhythm Guitar' }, { type: G, name: 'Lead Guitar' }, { type: P, name: 'Piano' }], ['Lead gtr', 'Rhythm gtr', 'Drums']),
  [[1], [0], []],
);
// Two guitars, nothing shared: one track each in order.
assert.deepEqual(guessPartTracks([{ type: G, name: 'Guitar 1' }, { type: G, name: 'Guitar 2' }], ['Guitar L', 'Guitar R']), [[0], [1]]);
// Numbers are words too.
assert.deepEqual(guessPartTracks([{ type: G, name: 'Guitar 2' }, { type: G, name: 'Guitar 1' }], ['Gtr 1', 'Gtr 2']), [[1], [0]]);
// Three guitar parts, two tracks: the unmatched part plays over both.
assert.deepEqual(
  guessPartTracks([{ type: G, name: 'Lead' }, { type: G, name: 'Rhythm' }, { type: G, name: 'Solo' }], ['Lead guitar', 'Rhythm guitar']),
  [[0], [1], [0, 1]],
);
// A song's stems: the most words shared wins, "Guitar other" and Vocals get no part.
assert.deepEqual(
  guessPartTracks(
    [{ type: P, name: 'piano' }, { type: G, name: 'electric guitar (lead)' }, { type: G, name: 'electric guitar (arpeggios)' }, { type: B, name: 'bass' }, { type: D, name: 'Percussion' }],
    ['Drums', 'Bass', 'Vocals', 'electric guitar (lead)', 'electric guitar (arpeggios)', 'Guitar other', 'Piano', 'Other'],
  ),
  [[6], [3], [4], [1], [0]],
);
// One guitar track for every guitar part.
assert.deepEqual(guessPartTracks([{ type: G, name: 'Lead' }, { type: G, name: 'Rhythm' }], ['Guitars', 'Drums']), [[0], [0]]);

// A split song's parts: by the stem's name; an instrument the song "does not have" over the stem that took its sound.
const stems = ['Drums', 'Bass', 'Vocals', 'Guitar', 'Piano', 'Other'];
const band = [{ type: G, name: 'Lead' }, { type: G, name: 'Rhythm' }, { type: B, name: 'Bass' }, { type: D, name: 'Drums' }, { type: P, name: 'Organ' }];
assert.deepEqual(guessSplitPartTracks(band, stems), [[3], [3], [1], [0], [4]]);
assert.deepEqual(guessSplitPartTracks(band, ['Drums', 'Bass', 'Vocals', 'Other'], { guitar: 'bass', piano: 'other' }), [[1], [1], [1], [0], [3]]);
assert.deepEqual(guessSplitPartTracks([{ type: P, name: 'Organ' }], ['Drums', 'Other']), [[]], 'nobody knows where it went');

assert.deepEqual([splitLyricsTracks(stems), splitLyricsTracks(['Drums', 'Other'], { vocals: 'other' }), splitLyricsTracks(['Drums'])], [[2], [1], []]);

// The guitar parts of a split song: over one Guitar track until they are split by their notes.
const audios = (names) => names.map((description) => ({ description }));
const guitar = (audioIds, notes = [{}]) => ({ type: G, notes, audioIds });
assert.deepEqual(songGuitars([guitar([3]), { type: B, notes: [{}], audioIds: [1] }, guitar([3])], audios(stems)), { shared: true, track: 3, parts: [0, 2] });
assert.deepEqual(songGuitars([guitar([3, 4]), guitar([4])], audios(['Drums', 'Bass', 'Vocals', 'Lead', 'Lead & Rhythm'])), { shared: false, track: -1, parts: [0, 1] });
assert.equal(songGuitars([guitar([3])], audios(stems)), null, 'one guitar part');
assert.equal(songGuitars([guitar([3]), guitar([3], [])], audios(stems)), null, 'one without notes');
assert.equal(songGuitars([guitar([3]), guitar([])], audios(stems)), null, 'one without a track');
assert.equal(songGuitars([guitar([1]), guitar([1])], audios(stems)), null, 'no guitar: its sound is in the bass');
assert.equal(songGuitars([guitar([3]), guitar([3])], audios([...stems, 'A', 'B'])), null, 'no room for another track');

// What a score track is: the name first (alphaTab makes up a tuning for keyboards), then the MIDI program, then strings.
assert.equal(scoreTrackRole({ name: 'piano (right hand)', program: 0, stringCount: 6 }), 'piano');
assert.equal(scoreTrackRole({ name: 'piano (left hand)', program: 0, stringCount: 4 }), 'piano');
assert.equal(scoreTrackRole({ name: 'Bass guitar', stringCount: 6 }), 'bass');
assert.equal(scoreTrackRole({ name: 'Synth bass', program: 38 }), 'bass');
assert.equal(scoreTrackRole({ name: 'Percussion', isPercussion: true, program: 0 }), 'drums');
assert.equal(scoreTrackRole({ name: 'Lead vocals', program: 85 }), 'vocals');
assert.equal(scoreTrackRole({ name: 'Track 1', program: 30, stringCount: 6 }), 'guitar');
assert.equal(scoreTrackRole({ name: 'Track 2', program: 25, stringCount: 4 }), 'bass');
assert.equal(scoreTrackRole({ name: 'Track 3', program: 48, stringCount: 6 }), 'other');
assert.equal(scoreTrackRole({ name: 'Track 4', program: 19 }), 'piano');
assert.equal(scoreTrackRole({ name: 'Track 5', stringCount: 6 }), 'guitar');
assert.equal(scoreTrackRole({ name: 'Track 6', stringCount: 4 }), 'bass');
assert.equal(scoreTrackRole({ name: '', stringCount: 0 }), 'piano');
assert.equal(isPlayableRole('vocals'), false);
assert.equal(isPlayableRole('other'), false);
assert.equal(isPlayableRole('drums'), true);
assert.equal(typeForRole('other'), P);

// A piano's two hands are one part, right hand first; other tracks stay alone.
assert.deepEqual(trackHand('Piano (LH)'), { hand: 'left', base: 'Piano' });
assert.deepEqual(trackHand('piano (right hand)'), { hand: 'right', base: 'piano' });
assert.deepEqual(trackHand('Piano - Left Hand'), { hand: 'left', base: 'Piano' });
assert.deepEqual(trackHand('Guitar'), { hand: null, base: 'Guitar' });
const grouped = groupHandTracks([
  { value: 0, title: 'piano (left hand)', role: 'piano', noteCount: 10 },
  { value: 1, title: 'piano (right hand)', role: 'piano', noteCount: 20 },
  { value: 2, title: 'Guitar', role: 'guitar', noteCount: 5 },
]);
assert.deepEqual(grouped.map((t) => [t.title, t.trackIndexes, t.noteCount, Boolean(t.bothHands)]), [['piano', [1, 0], 30, true], ['Guitar', [2], 5, false]]);
// A hand without its partner, and an empty partner, stay alone.
assert.equal(groupHandTracks([{ value: 0, title: 'Piano (RH)', role: 'piano', noteCount: 3 }])[0].bothHands, undefined);
assert.equal(groupHandTracks([
  { value: 0, title: 'Piano (RH)', role: 'piano', noteCount: 3 },
  { value: 1, title: 'Piano (LH)', role: 'piano', noteCount: 0 },
]).length, 2);

console.log('song-checklist: ok');
