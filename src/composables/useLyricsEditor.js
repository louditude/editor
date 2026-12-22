import { reactive } from "vue";
import { projectStore } from "@/store/project";
import { hasWordTimes, isLineTimed, normalizeLyrics } from "@/services/LyricsService";

/**
 * The open lyrics panel, shared by the panel (LyricsPanel.vue) and the lyrics lane on the main screen
 * (LaneLyrics.vue): which track and line is picked, and the edits with their undo. Edits go straight to the project.
 * See docs/formats/lyrics.md § Editing.
 */
const UNDO_STEPS = 200;

export const lyricsEditor = reactive({
  open: false,
  trackIndex: 0,
  /** The picked line, -1 when none. */
  lineIndex: -1,
  /** One press per word instead of one per line. Stays for the next opening. */
  byWords: false,
  /** Song times of the presses the picked line has got so far; it gets its time with the last one. */
  taps: [],
  /** The timing key (or the button) is down. */
  pressed: false,
  /** The line the last press timed (Backspace takes it back), -1 once another one was picked. */
  lastTimed: -1,
  /** Steps that can be undone (the snapshots stay out of the reactive state). */
  undoCount: 0,
});

/** @type {{ before: string, after: string, trackIndex: number, lineIndex: number }[]} */
let undoSteps = [];

const snapshot = () => JSON.stringify(normalizeLyrics(projectStore.getLyrics()));

function forgetUndo() {
  undoSteps = [];
  lyricsEditor.undoCount = 0;
}

export function lyricsTrack() {
  return projectStore.getLyricsTracks()[lyricsEditor.trackIndex] || null;
}

/**
 * @param {number} [trackIndex]
 * @param {number} [lineIndex] - without one: the first line that waits for its time
 */
export function openLyrics(trackIndex, lineIndex) {
  const count = projectStore.getLyricsTracks().length;
  if (!lyricsEditor.open) forgetUndo();
  if (Number.isInteger(trackIndex)) lyricsEditor.trackIndex = trackIndex;
  lyricsEditor.trackIndex = Math.max(0, Math.min(lyricsEditor.trackIndex, count - 1));
  dropTaps();
  lyricsEditor.lastTimed = -1;
  lyricsEditor.lineIndex = Number.isInteger(lineIndex) ? lineIndex : firstWaitingLine();
  lyricsEditor.open = true;
}

export function closeLyrics() {
  dropTaps();
  Object.assign(lyricsEditor, { open: false, trackIndex: 0, lineIndex: -1, lastTimed: -1 });
  forgetUndo();
}

/** The presses so far count for nothing: the line keeps what it had. */
export function dropTaps() {
  lyricsEditor.pressed = false;
  if (lyricsEditor.taps.length) lyricsEditor.taps = [];
}

/** The first line without a time, or by words: without times of its words. */
export function firstWaitingLine() {
  const done = lyricsEditor.byWords ? hasWordTimes : isLineTimed;
  return (lyricsTrack()?.lines || []).findIndex((line) => !done(line));
}

/**
 * One undoable edit of the lyrics.
 * @param {(track: object|null, tracks: object[]) => void} change - gets the picked track and the list, edits in place
 */
export function editLyrics(change) {
  const { trackIndex, lineIndex } = lyricsEditor;
  const before = snapshot();
  const tracks = projectStore.getLyricsTracks();
  change(tracks[trackIndex] || null, tracks);
  // A track whose last line went is no track: neither the file nor the game knows an empty one.
  for (let i = tracks.length - 1; i >= 0; i--) {
    if (!tracks[i].lines.length) tracks.splice(i, 1);
  }
  lyricsEditor.trackIndex = Math.max(0, Math.min(lyricsEditor.trackIndex, tracks.length - 1));
  const after = snapshot();
  if (after === before) return;
  undoSteps.push({ before, after, trackIndex, lineIndex });
  if (undoSteps.length > UNDO_STEPS) undoSteps.shift();
  lyricsEditor.undoCount = undoSteps.length;
}

/** @returns {boolean} false when there was nothing to undo */
export function undoLyrics() {
  const step = undoSteps.pop();
  if (!step) return false;
  if (snapshot() !== step.after) {
    // Something else changed the lyrics since (a sync point, a trimmed end, a track that went): not ours to undo.
    forgetUndo();
    return false;
  }
  lyricsEditor.undoCount = undoSteps.length;
  dropTaps();
  projectStore.setLyrics(JSON.parse(step.before));
  lyricsEditor.trackIndex = step.trackIndex;
  lyricsEditor.lineIndex = step.lineIndex;
  return true;
}
