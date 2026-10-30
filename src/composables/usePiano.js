// Simple piano playback helper with managed AudioContext lifecycle.
// Drum hits (notes with a `piece`) play a synthesized kit instead (utils/drumVoice.js).
// While the song plays, notes are scheduled ahead in time with it (utils/playbackScheduler.js).

import { projectStore } from "@/store/project";
import { playDrumHit } from "@/utils/drumVoice";
import { createSongScheduler } from "@/utils/playbackScheduler";
import {
  buildPitchAutomation,
  prepareNotesForPlayback,
} from "@/utils/pitch-automation";

const AudioContextClass = window.AudioContext || window.webkitAudioContext;

export function createPianoService() {
  let audioContext = null;
  let volume = 1;
  let referenceHz = 440;
  let notes = [];
  const scheduler = createSongScheduler({
    getContext: ensureContext,
    play: (context, destination, note, when) => playNote(note, { destination, when }),
    audible: (note) => !note.isCursorOnly && Number.isFinite(note.midi),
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

  function midiToFrequency(midiNote) {
    return referenceHz * Math.pow(2, (midiNote - 69) / 12);
  }

  function playNote(note, { destination, when } = {}) {
    const context = ensureContext();
    const output = destination || context.destination;
    if (note.piece) {
      playDrumHit(context, output, note, volume, when ?? context.currentTime);
      return;
    }
    const duration = Math.max(note.duration || 0.01, 0.01);
    const keyframes = buildPitchAutomation(note, notes);
    const oscillator = context.createOscillator();
    const gainNode = context.createGain();
    const t0 = when ?? context.currentTime;

    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(midiToFrequency(keyframes[0].midi), t0);
    for (let i = 1; i < keyframes.length; i++) {
      const rampTime = t0 + keyframes[i].position * duration;
      oscillator.frequency.linearRampToValueAtTime(midiToFrequency(keyframes[i].midi), rampTime);
    }

    gainNode.gain.setValueAtTime(volume * 0.5, t0);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t0 + duration);

    oscillator.connect(gainNode);
    gainNode.connect(output);

    oscillator.start(t0);
    oscillator.stop(t0 + duration);
  }

  function play(midiNote, duration = 1) {
    playNote({ midi: midiNote, duration });
  }

  function updateNotes() {
    const instrumentId = projectStore.getActiveInstrumentId();
    const instruments = projectStore.getInstruments();
    const instrument = instrumentId > -1 ? instruments[instrumentId] : null;
    referenceHz = Number.isFinite(instrument?.hz) && instrument.hz > 0 ? instrument.hz : 440;

    const collected = [];
    if (instrument && Array.isArray(instrument.notes)) {
      instrument.notes.forEach((noteGroup) => {
        if (noteGroup?.cursorOnly) {
          collected.push({
            time: noteGroup.time,
            originalTime: noteGroup.originalTime ?? noteGroup.time,
            duration: noteGroup.duration ?? 0,
            height: noteGroup.height,
            left: noteGroup.left,
            top: noteGroup.top,
            isCursorOnly: true,
          });
          return;
        }

        if (!Array.isArray(noteGroup?.g)) {
          return;
        }

        noteGroup.g.forEach((note) => {
          const enriched = {
            ...note,
            height: noteGroup.height,
            left: noteGroup.left,
            top: noteGroup.top,
            isCursorOnly: false,
          };
          collected.push(enriched);
        });
      });
    }

    prepareNotesForPlayback(collected);
    notes = collected;
  }

  function updateAndSetStartTime(time) {
    updateNotes();
    // In song order already: the groups are sorted by time.
    scheduler.setEvents(notes, time);
  }

  /** Watch-loop step while the song plays: schedules the notes of the next moments. */
  function currentPlaying(time, rate = 1) {
    scheduler.tick(time, rate);
  }

  /** Pause / seek: silences notes already scheduled; the next step starts from the new position. */
  function stop(time) {
    scheduler.seek(Number.isFinite(time) ? time : 0);
  }

  function getCursorPosition() {
    const index = scheduler.passedIndex();
    if (index >= 0 && notes[index]) {
      return notes[index];
    }
    return null;
  }

  function setVolume(value) {
    volume = value;
  }

  function dispose() {
    notes = [];
    scheduler.setEvents(notes, 0);
    disposeContext();
  }

  return {
    play,
    updateNotes,
    updateAndSetStartTime,
    currentPlaying,
    stop,
    getCursorPosition,
    setVolume,
    dispose,
  };
}
