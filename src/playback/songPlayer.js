/**
 * Plays the song from its decoded samples, on the same Web Audio clock as the metronome and the part's preview.
 *
 * Not an <audio> element: after a seek the element plays a compressed file from another place than the one its
 * currentTime says (measured: 20 to 230 ms off with Ogg and MP3, another amount for each place), so the clicks and
 * notes were early in one spot and late in the next. Here a song time is a sample: the waveform on screen, the
 * sound, the clicks and the notes all come from one decoded buffer and one clock.
 *
 * `timeline()` is that clock for everything that sounds with the song (src/utils/playbackScheduler.js).
 */

/** The rate the editor saves tracks at (stemEncoding.js); the context resamples to the device by itself. */
export const PLAYBACK_SAMPLE_RATE = 48000;
/** The song starts this much after Play: time to hand over the first notes. */
const START_DELAY_SECONDS = 0.06;
/** Fade at a start and a stop in the middle of the sound, against a click in the speakers. */
const FADE_SECONDS = 0.004;
/** Another track of the song takes over while it plays. */
const SWAP_DELAY_SECONDS = 0.02;
/** As often as an <audio> element says it. */
const TIME_UPDATE_MS = 250;
/** Decoded tracks kept for switching back and forth: about ten minutes of stereo (230 MB). */
const KEPT_SAMPLES = 2 * 600 * PLAYBACK_SAMPLE_RATE;

/**
 * Context time that leaves the speakers now: the output timestamp moved on to this moment, else the render clock
 * minus the output latency (before the context has played anything).
 * @param {BaseAudioContext} context
 * @param {number} [nowMs] - performance.now()
 */
export function heardContextTime(context, nowMs = typeof performance !== "undefined" ? performance.now() : 0) {
  const stamp = typeof context.getOutputTimestamp === "function" ? context.getOutputTimestamp() : null;
  if (stamp && stamp.performanceTime > 0 && stamp.contextTime > 0) {
    // Never past what is rendered: the stamp of a context that slept is old.
    return Math.min(context.currentTime, stamp.contextTime + (nowMs - stamp.performanceTime) / 1000);
  }
  return Math.max(0, context.currentTime - (context.outputLatency || context.baseLatency || 0));
}

/**
 * @param {object} [options] - for tests
 * @param {() => AudioContext} [options.createContext]
 */
export function createSongPlayer({
  createContext = () => new AudioContext({ sampleRate: PLAYBACK_SAMPLE_RATE, latencyHint: "interactive" }),
} = {}) {
  let context = null;
  let songGain = null;
  let volume = 1;
  /** Speed; the pitch goes down with it, as with a tape. */
  let rate = 1;
  /** @type {Blob|null} */
  let file = null;
  /** @type {AudioBuffer|null} */
  let buffer = null;
  /** Known before the track is decoded (its waveform is cached). */
  let knownDuration = 0;
  /** Where the song stands while it does not sound. */
  let position = 0;
  let paused = true;
  /** @type {{ at: number, song: number, rate: number, source: AudioBufferSourceNode, gain: GainNode }|null} */
  let run = null;
  let ticker = null;
  /** @type {Map<string, Set<Function>>} */
  const listeners = new Map();
  /** Decoded tracks, the last used at the end. @type {Map<Blob, AudioBuffer>} */
  const kept = new Map();
  /** @type {WeakMap<Blob, Promise<AudioBuffer>>} */
  const decoding = new WeakMap();

  function ensureContext() {
    if (!context || context.state === "closed") {
      context = createContext();
      songGain = context.createGain();
      songGain.gain.value = volume;
      songGain.connect(context.destination);
    }
    return context;
  }

  function emit(name) {
    [...(listeners.get(name) || [])].forEach((listener) => listener());
  }

  function on(name, listener) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(listener);
    return () => listeners.get(name).delete(listener);
  }

  function keep(blob, decoded) {
    kept.delete(blob);
    kept.set(blob, decoded);
    let samples = 0;
    kept.forEach((entry) => { samples += entry.length * entry.numberOfChannels; });
    for (const [old, entry] of kept) {
      if (samples <= KEPT_SAMPLES || old === blob || old === file) continue;
      kept.delete(old);
      samples -= entry.length * entry.numberOfChannels;
    }
  }

  /**
   * The samples of an audio file, at PLAYBACK_SAMPLE_RATE. One already decoded (or being decoded) is not decoded again.
   * @param {Blob} blob
   * @returns {Promise<AudioBuffer>}
   */
  function decode(blob) {
    if (kept.has(blob)) return Promise.resolve(kept.get(blob));
    let pending = decoding.get(blob);
    if (!pending) {
      pending = blob.arrayBuffer().then((bytes) => ensureContext().decodeAudioData(bytes));
      decoding.set(blob, pending);
      const done = () => decoding.delete(blob);
      pending.then(done, done);
    }
    return pending;
  }

  /** Of the track picked last; 0 while nobody knows it yet. */
  function duration() {
    return buffer ? buffer.duration : knownDuration;
  }

  /** Song time heard now. */
  function currentTime() {
    if (!run) return position;
    const time = Math.max(run.song, run.song + (heardContextTime(context) - run.at) * run.rate);
    return duration() > 0 ? Math.min(duration(), time) : time;
  }

  /** The song is over. */
  function finish() {
    position = duration();
    run = null;
    paused = true;
    stopTicker();
    emit("timeupdate");
    emit("pause");
    emit("ended");
  }

  /** The track's samples from `song` on at context time `at`, faded in. */
  function soundFrom(at, song, fade) {
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    if (rate !== 1) source.playbackRate.value = rate;
    gain.gain.setValueAtTime(fade > 0 ? 0 : 1, at);
    if (fade > 0) gain.gain.linearRampToValueAtTime(1, at + fade);
    source.connect(gain);
    gain.connect(songGain);
    source.onended = () => {
      if (run?.source === source) finish();
    };
    source.start(at, song);
    return { source, gain };
  }

  function startSound() {
    const ctx = ensureContext();
    if (ctx.state !== "running") ctx.resume?.()?.catch?.(() => {});
    // Whole samples, so the song is played as it is and not resampled between two of them
    const { sampleRate } = ctx;
    const at = Math.ceil((ctx.currentTime + START_DELAY_SECONDS) * sampleRate) / sampleRate;
    const song = Math.round(position * sampleRate) / sampleRate;
    run = { at, song, rate, ...soundFrom(at, song, song > 0 ? FADE_SECONDS : 0) };
    stopTicker();
    ticker = setInterval(() => emit("timeupdate"), TIME_UPDATE_MS);
  }

  /** Another track of the song in the place of the one that sounds: the clock (`run`) goes on, so do the clicks and notes. */
  function swapSound() {
    const { sampleRate } = context;
    const at = Math.max(run.at, Math.ceil((context.currentTime + SWAP_DELAY_SECONDS) * sampleRate) / sampleRate);
    const song = Math.round((run.song + (at - run.at) * rate) * sampleRate) / sampleRate;
    const { source, gain } = run;
    if (song >= buffer.duration) {
      stopSound();
      finish();
      return;
    }
    Object.assign(run, soundFrom(at, song, FADE_SECONDS));
    gain.gain.setValueAtTime(1, at);
    gain.gain.linearRampToValueAtTime(0, at + FADE_SECONDS);
    source.stop(at + FADE_SECONDS);
  }

  function stopSound() {
    stopTicker();
    if (!run) return;
    const { source, gain } = run;
    run = null;
    const now = context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(1, now);
    gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
    source.stop(now + FADE_SECONDS);
  }

  function stopTicker() {
    if (ticker) clearInterval(ticker);
    ticker = null;
  }

  /**
   * Takes a track. While the song sounds, the track before sounds on until this one is decoded and takes over in the
   * same place; else it stands at 0:00, paused, and Play waits for its samples.
   * @param {Blob} blob
   * @returns {Promise<void>} once the samples are here
   */
  async function load(blob) {
    if (!run) unload();
    file = blob;
    buffer = null;
    knownDuration = 0;
    let decoded;
    try {
      decoded = await decode(blob);
    } catch (error) {
      if (file === blob) unload();
      throw error;
    }
    if (file !== blob) return;
    keep(blob, decoded);
    buffer = decoded;
    position = Math.min(position, buffer.duration);
    emit("canplay");
    if (run) swapSound();
    else if (!paused) startSound();
  }

  function unload() {
    stopSound();
    const wasPlaying = !paused;
    paused = true;
    file = null;
    buffer = null;
    knownDuration = 0;
    position = 0;
    if (wasPlaying) emit("pause");
  }

  function play() {
    if (!file || !paused) return;
    if (duration() > 0 && position >= duration() - 0.001) position = 0;
    paused = false;
    if (buffer) startSound();
    emit("play");
  }

  function pause() {
    if (paused) return;
    position = currentTime();
    paused = true;
    stopSound();
    emit("pause");
    emit("timeupdate");
  }

  function seek(time) {
    if (!file || !Number.isFinite(time)) return;
    const length = duration();
    stopSound();
    position = Math.max(0, length > 0 ? Math.min(time, length) : time);
    emit("seeking");
    if (!paused && buffer) startSound();
    emit("seeked");
    emit("timeupdate");
  }

  /** Slower or faster from here on; a song that sounds goes on from the same place. */
  function setRate(value) {
    if (!(value > 0) || value === rate) return;
    if (!run) {
      rate = value;
      return;
    }
    position = currentTime();
    stopSound();
    rate = value;
    startSound();
  }

  function setVolume(value) {
    volume = Math.max(0, Math.min(1, Number(value) || 0));
    if (songGain) songGain.gain.setTargetAtTime(volume, context.currentTime, 0.01);
  }

  return {
    context: ensureContext,
    decode,
    load,
    unload,
    /** The track's length before its samples are here (its waveform is cached). */
    expectDuration(seconds) {
      knownDuration = seconds;
    },
    play,
    pause,
    seek,
    setVolume,
    setRate,
    currentTime,
    duration,
    isPlaying: () => !paused,
    /**
     * The running clock: song time `song` sounds at context time `at` and goes on at `rate`; null while the song does
     * not sound. A new object for every start (play, seek, another rate).
     * @returns {{ at: number, song: number, rate: number }|null}
     */
    timeline: () => run,
    /** Events of a media element: play, pause, ended, seeking, seeked, timeupdate, canplay. Returns its own removal. */
    on,
    /** The player as Peaks.js wants one (its `player` option); one per Peaks instance. */
    peaksAdapter() {
      let removals = [];
      return {
        init(peaks) {
          removals = [
            on("play", () => peaks.emit("player.playing", currentTime())),
            on("pause", () => peaks.emit("player.pause", currentTime())),
            on("seeked", () => peaks.emit("player.seeked", currentTime())),
            on("timeupdate", () => peaks.emit("player.timeupdate", currentTime())),
            on("ended", () => peaks.emit("player.ended")),
            on("canplay", () => peaks.emit("player.canplay")),
          ];
          return Promise.resolve();
        },
        destroy() {
          removals.forEach((remove) => remove());
          removals = [];
        },
        play() {
          play();
          return Promise.resolve();
        },
        pause,
        seek,
        isPlaying: () => !paused,
        isSeeking: () => false,
        getCurrentTime: currentTime,
        getDuration: duration,
      };
    },
  };
}

/** The editor's one player: the active audio track. */
export const songPlayer = createSongPlayer();
