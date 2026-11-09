/**
 * Names New song guesses from file names (src/utils/newSongNames.js): a track name per file without what
 * the files share, and the song's artist and title.
 *
 *   node tests/new-song-names.js
 */
import assert from 'node:assert/strict';
import { trackNamesFromFiles, songFromFileNames } from '../src/utils/newSongNames.js';

// Track names: the shared start and end go.
assert.deepEqual(trackNamesFromFiles(['Creep - Drums.wav', 'Creep - Bass.wav', 'Creep - Vocals.wav']), ['Drums', 'Bass', 'Vocals']);
assert.deepEqual(trackNamesFromFiles(['Radiohead - Creep - Drums.wav', 'Radiohead - Creep - Bass.wav']), ['Drums', 'Bass']);
assert.deepEqual(trackNamesFromFiles(['drums_stem.flac', 'bass_stem.flac', 'guitar_stem.flac']), ['drums', 'bass', 'guitar']);
assert.deepEqual(trackNamesFromFiles(['Drums (Stem).mp3', 'Bass (Stem).mp3']), ['Drums', 'Bass']);
// "Dr" / "D" shared by chance is not cut.
assert.deepEqual(trackNamesFromFiles(['Song - Drums.wav', 'Song - Distorted Guitar.wav']), ['Drums', 'Distorted Guitar']);
// Nothing but numbers would be left: the whole names stay.
assert.deepEqual(trackNamesFromFiles(['Track 1.wav', 'Track 2.wav']), ['Track 1', 'Track 2']);
// Nothing shared.
assert.deepEqual(trackNamesFromFiles(['kick.wav', 'Lead vox.mp3']), ['kick', 'Lead vox']);
// One file: its name.
assert.deepEqual(trackNamesFromFiles(['C:\\Music\\My Song.mp3']), ['My Song']);
assert.deepEqual(trackNamesFromFiles([]), []);

// Artist and title.
assert.deepEqual(songFromFileNames(['Radiohead - Creep.mp3']), { artist: 'Radiohead', title: 'Creep' });
assert.deepEqual(songFromFileNames(['03 - Radiohead - Creep.mp3']), { artist: 'Radiohead', title: 'Creep' });
assert.deepEqual(songFromFileNames(['Blink-182 – All The Small Things.flac']), { artist: 'Blink-182', title: 'All The Small Things' });
assert.deepEqual(songFromFileNames(['my_song.wav']), { artist: '', title: 'my song' });
assert.deepEqual(songFromFileNames(['Radiohead - Creep - Drums.wav', 'Radiohead - Creep - Bass.wav']), { artist: 'Radiohead', title: 'Creep' });
assert.deepEqual(songFromFileNames(['Creep - Drums.wav', 'Creep - Bass.wav']), { artist: '', title: 'Creep' });
assert.deepEqual(songFromFileNames(['drums.wav', 'bass.wav']), { artist: '', title: '' });
assert.deepEqual(songFromFileNames(['01.wav']), { artist: '', title: '' });
assert.deepEqual(songFromFileNames([]), { artist: '', title: '' });

console.log('new-song-names: ok');
