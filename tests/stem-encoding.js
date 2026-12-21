// Which audio files the save keeps as they are (src/utils/stemEncoding.js): Ogg Vorbis by its content, nothing else.
// Run: node --import ./tests/alias-register.mjs tests/stem-encoding.js
import assert from 'node:assert/strict';
import { isOggVorbis } from '../src/utils/stemEncoding.js';

/** The first page of an Ogg file: header, a segment table of `segments`, the codec's packet. */
function oggPage(packet, segments = 1) {
  const header = Buffer.alloc(27);
  header.write('OggS', 0, 'latin1');
  header[26] = segments;
  return Buffer.concat([header, Buffer.alloc(segments, 1), Buffer.from(packet, 'latin1')]);
}

const file = (bytes, name, type = 'audio/ogg') => new File([bytes], name, { type });
const vorbis = oggPage(`\x01vorbis${'\0'.repeat(23)}`);

assert.equal(await isOggVorbis(file(vorbis, 'song.ogg')), true);
assert.equal(await isOggVorbis(file(vorbis, 'song', '')), true, 'by its content, not its name');
assert.equal(await isOggVorbis(file(oggPage('OpusHead\x01\x02'), 'song.ogg')), false, 'Ogg Opus is converted');
assert.equal(await isOggVorbis(file(oggPage('\x7fFLAC\x01'), 'song.ogg')), false, 'Ogg FLAC is converted');
assert.equal(await isOggVorbis(file(Buffer.from('ID3\x04'), 'song.ogg')), false, 'an MP3 named .ogg is converted');
assert.equal(await isOggVorbis(file(Buffer.alloc(0), 'empty.ogg')), false);

console.log('stem encoding: all checks passed');
