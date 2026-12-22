/**
 * Plays sounds (metronome clicks, the part's preview notes) at song times: each one is scheduled ahead at the exact
 * context time its song time sounds at. The song plays on the same clock (src/playback/songPlayer.js, `timeline()`),
 * so nothing is estimated and a busy page cannot move a sound.
 *
 * Used by src/composables/useMetronome.js and src/composables/usePiano.js; driven by AppContent.initWatchLoop.
 */

/** How far ahead sounds are scheduled: a page busy with a dropped sync point, or a timer slowed down in a covered window. */
export const LOOKAHEAD_SECONDS = 1.5;
/** A sound that cannot start in its middle is skipped when it is found later than this. */
export const LATE_LIMIT_SECONDS = 0.005;
/** Sounds are handed over at least this much before they are rendered. */
const HANDOVER_SECONDS = 0.005;
/** Past the first moments the next sounds are prepared in portions, so the page stays smooth. */
const URGENT_SECONDS = 0.4;
const PORTION_MS = 8;
/** Fade when scheduled sounds are dropped. */
const SILENCE_SECONDS = 0.008;
/** The rest of a sound already running is not worth starting below this. */
const MIN_REST_SECONDS = 0.04;

/**
 * Schedules sorted `{ time, end? }` events against the song.
 *
 * @param {object} options
 * @param {{ context: () => BaseAudioContext, timeline: () => ({ at: number, song: number, rate?: number }|null) }} options.player
 * @param {(context: BaseAudioContext, destination: AudioNode, event: object, when: number, offset: number, rate: number) => void} options.play -
 *   `offset`: song seconds into the sound to start at (only for events with an `end`); `rate`: the song's speed
 */
export function createSongScheduler({ player, play }) {
  let events = [];
  /** Longest sound of the list: how far back one may still be sounding. */
  let longest = 0;
  /** First event not scheduled yet. */
  let next = 0;
  /** The start (play, seek) the scheduled sounds belong to; null: start over at the next tick. */
  let current = null;
  let output = null;
  let volume = 1;
  /** Scheduled sounds go through this node; dropping it silences them all. */
  let bus = null;

  function ensureOutput(context) {
    if (!output) {
      output = context.createGain();
      output.gain.value = volume;
      output.connect(context.destination);
    }
    return output;
  }

  function firstAtOrAfter(time) {
    let lo = 0;
    let hi = events.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (events[mid].time < time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function dropScheduled() {
    if (!bus) return;
    const context = player.context();
    const old = bus;
    bus = null;
    old.gain.setValueAtTime(1, context.currentTime);
    old.gain.linearRampToValueAtTime(0, context.currentTime + SILENCE_SECONDS);
    setTimeout(() => old.disconnect(), 100);
  }

  /** Silences everything scheduled (pause, seek); the next tick starts from where the song is. */
  function silence() {
    dropScheduled();
    current = null;
  }

  /**
   * New events (another part, notes or beats moved by a sync point). What is scheduled sounds on until the next tick
   * puts the new ones in its place.
   * @param {object[]} list - sorted by `time`
   */
  function setEvents(list) {
    events = list;
    longest = list.reduce((max, event) => Math.max(max, (event.end ?? event.time) - event.time), 0);
    current = null;
  }

  /** One watch-loop step; does nothing while the song does not sound. */
  function tick() {
    const timeline = player.timeline();
    if (!timeline) return;
    const { rate = 1 } = timeline;
    /** Context time at which a song time sounds. */
    const when = (time) => timeline.at + (time - timeline.song) / rate;
    const context = player.context();
    const ready = context.currentTime + HANDOVER_SECONDS;
    /** Song time of the first moment that can still be filled. */
    const from = timeline.song + Math.max(0, ready - timeline.at) * rate;
    if (timeline !== current) {
      dropScheduled();
      bus = context.createGain();
      bus.connect(ensureOutput(context));
      // Also what started before and still sounds
      next = firstAtOrAfter(from - longest);
      current = timeline;
    }

    const started = Date.now();
    while (next < events.length && events[next].time <= from + LOOKAHEAD_SECONDS) {
      const event = events[next];
      if (event.time > from + URGENT_SECONDS && Date.now() - started > PORTION_MS) break;
      next++;
      const late = from - event.time;
      if (late <= 0) {
        play(context, bus, event, when(event.time), 0, rate);
      } else if (event.end !== undefined) {
        if (event.end - from >= MIN_REST_SECONDS) play(context, bus, event, when(from), late, rate);
      } else if (late <= LATE_LIMIT_SECONDS) {
        play(context, bus, event, when(from), 0, rate);
      }
    }
  }

  function setVolume(value) {
    volume = Math.max(0, Math.min(1, Number(value) || 0));
    if (output) output.gain.setTargetAtTime(volume, player.context().currentTime, 0.01);
  }

  return { setEvents, silence, tick, setVolume };
}

/**
 * Index of the last of the sorted `{ time }` events that `time` has passed, or -1 (the sheet's cursor).
 * @param {{ time: number }[]} events
 * @param {number} time
 */
export function passedIndex(events, time) {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
