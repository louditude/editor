// The metronome: a click on every beat of the project, on the song's own clock (utils/playbackScheduler.js).

import { projectStore } from "@/store/project";
import { songPlayer } from "@/playback/songPlayer";
import { createSongScheduler } from "@/utils/playbackScheduler";

const CLICK_SECONDS = 0.05;

function playClick(context, destination, beat, when) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "square";
  oscillator.frequency.setValueAtTime(beat.accent ? 1600 : 1200, when);
  gain.gain.setValueAtTime(1, when);
  gain.gain.exponentialRampToValueAtTime(0.001, when + CLICK_SECONDS);
  oscillator.connect(gain);
  gain.connect(destination);
  oscillator.start(when);
  oscillator.stop(when + CLICK_SECONDS);
}

export function createMetronomeService() {
  const scheduler = createSongScheduler({ player: songPlayer, play: playClick });
  scheduler.setVolume(0.6);

  /** Reads the beat grid again (another project, a sync point moved). */
  function refreshBeats() {
    const beats = [];
    (projectStore.getBeats() || []).forEach((bar) => {
      if (!Array.isArray(bar?.data)) return;
      bar.data.forEach((time, index) => {
        if (typeof time === "number" && !Number.isNaN(time)) beats.push({ time, accent: index === 0 });
      });
    });
    beats.sort((first, second) => first.time - second.time);
    scheduler.setEvents(beats);
  }

  return {
    refreshBeats,
    /** Watch-loop step: schedules the clicks of the next moments. */
    tick: scheduler.tick,
    /** Pause / seek: silences what is scheduled. */
    silence: scheduler.silence,
    setVolume: scheduler.setVolume,
    dispose() {
      scheduler.silence();
      scheduler.setEvents([]);
    },
  };
}
