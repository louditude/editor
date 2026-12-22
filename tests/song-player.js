/**
 * The song player (src/playback/songPlayer.js) on a fake audio context: it plays the decoded samples from the exact
 * place, says where the song is by what leaves the speakers, and waits for a track that is still being decoded.
 *
 *   node tests/song-player.js
 */
import assert from 'node:assert/strict';
import { createSongPlayer, heardContextTime } from '../src/playback/songPlayer.js';

const RATE = 48000;
const param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
const sources = [];
const context = {
  sampleRate: RATE, state: 'running', currentTime: 10, latency: 0.03, destination: {},
  getOutputTimestamp: () => ({ contextTime: context.currentTime - context.latency, performanceTime: performance.now() }),
  createGain: () => ({ gain: param(), connect() {} }),
  createBufferSource() {
    const source = { playbackRate: { value: 1 }, connect() {}, start(when, offset) { Object.assign(source, { when, offset }); }, stop() { source.stopped = true; } };
    sources.push(source);
    return source;
  },
  decodeAudioData: async (bytes) => ({ duration: bytes.seconds, length: bytes.seconds * RATE, numberOfChannels: 2, sampleRate: RATE }),
};
let decoded = 0;
const track = (seconds, gate = Promise.resolve()) => ({ arrayBuffer: async () => { decoded++; await gate; return { seconds }; } });
const near = (actual, expected, label, slack = 0.002) => assert.ok(Math.abs(actual - expected) < slack, `${label}: ${actual} vs ${expected}`);

const player = createSongPlayer({ createContext: () => context });
const events = [];
['play', 'pause', 'ended', 'seeking', 'seeked'].forEach((name) => player.on(name, () => events.push(name)));
const seen = () => events.splice(0).join(' ');

// Play before the samples are here: it starts from the place asked for once they are.
let open;
const song = track(100, new Promise((resolve) => { open = resolve; }));
const loading = player.load(song);
player.expectDuration(99.9);
near(player.duration(), 99.9, 'the length the waveform knows');
player.seek(12.3456789);
player.play();
assert.equal(player.isPlaying(), true);
assert.equal(player.timeline(), null, 'nothing sounds yet');
assert.equal(sources.length, 0);
assert.equal(seen(), 'seeking seeked play');
open();
await loading;
assert.equal(sources.length, 1);

// The clock: a whole sample of the song at a whole sample of the context, both where the source was started.
const { at, song: from } = player.timeline();
assert.equal(sources[0].when, at);
assert.equal(sources[0].offset, from);
near(from, 12.3456789, 'from the place asked for', 1 / RATE);
near(from * RATE, Math.round(from * RATE), 'a whole sample', 1e-6);
assert.ok(at > context.currentTime);

// Where the song is: what leaves the speakers, not what is being rendered; not before the start either.
near(player.currentTime(), from, 'before the first sample');
context.currentTime = at + 2;
near(player.currentTime(), from + 2 - context.latency, 'two seconds on');

// Pause and Play go on from what was heard last.
player.pause();
assert.equal(sources[0].stopped, true);
assert.equal(player.timeline(), null);
near(player.currentTime(), from + 2 - context.latency, 'paused there');
player.play();
near(sources[1].offset, from + 2 - context.latency, 'goes on from there');
assert.equal(seen(), 'pause play');

// A seek while it plays is a new start, the end of the old source is not the end of the song.
player.seek(50);
assert.equal(sources[2].offset, 50);
assert.notEqual(player.timeline().at, at);
sources[1].onended();
assert.equal(player.isPlaying(), true);
assert.equal(seen(), 'seeking seeked');

// The end: stands at the end, Play starts the song over.
sources[2].onended();
assert.equal(player.isPlaying(), false);
assert.equal(player.currentTime(), 100);
assert.equal(seen(), 'pause ended');
player.play();
assert.equal(sources[3].offset, 0);
player.seek(1000);
assert.equal(player.currentTime(), 100, 'not past the end');

// Another track while the song is paused: it stands at the start; back again it is not decoded a second time.
player.pause();
const before = decoded;
await player.load(track(50));
assert.equal(player.isPlaying(), false);
assert.equal(player.currentTime(), 0);
await player.load(song);
assert.equal(decoded, before + 1);

// A shorter track while the song sounds past its end: the song is over.
player.seek(80);
player.play();
seen();
await player.load(track(50));
assert.equal(player.isPlaying(), false);
assert.equal(player.currentTime(), 50);
assert.equal(seen(), 'pause ended');
await player.load(song);

// Another track while the song sounds: the one before sounds on until it is decoded, then it takes over in the same
// place. The clock stays the same object: clicks and notes already scheduled are not touched.
player.seek(10);
player.play();
const clock = player.timeline();
const old = sources.at(-1);
let ready;
const stem = player.load(track(100, new Promise((resolve) => { ready = resolve; })));
context.currentTime = clock.at + 3;
assert.equal(player.isPlaying(), true);
assert.equal(old.stopped, undefined);
near(player.currentTime(), 13 - context.latency, 'the song goes on');
ready();
await stem;
const taken = sources.at(-1);
assert.notEqual(taken, old);
assert.equal(old.stopped, true);
assert.equal(player.timeline(), clock);
near(taken.offset - taken.when, clock.song - clock.at, 'on the same clock', 1e-6);
old.onended();
assert.equal(player.isPlaying(), true);
// Paused meanwhile: the new track stays paused in that place.
const other = player.load(song);
player.pause();
await other;
assert.equal(player.isPlaying(), false);
near(player.currentTime(), 13 - context.latency, 'still there');
player.unload();

// Slower: the same place in the song, the clock and the sound at the new speed from there on.
await player.load(song);
player.setRate(0.5);
player.seek(20);
player.play();
const half = player.timeline();
assert.equal(half.rate, 0.5);
assert.equal(sources.at(-1).playbackRate.value, 0.5);
context.currentTime = half.at + 4 + context.latency;
near(player.currentTime(), 22, 'half the speed');
seen();
player.setRate(0.75);
assert.equal(seen(), '', 'another speed is no pause and no seek');
assert.notEqual(player.timeline(), half);
near(player.timeline().song, 22, 'goes on from the same place');
context.currentTime = player.timeline().at + 4 + context.latency;
near(player.currentTime(), 25, 'three quarters of the speed');
// Another track takes over at that speed.
const at75 = player.timeline();
await player.load(track(100));
near(sources.at(-1).offset - at75.song, (sources.at(-1).when - at75.at) * 0.75, 'on the same clock', 1e-4);
assert.equal(sources.at(-1).playbackRate.value, 0.75);
player.pause();
player.setRate(1);
player.play();
assert.equal(sources.at(-1).playbackRate.value, 1);
player.unload();
seen();

// A track picked while the one before is still being decoded: the late one does not come through.
let late;
const slow = player.load(track(7, new Promise((resolve) => { late = resolve; })));
await player.load(track(8));
late();
await slow;
near(player.duration(), 8, 'the last picked track');

// Peaks.js: its events, and none after it is gone.
const told = [];
const adapter = player.peaksAdapter();
await adapter.init({ emit: (name) => told.push(name) });
await adapter.play();
adapter.seek(3);
adapter.pause();
assert.deepEqual(told, ['player.playing', 'player.seeked', 'player.timeupdate', 'player.pause', 'player.timeupdate']);
adapter.destroy();
player.play();
assert.equal(told.length, 5);
player.unload();
assert.equal(player.isPlaying(), false);

// Without an output timestamp yet: the render clock minus the output latency. An old one never runs ahead of it.
near(heardContextTime({ currentTime: 3, outputLatency: 0.02, getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }) }), 2.98, 'fallback');
near(heardContextTime({ currentTime: 3, getOutputTimestamp: () => ({ contextTime: 2.9, performanceTime: 1 }) }, 60000), 3, 'after a sleep');

console.log('song-player: all checks passed');
