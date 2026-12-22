/**
 * Plays the sounds of a part's preview (notePhrases.js) on Web Audio: strings and piano notes as rendered samples,
 * drum hits with the synthesized kit.
 */

import { playDrumHit } from "@/utils/drumVoice";
import { renderPiano } from "./pianoVoice";
import { renderString, STRING_RELEASE_SECONDS } from "./stringVoice";

/** Rendered notes kept: about two and a half minutes of sound (28 MB). A riff that comes back is not rendered again. */
const KEPT_SAMPLES = 150 * 48000;
/** A piano note is rendered in one of these lengths, so one render serves every note of its key. */
const PIANO_SECONDS = [0.5, 1, 2, 4, 8, 16];
/** The damper falls on the piano's strings. */
const DAMPER_SECONDS = 0.05;
/** Starting in the middle of a sound. */
const FADE_IN_SECONDS = 0.004;

/** @typedef {import('./notePhrases.js').PreviewSound} PreviewSound */

export function createNoteVoices() {
  /** The last used at the end. @type {Map<string, AudioBuffer>} */
  const rendered = new Map();
  let keptSamples = 0;

  function samplesOf(context, key, render) {
    let buffer = rendered.get(key);
    if (buffer) {
      rendered.delete(key);
      rendered.set(key, buffer);
      return buffer;
    }
    const samples = render(context.sampleRate);
    buffer = context.createBuffer(1, samples.length, context.sampleRate);
    buffer.copyToChannel(samples, 0);
    rendered.set(key, buffer);
    keptSamples += buffer.length;
    for (const [old, entry] of rendered) {
      if (keptSamples <= KEPT_SAMPLES || old === key) break;
      rendered.delete(old);
      keptSamples -= entry.length;
    }
    return buffer;
  }

  /** @param {BaseAudioContext} context @param {PreviewSound} sound @param {number} hz - A4 */
  function render(context, sound, hz) {
    if (sound.voice === "string") {
      return samplesOf(context, JSON.stringify(sound.phrase), (rate) => renderString(sound.phrase, rate));
    }
    const needed = sound.end - sound.time + DAMPER_SECONDS * 4;
    const seconds = PIANO_SECONDS.find((length) => length >= needed) || PIANO_SECONDS[PIANO_SECONDS.length - 1];
    return samplesOf(context, `piano ${sound.midi} ${seconds} ${hz}`, (rate) => renderPiano(sound.midi, seconds, rate, hz));
  }

  return {
    /** Renders ahead of its time, so Play does not wait for it. */
    prepare(context, sound, hz) {
      if (sound.voice !== "drum") render(context, sound, hz);
    },

    /**
     * @param {BaseAudioContext} context
     * @param {AudioNode} destination
     * @param {PreviewSound} sound
     * @param {number} when - context time
     * @param {number} offset - seconds into the sound
     * @param {number} hz - A4
     * @param {number} [rate] - the song's speed: the note gets longer and lower with it, so it stays in tune
     */
    play(context, destination, sound, when, offset, hz, rate = 1) {
      if (sound.voice === "drum") {
        playDrumHit(context, destination, sound.hit, 1, when);
        return;
      }
      const source = context.createBufferSource();
      source.buffer = render(context, sound, hz);
      if (rate !== 1) source.playbackRate.value = rate;
      const gain = context.createGain();
      const level = sound.gain ?? 1;
      gain.gain.setValueAtTime(offset > 0 ? 0 : level, when);
      if (offset > 0) gain.gain.linearRampToValueAtTime(level, when + FADE_IN_SECONDS);
      const rest = (sound.end - sound.time - offset) / rate;
      source.connect(gain);
      gain.connect(destination);
      source.start(when, offset);
      if (sound.voice === "piano") {
        gain.gain.setTargetAtTime(0, when + Math.max(FADE_IN_SECONDS, rest), DAMPER_SECONDS / 2);
        source.stop(when + rest + DAMPER_SECONDS * 4);
      } else {
        source.stop(when + rest + STRING_RELEASE_SECONDS);
      }
    },

    clear() {
      rendered.clear();
      keptSamples = 0;
    },
  };
}
