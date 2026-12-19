/**
 * The question after an import that found chords from the notes: "show them to players?"
 * (ChordsFound.vue, mounted once in App.vue). Imports hand their chord pass summary here.
 */
import { reactive, watch } from 'vue';

export const chordQuestion = reactive({ visible: false, summary: null });

/**
 * Asks only when the chord pass found chords (names people wrote are never in question).
 * @returns {Promise<void>} once the question is answered, at once when there is none
 */
export function askAboutFoundChords(summary) {
  if (!summary || !(summary.detected > 0)) return Promise.resolve();
  chordQuestion.summary = summary;
  chordQuestion.visible = true;
  return new Promise((resolve) => {
    const stop = watch(() => chordQuestion.visible, (visible) => {
      if (visible) return;
      stop();
      resolve();
    });
  });
}
