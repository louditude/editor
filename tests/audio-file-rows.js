/**
 * Rules of the audio file list (src/utils/audioFileRows.js) that New song and the Songsterr import's own audio share:
 * which files count as audio, when the list can go on, when the rows get names, the length warning, row moves.
 *
 *   node tests/audio-file-rows.js
 */
import assert from 'node:assert/strict';
import { audioRowsReady, formatLength, isAudioFile, lengthSpread, moveRowInPlace, showsTrackNames } from '../src/utils/audioFileRows.js';

const row = (id, seconds, name = `Track ${id}`) => ({ id, file: { name: `${id}.wav` }, name, autoName: name, seconds });

// Audio by type or by extension; other files are not.
assert.equal(isAudioFile({ name: 'song.MP3', type: '' }), true);
assert.equal(isAudioFile({ name: 'stem', type: 'audio/wav' }), true);
assert.equal(isAudioFile({ name: 'cover.png', type: 'image/png' }), false);
assert.equal(isAudioFile(null), false);

// Names: several tracks, or a list that needs several (New song's stems even with one row).
assert.equal(showsTrackNames({ multiple: true, count: 1 }), false);
assert.equal(showsTrackNames({ multiple: true, count: 2 }), true);
assert.equal(showsTrackNames({ multiple: true, minTracks: 2, count: 1 }), true);
assert.equal(showsTrackNames({ multiple: false, count: 3 }), false);

// The Songsterr import's own audio: 1..8 files.
const songsterr = { multiple: true, minTracks: 1, maxTracks: 8 };
assert.equal(audioRowsReady([], songsterr), false);
assert.equal(audioRowsReady([row(1, 200, '')], songsterr), true, 'one file is the Full song: no name needed');
assert.equal(audioRowsReady([row(1, 200), row(2, 200)], songsterr), true);
assert.equal(audioRowsReady([row(1, 200), row(2, 200, '  ')], songsterr), false, 'several tracks each need a name');
assert.equal(audioRowsReady([row(1, null)], songsterr), false, 'still measuring');
assert.equal(audioRowsReady([row(1, NaN)], songsterr), false, 'unreadable');
assert.equal(audioRowsReady(Array.from({ length: 9 }, (_, index) => row(index + 1, 200)), songsterr), false, 'more than the game plays');

// New song: stems need two or more; one file kinds take exactly one.
assert.equal(audioRowsReady([row(1, 200)], { multiple: true, minTracks: 2, maxTracks: 8 }), false);
assert.equal(audioRowsReady([row(1, 200), row(2, 201)], { multiple: true, minTracks: 2, maxTracks: 8 }), true);
assert.equal(audioRowsReady([row(1, 200, '')], { multiple: false }), true);
assert.equal(audioRowsReady([row(1, 200), row(2, 200)], { multiple: false, maxTracks: 8 }), false);

// Lengths more than 2 s apart are worth a word.
assert.equal(lengthSpread([row(1, 200), row(2, 201.5)]), null);
assert.deepEqual(lengthSpread([row(1, 200), row(2, 210), row(3, NaN)]), { shortest: 200, longest: 210 });
assert.equal(lengthSpread([row(1, 200)]), null);

// Moves: `to` is the place among the other rows.
const ids = (rows) => rows.map((entry) => entry.id);
let rows = [row(1, 1), row(2, 1), row(3, 1)];
moveRowInPlace(rows, 0, 2);
assert.deepEqual(ids(rows), [2, 3, 1]);
moveRowInPlace(rows, 2, 0);
assert.deepEqual(ids(rows), [1, 2, 3]);
moveRowInPlace(rows, 1, 1);
assert.deepEqual(ids(rows), [1, 2, 3]);
rows = [row(1, 1), row(2, 1)];
moveRowInPlace(rows, 1, 5);
assert.deepEqual(ids(rows), [1, 2], 'past the end stays last');

assert.equal(formatLength(187.4), '3:07');
assert.equal(formatLength(NaN), '');

console.log('audio-file-rows: ok');
