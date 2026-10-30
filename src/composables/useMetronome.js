// Lightweight metronome helper that mirrors the piano playback service: clicks are scheduled ahead
// in time with the song (utils/playbackScheduler.js).

import { projectStore } from "@/store/project";
import { createSongScheduler } from "@/utils/playbackScheduler";

const AudioContextClass =
  typeof window !== "undefined" ? window.AudioContext || window.webkitAudioContext : null;

export function createMetronomeService() {
  if (!AudioContextClass) {
    // Return safe no-op helpers if Web Audio is unavailable (SSR / unsupported browser).
    return {
      refreshBeats() {},
      updateAndSetStartTime() {},
      currentPlaying() {},
      setVolume() {},
      stop() {},
      dispose() {},
    };
  }

  let audioContext = null;
  let beats = [];
  let volume = 0.6;
  const scheduler = createSongScheduler({
    getContext: ensureContext,
    play: (context, destination, beat, when) => playClick(beat.accent, { destination, when }),
  });

  function ensureContext() {
    if (!audioContext) {
      audioContext = new AudioContextClass();
    }
    return audioContext;
  }

  function disposeContext() {
    if (audioContext) {
      audioContext.close();
      audioContext = null;
    }
  }

  function playClick(accent, { destination, when } = {}) {
    const context = ensureContext();
    const t0 = when ?? context.currentTime;
    const oscillator = context.createOscillator();
    const gainNode = context.createGain();

    oscillator.type = "square";
    const baseFrequency = accent ? 1600 : 1200;
    oscillator.frequency.setValueAtTime(baseFrequency, t0);

    const startGain = Math.max(0, Math.min(1, volume));
    gainNode.gain.setValueAtTime(startGain, t0);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t0 + 0.05);

    oscillator.connect(gainNode);
    gainNode.connect(destination || context.destination);

    oscillator.start(t0);
    oscillator.stop(t0 + 0.05);
  }

  function refreshBeats() {
    const projectBeats = projectStore.getBeats();
    const collected = [];

    if (Array.isArray(projectBeats)) {
      projectBeats.forEach((group) => {
        if (!group || !Array.isArray(group.data)) {
          return;
        }
        group.data.forEach((time, index) => {
          if (typeof time !== "number" || Number.isNaN(time)) {
            return;
          }
          collected.push({
            time,
            accent: index === 0,
          });
        });
      });
    }

    collected.sort((first, second) => first.time - second.time);
    beats = collected;
    scheduler.replaceEvents(beats);
  }

  function updateAndSetStartTime(timeSeconds) {
    refreshBeats();
    scheduler.setEvents(beats, timeSeconds);
  }

  /** Watch-loop step while the song plays: schedules the clicks of the next moments. */
  function currentPlaying(timeSeconds, rate = 1) {
    scheduler.tick(timeSeconds, rate);
  }

  function setVolume(value) {
    volume = typeof value === "number" ? Math.max(0, Math.min(1, value)) : volume;
  }

  /** Pause / seek: silences clicks already scheduled; the next step starts from the new position. */
  function stop(timeSeconds) {
    scheduler.seek(Number.isFinite(timeSeconds) ? timeSeconds : 0);
  }

  function dispose() {
    beats = [];
    scheduler.setEvents(beats, 0);
    disposeContext();
  }

  return {
    refreshBeats,
    updateAndSetStartTime,
    currentPlaying,
    setVolume,
    stop,
    dispose,
  };
}

