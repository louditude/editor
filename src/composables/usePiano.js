// The selected part's preview: its notes sound with the song. The notes become sounds in playback/notePhrases.js,
// playback/noteVoices.js plays them, utils/playbackScheduler.js puts them on the song's own clock.

import { projectStore } from "@/store/project";
import { INSTRUMENT_TYPE } from "@/constants/instrumentTypes";
import { buildPreviewSounds } from "@/playback/notePhrases";
import { createNoteVoices } from "@/playback/noteVoices";
import { songPlayer } from "@/playback/songPlayer";
import { createSongScheduler, passedIndex } from "@/utils/playbackScheduler";

/** Next to a mastered song, one note alone. */
const PREVIEW_LEVEL = 0.9;
/** Rendered before Play. */
const PREPARE_SECONDS = 0.4;

export function createPianoService() {
  const voices = createNoteVoices();
  let referenceHz = 440;
  /** Every stop of the sheet's cursor, in song order: the note groups and the bars that start on a rest. */
  let cursorStops = [];
  /** @type {import('@/playback/notePhrases').PreviewSound[]} */
  let sounds = [];
  const scheduler = createSongScheduler({
    player: songPlayer,
    play: (context, destination, sound, when, offset, rate) => voices.play(context, destination, sound, when, offset, referenceHz, rate),
  });
  scheduler.setVolume(PREVIEW_LEVEL);

  /** Reads the active part again: another part, or its notes moved (sync points). */
  function updateNotes() {
    const instrumentId = projectStore.getActiveInstrumentId();
    const instrument = instrumentId > -1 ? projectStore.getInstruments()[instrumentId] : null;
    const groups = Array.isArray(instrument?.notes) ? instrument.notes : [];
    referenceHz = Number.isFinite(instrument?.hz) && instrument.hz > 0 ? instrument.hz : 440;
    cursorStops = groups
      .filter((group) => group?.cursorOnly || group?.g?.length)
      .map((group) => ({
        time: group.time,
        originalTime: group.originalTime ?? group.time,
        height: group.height,
        left: group.left,
        top: group.top,
      }));
    sounds = buildPreviewSounds(groups.flatMap((group) => (Array.isArray(group?.g) ? group.g : [])), {
      bass: instrument?.type === INSTRUMENT_TYPE.BASS,
      hz: referenceHz,
    });
    scheduler.setEvents(sounds);
  }

  /** The first moments from `time` rendered, so Play starts with them. */
  function prepare(time) {
    const context = songPlayer.context();
    for (const sound of sounds) {
      if (sound.time > time + PREPARE_SECONDS) break;
      if ((sound.end ?? sound.time) >= time) voices.prepare(context, sound, referenceHz);
    }
  }

  /** The cursor's stop at a song time; null before the first. */
  function getCursorPosition(time) {
    return cursorStops[passedIndex(cursorStops, time)] || null;
  }

  function dispose() {
    scheduler.silence();
    cursorStops = [];
    sounds = [];
    scheduler.setEvents(sounds);
    voices.clear();
  }

  return {
    updateNotes,
    prepare,
    /** Watch-loop step: schedules the notes of the next moments. */
    tick: scheduler.tick,
    /** Pause / seek: silences what is scheduled. */
    silence: scheduler.silence,
    setVolume: (value) => scheduler.setVolume(value * PREVIEW_LEVEL),
    getCursorPosition,
    dispose,
  };
}
