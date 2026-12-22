/**
 * Metronome / preview-note scheduling (`createSongScheduler`, src/utils/playbackScheduler.js) on a fake song clock:
 * every sound at the exact context time of its song time, ahead of the song; a late click is skipped, a sound that
 * already runs starts in its middle; pause, seek and new events silence what was scheduled.
 *
 *   node tests/playback-scheduler.js
 */
import assert from 'node:assert/strict';
import { createSongScheduler, passedIndex, LOOKAHEAD_SECONDS } from '../src/utils/playbackScheduler.js';

const buses = [];
const context = {
  currentTime: 100,
  destination: {},
  createGain() {
    const bus = { faded: false, gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() { bus.faded = true; }, setTargetAtTime() {} }, connect() {}, disconnect() {} };
    buses.push(bus);
    return bus;
  },
};
let timeline = null;
const played = [];
const scheduler = createSongScheduler({
  player: { context: () => context, timeline: () => timeline },
  play: (_context, bus, event, when, offset) => played.push({ time: event.time, when, offset, bus }),
});
const take = () => played.splice(0);
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} vs ${expected}`);

// Nothing sounds while the song stands.
scheduler.setEvents([4.9, 5, 5.1, 6.4, 6.7].map((time) => ({ time })));
scheduler.tick();
assert.equal(played.length, 0);

// The song starts from 5.0 at context time 100.06: the click on 5.0 sounds with its first sample, 4.9 is over.
timeline = { at: 100.06, song: 5 };
scheduler.tick();
let sounds = take();
assert.deepEqual(sounds.map((p) => p.time), [5, 5.1, 6.4]);
sounds.forEach((p) => near(p.when, 100.06 + p.time - 5, `${p.time}`));

// The page stalls for a second: what was scheduled needs nobody, the rest is still on its exact time.
context.currentTime = 101.06;
scheduler.tick();
sounds = take();
assert.deepEqual(sounds.map((p) => p.time), [6.7]);
near(sounds[0].when, 101.76, '6.7 after a stall');
assert.ok(LOOKAHEAD_SECONDS > 1);

// A seek is a new start: the old sounds go silent, the events come again from there.
const old = sounds[0].bus;
timeline = { at: 101.2, song: 5.05 };
scheduler.tick();
sounds = take();
assert.equal(old.faded, true, 'scheduled sounds silenced');
assert.deepEqual(sounds.map((p) => p.time), [5.1, 6.4]);
near(sounds[0].when, 101.25, '5.1 after the seek');

// Beats moved while it plays (a sync point): the new ones take over at the next tick, on their exact times.
context.currentTime = 101.3;
scheduler.setEvents([5.12, 5.5].map((time) => ({ time })));
assert.equal(sounds[0].bus.faded, false, 'the old ones sound until then');
scheduler.tick();
assert.equal(sounds[0].bus.faded, true);
sounds = take();
// 5.12 was due at 101.27: 35 ms late, a click out of time is worse than none.
assert.deepEqual(sounds.map((p) => p.time), [5.5]);
near(sounds[0].when, 101.65, '5.5 moved');

// A note that already sounds starts in its middle, in time with the song; one that is over does not.
scheduler.setEvents([{ time: 4, end: 5.1 }, { time: 4.5, end: 6 }, { time: 5.15, end: 5.17 }]);
scheduler.tick();
sounds = take();
assert.deepEqual(sounds.map((p) => p.time), [4.5]);
near(sounds[0].when - sounds[0].offset, 101.2 + 4.5 - 5.05, 'the middle of the note is where the song is');

// Pause: silent at once, and nothing new until the next start.
timeline = null;
scheduler.silence();
assert.equal(sounds[0].bus.faded, true);
scheduler.tick();
assert.equal(played.length, 0);

// The cursor: the last event the song has passed.
const stops = [{ time: 1 }, { time: 2 }, { time: 2 }, { time: 3 }];
assert.deepEqual([0.5, 1, 1.5, 2.5, 9].map((time) => passedIndex(stops, time)), [-1, -1, 0, 2, 3]);

// The song at half the speed: twice as long between two sounds.
context.currentTime = 200;
scheduler.setEvents([{ time: 5.1 }, { time: 6.4 }]);
timeline = { at: 200.1, song: 5.05, rate: 0.5 };
scheduler.tick();
sounds = take();
near(sounds[0].when, 200.2, '5.1 at half the speed');
near(sounds[1].when, 200.1 + (6.4 - 5.05) * 2, '6.4 at half the speed');

console.log('playback-scheduler: all checks passed');
process.exit(0);
