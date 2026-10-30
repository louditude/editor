/**
 * Metronome / preview-note scheduling (`createSongScheduler`, src/utils/playbackScheduler.js) on a fake
 * audio clock: each sound is scheduled at the context time heard with its song time, ahead of the song,
 * late ones are played at once or skipped, a seek silences what was scheduled (2026-10-23: clicks and drum
 * hits played up to 30 ms late, different for each, against the recording).
 *
 *   node tests/playback-scheduler.js
 */
import assert from 'node:assert/strict';
import { createSongScheduler, heardContextTime, LATE_LIMIT_SECONDS, LOOKAHEAD_SECONDS } from '../src/utils/playbackScheduler.js';

/** A context whose speakers play context time `heard` right now and whose renderer is `ahead` s further. */
function fakeContext(heard, ahead = 0.04) {
  const buses = [];
  const context = {
    state: 'running',
    destination: {},
    get currentTime() { return context.heard + ahead; },
    heard,
    getOutputTimestamp: () => ({ contextTime: context.heard, performanceTime: performance.now() }),
    createGain() {
      const bus = { connected: true, connect() {}, disconnect() { bus.connected = false; } };
      buses.push(bus);
      return bus;
    },
  };
  return { context, buses };
}

const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 0.002, `${label}: ${actual} vs ${expected}`);

const { context, buses } = fakeContext(100);
const played = [];
const scheduler = createSongScheduler({
  getContext: () => context,
  play: (_context, bus, event, when) => played.push({ time: event.time, when, bus }),
  audible: (event) => !event.silent,
});
const events = [4.9, 5.0, 5.1, 5.2, 5.25, 6.0].map((time) => ({ time }));
events.push({ time: 6.05, silent: true });
scheduler.setEvents(events, 5.0);

// Song at 5.0 while the speakers play context time 100: 5.0 → 100 is behind the renderer (100.04) by
// 40 ms, inside the late limit, so it plays at once; 5.1 → 100.1 ahead; 5.2 is past the lookahead.
close(heardContextTime(context), 100, 'heard time');
scheduler.tick(5.0);
assert.deepEqual(played.map((p) => p.time), [5.0, 5.1]);
close(played[0].when, 100.04, '5.0 at once');
close(played[1].when, 100.1, '5.1 ahead');
assert.equal(scheduler.passedIndex(), 0, 'cursor on 4.9');

// 30 ms later: everything up to 5.03 + lookahead is scheduled, each at its own time.
context.heard += 0.03;
scheduler.tick(5.03);
assert.deepEqual(played.map((p) => p.time), [5.0, 5.1]);
context.heard += 0.03;
scheduler.tick(5.06);
assert.ok(5.06 + LOOKAHEAD_SECONDS >= 5.2);
assert.deepEqual(played.map((p) => p.time), [5.0, 5.1, 5.2]);
close(played[2].when, 100.2, '5.2 lands on its song time');
assert.equal(scheduler.passedIndex(), 1, 'cursor on 5.0');

// The page stalls: 5.25 is found 90 ms late and skipped instead of played out of time.
context.heard += 0.33;
scheduler.tick(5.39);
assert.ok(0.09 > LATE_LIMIT_SECONDS);
assert.deepEqual(played.map((p) => p.time), [5.0, 5.1, 5.2]);

// A seek back silences the scheduled sounds (their bus is dropped) and plays from there again.
const firstBus = played[0].bus;
scheduler.tick(5.05);
assert.equal(firstBus.connected, false, 'scheduled sounds silenced');
assert.deepEqual(played.slice(3).map((p) => p.time), [5.1, 5.2]);
assert.notEqual(played[3].bus, firstBus);

// Silent events move the cursor but make no sound; rate 2 halves the distance in context time.
scheduler.seek(5.9);
context.heard = 200;
scheduler.tick(5.9, 2);
assert.deepEqual(played.slice(5).map((p) => p.time), [6.0]);
close(played[5].when, 200.05, 'rate 2');
scheduler.tick(6.1, 2);
assert.equal(played.length, 6, 'silent event not played');
assert.equal(scheduler.passedIndex(), 6);

// Without an output timestamp yet: the render clock minus the output latency.
close(heardContextTime({ currentTime: 3, outputLatency: 0.02, getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }) }), 2.98, 'fallback');
assert.ok(buses.length >= 2);

console.log('playback-scheduler: all checks passed');
