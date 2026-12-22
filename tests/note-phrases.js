/**
 * What a part's preview plays (src/playback/notePhrases.js): which notes ring on without a new pick, and how slides,
 * bends, vibrato and slides off the string move the pitch.
 *
 *   node tests/note-phrases.js
 */
import assert from 'node:assert/strict';
import { bendPoints, buildPreviewSounds, slideOut } from '../src/playback/notePhrases.js';

const near = (actual, expected, label, slack = 0.01) => assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} vs ${expected}`);
/** A note of the third string, open G = 55. */
const note = (time, fret, duration, extra = {}) => ({ time, fret, duration, string: 3, midi: 55 + fret, muted: false, ...extra });
const slideTo = (fret, extra = {}) => ({ slide: true, slideType: 'toNext', slideTarget: fret, slidePosition: 0, ...extra });
/** Pitch of a sound at a song time. */
function midiAt(sound, time) {
  const t = time - sound.time;
  const { pitch } = sound.phrase;
  let i = 0;
  while (i + 1 < pitch.length && pitch[i + 1].t <= t) i++;
  const [a, b] = [pitch[i], pitch[i + 1]];
  return b ? a.midi + ((b.midi - a.midi) * (t - a.t)) / (b.t - a.t) : a.midi;
}
const kinds = (sound) => sound.phrase.plucks.map((pluck) => pluck.kind).join(' ');

// A plain note: one pick, one pitch.
{
  const [sound] = buildPreviewSounds([note(1, 7, 0.5)]);
  assert.equal(sound.voice, 'string');
  assert.deepEqual([sound.time, sound.end], [1, 1.5]);
  assert.equal(kinds(sound), 'pick');
  assert.deepEqual([midiAt(sound, 1), midiAt(sound, 1.49)], [62, 62]);
}

// A legato slide: the first note holds, glides at its end and arrives with the second, which is not picked. The pitch
// is where the second note is written from its first moment.
for (const extra of [{ slideOutType: 2 }, {}]) {
  const sounds = buildPreviewSounds([note(1, 5, 0.5, slideTo(9, extra)), note(1.5, 9, 1)]);
  assert.equal(sounds.length, 1, 'one phrase');
  const [sound] = sounds;
  assert.equal(kinds(sound), 'pick');
  assert.equal(sound.end, 2.5);
  near(midiAt(sound, 1), 60, 'starts on its own fret');
  near(midiAt(sound, 1.24), 60, 'holds first');
  near(midiAt(sound, 1.375), 62, 'half way');
  near(midiAt(sound, 1.5), 64, 'arrives with the next note');
  near(midiAt(sound, 2.4), 64, 'and stays');
}

// A long note slides at its very end, not for half of it.
{
  const [sound] = buildPreviewSounds([note(0, 5, 4, slideTo(9)), note(4, 9, 1)]);
  near(midiAt(sound, 3.69), 60, 'still holds');
  near(midiAt(sound, 4), 64, 'arrives');
}

// A shift slide: the same glide, but the landing is picked again.
{
  const sounds = buildPreviewSounds([note(1, 9, 0.5, slideTo(5, { slideOutType: 1 })), note(1.5, 5, 0.5)]);
  assert.deepEqual(sounds.map(kinds), ['pick', 'pick']);
  near(midiAt(sounds[0], 1.5), 60, 'down to the landing');
  assert.equal(sounds[1].time, 1.5);
}

// 3 -> 5 -> 7 in one move: one pick.
{
  const sounds = buildPreviewSounds([note(0, 3, 0.2, slideTo(5)), note(0.2, 5, 0.2, slideTo(7)), note(0.4, 7, 0.6)]);
  assert.equal(sounds.length, 1);
  assert.equal(kinds(sounds[0]), 'pick');
  near(midiAt(sounds[0], 0.2), 60, 'over 5');
  near(midiAt(sounds[0], 0.4), 62, 'on 7');
}

// The target is written as the note's own fret (it is a landing too): the next note tells where it goes.
assert.deepEqual(slideOut(note(0, 5, 0.5, slideTo(5)), note(0.5, 8, 1)), { frets: 3, off: false });
assert.equal(slideOut(note(0, 5, 0.5, slideTo(5)), note(2, 8, 1)), null, 'nothing near to slide to');

// Off the string, up and down, fading; never past the nut or the last fret. Right before a note that way: to its fret.
{
  const [sound] = buildPreviewSounds([note(0, 14, 1, { slide: true, slideType: 'unpitchDown', slideTarget: 11 })]);
  near(midiAt(sound, 0.6), 69, 'holds');
  near(midiAt(sound, 1), 57, 'an octave down');
  assert.deepEqual(sound.phrase.fade, { from: 0.7, to: 1 });
}
assert.equal(slideOut(note(0, 5, 1, { slide: true, slideType: 'unpitchDown' })).frets, -5);
assert.equal(slideOut(note(0, 20, 1, { slide: true, slideType: 'unpitchUp' })).frets, 4);
assert.equal(slideOut(note(0, 7, 1, { slide: true, slideType: 'unpitchDown' }), note(1, 2, 1)).frets, -5);
assert.equal(slideOut(note(0, 7, 1, { slide: true, slideType: 'toNext', slideOutType: 4 })).frets, -7, 'the score says off');

// Into a note from below: quickly there. An old file calls it a slide off the other way.
for (const slideType of ['none', 'unpitchDown']) {
  const [sound] = buildPreviewSounds([note(0, 7, 1, { slide: true, slideType, slideInType: 1 })]);
  near(midiAt(sound, 0), 59, 'three frets below');
  near(midiAt(sound, 0.13), 62, 'there');
  near(midiAt(sound, 0.95), 62, 'and stays');
}

// Hammer-on and pull-off: both ends are marked; the second rings on from the first with a finger, not a pick.
{
  const [sound, ...rest] = buildPreviewSounds([note(0, 5, 0.25, { hopo: true }), note(0.25, 7, 0.25, { hopo: true }), note(0.5, 5, 0.5, { hopo: true })]);
  assert.equal(rest.length, 0);
  assert.equal(kinds(sound), 'pick hammer pull');
  near(midiAt(sound, 0.249), 60, 'before');
  near(midiAt(sound, 0.256), 62, 'at once');
  near(midiAt(sound, 0.6), 60, 'back');
}
// Not after a rest, not onto a muted note, not on another string.
assert.equal(buildPreviewSounds([note(0, 5, 0.25, { hopo: true }), note(1, 7, 0.25, { hopo: true })]).length, 2);
assert.equal(buildPreviewSounds([note(0, 5, 0.25, { hopo: true }), note(0.25, 7, 0.25, { hopo: true, muted: true })]).length, 2);
assert.equal(buildPreviewSounds([note(0, 5, 0.25, { hopo: true }), note(0.25, 7, 0.25, { hopo: true, string: 2 })]).length, 2);

// Bends: the curve over the written length, its last step held; a release; a bend before the pick; a jump takes a moment.
{
  const curve = [{ position: 0, step: 0 }, { position: 0.25, step: 2 }, { position: 0.5, step: 2 }, { position: 0.75, step: 0 }];
  const [sound] = buildPreviewSounds([note(1, 7, 2, { bendValues: curve })]);
  [[1, 62], [1.25, 63], [1.5, 64], [1.9, 64], [2.25, 63], [2.5, 62], [2.9, 62]].forEach(([time, midi]) => near(midiAt(sound, time), midi, `bend at ${time}`));
}
assert.deepEqual(bendPoints({ bendValues: [{ position: 0, step: 2 }, { position: 1, step: 0 }] }, 1), [[0, 2], [1, 0]]);
assert.deepEqual(bendPoints({ bendValues: [{ position: 0.5, step: 1 }] }, 1), [[0, 0], [0.5, 1]], 'from 0 to the first point');
assert.deepEqual(bendPoints({ bendValues: [{ position: 0, step: 0 }, { position: 0.5, step: 0 }, { position: 0.5, step: 2 }] }, 1), [[0, 0], [0.5, 0], [0.54, 2]]);
assert.deepEqual(bendPoints({ bend: 1 }, 2), [[0, 0], [2, 1]], 'an old file with the height alone');
assert.deepEqual(bendPoints({ bend: 0 }, 2), []);

// A bent note that slides: both.
{
  const [sound] = buildPreviewSounds([note(0, 5, 0.4, { ...slideTo(8), bendValues: [{ position: 0, step: 0 }, { position: 0.5, step: 1 }] }), note(0.4, 8, 0.4)]);
  near(midiAt(sound, 0.2), 61, 'bent');
}

// Vibrato, tremolo picking, palm mute, dead notes, harmonics.
{
  const one = (extra) => buildPreviewSounds([note(0, 7, 1, extra)])[0].phrase;
  assert.equal(one({ vibrato: 1 }).vibrato.length, 1);
  assert.ok(one({ vibrato: 2 }).vibrato[0].depth > one({ vibrato: 1 }).vibrato[0].depth);
  assert.equal(one({ vibrato: 0 }).vibrato, undefined);
  assert.equal(one({ tremolo: true }).plucks.length, 13);
  assert.deepEqual([one({ palmMuted: true }).mode, one({ muted: true }).mode, one({ harmonic: true }).mode, one({}).mode], ['palm', 'dead', 'harmonic', undefined]);
}

// One string plays one note at a time: the next note on it stops the one before; a chord is softer per note.
{
  const cut = buildPreviewSounds([note(0, 5, 2), note(1, 7, 1)]);
  assert.deepEqual(cut.map((sound) => sound.end), [1, 2]);
  const chord = buildPreviewSounds([1, 2, 3, 4].map((string) => note(0, 5, 1, { string })));
  assert.equal(chord.length, 4);
  assert.ok(chord[0].gain * 4 < 2 && chord[0].gain * 4 > 1);
  assert.equal(cut[0].gain, 1);
}

// Keys and drums; the tuning of the part; what has no pitch is left out; in the song's order.
{
  const sounds = buildPreviewSounds([
    { time: 2, midi: 60, duration: 1, string: -1, fret: -1 },
    { time: 1, midi: 36, piece: 'kick', duration: 0.1, string: -1, fret: -1 },
    { time: 3, duration: 1 },
    note(0, 5, 1),
  ], { bass: true, hz: 432 });
  assert.deepEqual(sounds.map((sound) => sound.voice), ['string', 'drum', 'piano']);
  assert.deepEqual([sounds[0].phrase.bass, sounds[0].phrase.hz], [true, 432]);
  assert.equal(sounds[1].end, undefined);
  assert.equal(sounds[2].end, 3);
}

console.log('note-phrases: all checks passed');
