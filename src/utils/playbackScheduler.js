/**
 * Plays sounds (metronome clicks, the part's preview notes) at song times while an <audio> element
 * plays the song: each sound is scheduled ahead on the Web Audio clock, at the context time that is
 * heard together with its song time.
 *
 * Before 2026-10-23 a 30 ms timer played a note once the song had passed it: every click and hit came
 * 0–30 ms late (more when the page was busy), different for each one, so they flammed against the
 * recording while the waveform showed them on the beat.
 *
 * Used by src/composables/useMetronome.js and src/composables/usePiano.js; driven by
 * AppContent.initWatchLoop with the element's current time.
 */

/** How far ahead sounds are scheduled (s of song time). More than the watch loop's 30 ms plus a busy frame. */
export const LOOKAHEAD_SECONDS = 0.15;
/** A sound found later than this (the page stalled) is skipped instead of played out of time. */
export const LATE_LIMIT_SECONDS = 0.05;

/**
 * Context time that leaves the speakers now: the output timestamp moved on to this moment, else the
 * render clock minus the output latency (before the context has rendered anything).
 * @param {BaseAudioContext} context
 * @param {number} [nowMs] - performance.now()
 */
export function heardContextTime(context, nowMs = typeof performance !== "undefined" ? performance.now() : 0) {
  const stamp = typeof context.getOutputTimestamp === "function" ? context.getOutputTimestamp() : null;
  if (stamp && stamp.performanceTime > 0) {
    return stamp.contextTime + (nowMs - stamp.performanceTime) / 1000;
  }
  return context.currentTime - (context.outputLatency || context.baseLatency || 0);
}

/**
 * Schedules sorted `{ time }` events against the song position.
 *
 * @param {object} options
 * @param {() => BaseAudioContext} options.getContext - the context the sounds play on
 * @param {(context: BaseAudioContext, destination: AudioNode, event: object, when: number) => void} options.play
 * @param {(event: object) => boolean} [options.audible] - events that make a sound (others only move the cursor)
 */
export function createSongScheduler({ getContext, play, audible = () => true }) {
  let events = [];
  /** First event not scheduled yet. */
  let next = 0;
  /** Last event whose time the song has passed (the cursor). */
  let passed = -1;
  let lastSongTime = null;
  /** Scheduled sounds go through this node; dropping it silences them all (pause, seek). */
  let bus = null;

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

  /** Silences what is scheduled and starts again from `songTime` on the next tick. */
  function seek(songTime) {
    if (bus) {
      bus.disconnect();
      bus = null;
    }
    next = firstAtOrAfter(songTime);
    passed = next - 1;
    lastSongTime = songTime;
  }

  /** @param {object[]} list - sorted by `time` */
  function setEvents(list, songTime) {
    events = list;
    seek(songTime);
  }

  /** New events (beats moved, notes edited) from the current song position. */
  function replaceEvents(list) {
    setEvents(list, lastSongTime ?? 0);
  }

  /**
   * One watch-loop step while the song plays.
   * @param {number} songTime - the element's current time
   * @param {number} [rate] - its playback rate
   */
  function tick(songTime, rate = 1) {
    // The element never goes back while it plays, and a jump of more than a second is a seek.
    if (lastSongTime === null || songTime < lastSongTime - 0.01 || songTime > lastSongTime + 1) {
      seek(songTime);
    }
    lastSongTime = songTime;
    while (passed + 1 < events.length && events[passed + 1].time < songTime) passed++;

    const context = getContext();
    if (!context) return;
    if (context.state === "suspended" && typeof context.resume === "function") context.resume();
    if (!bus) {
      bus = context.createGain();
      bus.connect(context.destination);
    }
    const speed = rate > 0 ? rate : 1;
    const horizon = songTime + LOOKAHEAD_SECONDS * speed;
    const heardNow = heardContextTime(context);
    while (next < events.length && events[next].time <= horizon) {
      const event = events[next++];
      if (!audible(event)) continue;
      let when = heardNow + (event.time - songTime) / speed;
      if (when < context.currentTime) {
        if (context.currentTime - when > LATE_LIMIT_SECONDS) continue;
        when = context.currentTime;
      }
      play(context, bus, event, when);
    }
  }

  return {
    setEvents,
    replaceEvents,
    seek,
    tick,
    /** Index of the last event the song has passed, or -1. */
    passedIndex: () => passed,
  };
}
