/**
 * Where a dragged sync point may land, and what a save reports about items before 0:00 (game T-355, 2026-11-20;
 * docs/flows/sync-points.md § Limits).
 *
 * - Two sync points stay `MIN_SYNC_POINT_GAP_SECONDS` apart. A point dropped on its neighbour squeezed every note,
 *   beat, lyric, light and preset switch between the two onto one time, and there is no undo; the imports' automatic
 *   sync (`src/services/fit-to-recording.js`) keeps the same gap.
 * - The first point (no neighbour before it) shifts everything before it: dragged left, it stops where the earliest
 *   note or score-timed lyric reaches 0:00 (owner, 2026-11-20). The beat grid does not hold it: empty lead-in bars of
 *   the score may go before 0:00 (owner, 2026-11-20); the game counts in to the
 *   first bar that starts at 0:00 or holds a note and leaves the bars before it out. Items already before 0:00 from
 *   older edits are not squeezed or moved; the save counts the notes and syllables among them (`beforeZeroWarnings`).
 *
 * Relative and dependency-free: tests/sync-point-limits.js runs it in plain Node.
 */
import { t } from "../i18n/t.js";

/** The closest two sync points come (seconds): 50 ms, a few pixels at the usual zoom, far below a beat. */
export const MIN_SYNC_POINT_GAP_SECONDS = 0.05;

/** A time this little before 0:00 still counts as 0:00 (rounding; the manifest keeps milliseconds). */
export const BEFORE_ZERO_TOLERANCE_SECONDS = 0.001;

/** The lyrics tracks a sync point moves (LyricsService LYRICS_TIMING_SCORE; audio-timed lyrics stay put). */
const SCORE_TIMING = "score";

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function forEachNoteTime(instruments, visit) {
  (instruments || []).forEach((instrument) => {
    (instrument?.notes || []).forEach((group) => {
      const groupTime = finite(group?.time);
      const notes = group?.g || [];
      notes.forEach((note) => visit(finite(note?.time) ?? groupTime, "note"));
      // A group without notes (a bar stop, a section mark) moves too, but is not a note to count.
      if (groupTime !== null) visit(groupTime, notes.length ? "group" : "empty group");
    });
  });
}

function forEachBeatTime(beats, visit) {
  (beats || []).forEach((bar) => (Array.isArray(bar?.data) ? bar.data : []).forEach((time) => visit(finite(time))));
}

function forEachSyllableTime(lyrics, visit, { scoreTimedOnly = false } = {}) {
  (lyrics?.tracks || []).forEach((track) => {
    if (scoreTimedOnly && track?.timing !== SCORE_TIMING) return;
    (track?.lines || []).forEach((line) => (line?.syllables || []).forEach((syllable) => {
      // A line nobody timed yet has no place in the song.
      if (syllable?.time != null) visit(finite(syllable.time));
    }));
  });
}

/**
 * The earliest time that holds a drag of the first sync point: notes and the groups that hold them, score-timed lyric
 * syllables. Beats and empty groups (bar stops, section marks) move along but do not hold it: the score's empty
 * lead-in bars may go before 0:00. Items already before 0:00 are left out (they would block every drag to the left;
 * the save reports them).
 *
 * @param {{ instruments?: object[], lyrics?: { tracks: object[] } }} song - `beats` may be there; it is not read
 * @returns {number|null} null when there is nothing
 */
export function earliestMovedTime({ instruments, lyrics } = {}) {
  let earliest = null;
  const visit = (time, kind) => {
    if (kind === "empty group" || time === null || time < -BEFORE_ZERO_TOLERANCE_SECONDS) return;
    earliest = earliest === null ? time : Math.min(earliest, time);
  };
  forEachNoteTime(instruments, visit);
  forEachSyllableTime(lyrics, visit, { scoreTimedOnly: true });
  return earliest === null ? null : Math.max(0, earliest);
}

/**
 * Where a dropped sync point lands. Past a neighbour the drop is refused (the point goes back); closer than `gap` to
 * one it stops `gap` away; the first point dragged left stops where `earliest` reaches 0:00. A point already closer
 * than allowed (an older project) never moves the wrong way: it stays where it was.
 *
 * @param {number} dropped - the time the point was dropped at
 * @param {object} around
 * @param {number} around.oldStart - where it was
 * @param {number|null} [around.left] - the neighbour point before it; null for the first point
 * @param {number|null} [around.right] - the neighbour point after it; null for the last point
 * @param {number|null} [around.earliest] - earliestMovedTime(); only the first point uses it
 * @param {number} [around.gap]
 * @returns {{ time: number, refused: boolean, stop: null | "gap" | "zero" }} `stop`: why it did not land where dropped
 */
export function syncPointDrop(dropped, { oldStart, left = null, right = null, earliest = null, gap = MIN_SYNC_POINT_GAP_SECONDS }) {
  if ((left !== null && dropped < left) || (right !== null && dropped > right)) {
    return { time: oldStart, refused: true, stop: null };
  }
  const time = Math.max(0, dropped);
  if (time < oldStart) {
    let floor = 0;
    let stop = null;
    if (left !== null) {
      floor = left + gap;
      stop = "gap";
    } else if (earliest !== null && earliest < oldStart) {
      // Everything before the first point shifts with it, the earliest item by (time - oldStart).
      floor = oldStart - Math.max(0, earliest);
      stop = "zero";
    }
    floor = Math.min(floor, oldStart);
    return time < floor ? { time: floor, refused: false, stop } : { time, refused: false, stop: null };
  }
  if (time > oldStart && right !== null) {
    const ceiling = Math.max(right - gap, oldStart);
    return time > ceiling ? { time: ceiling, refused: false, stop: "gap" } : { time, refused: false, stop: null };
  }
  return { time, refused: false, stop: null };
}

/**
 * Notes, beats and lyric syllables (any timing) before 0:00. `total` counts the notes and syllables only, which the
 * game would play before the audio starts; beats before 0:00 are the score's empty lead-in bars, which are allowed
 * (the game leaves those bars out), so they are counted but not warned about.
 *
 * @param {{ instruments?: object[], beats?: Array<{ data: number[] }>, lyrics?: { tracks: object[] } }} song
 * @returns {{ notes: number, beats: number, syllables: number, total: number }}
 */
export function itemsBeforeZero({ instruments, beats, lyrics } = {}) {
  const counts = { notes: 0, beats: 0, syllables: 0, total: 0 };
  const before = (time) => time !== null && time < -BEFORE_ZERO_TOLERANCE_SECONDS;
  forEachNoteTime(instruments, (time, kind) => {
    if (kind === "note" && before(time)) counts.notes++;
  });
  forEachBeatTime(beats, (time) => {
    if (before(time)) counts.beats++;
  });
  forEachSyllableTime(lyrics, (time) => {
    if (before(time)) counts.syllables++;
  });
  counts.total = counts.notes + counts.syllables;
  return counts;
}

/** English for plain Node (the tests), where `t` returns the key; the editor shows songInfo.lengthWarnings.beforeStart. */
function englishBeforeStart(count) {
  return count === 1
    ? `${count} note or lyric syllable is before 0:00, where the audio starts. Drag the first sync point right to bring it back.`
    : `${count} notes or lyric syllables are before 0:00, where the audio starts. Drag the first sync point right to bring them back.`;
}

/**
 * What a save reports (the save still goes on): one line when anything is before 0:00.
 *
 * @param {{ total: number }} counts - itemsBeforeZero()
 * @returns {string[]}
 */
export function beforeZeroWarnings(counts) {
  const count = counts?.total || 0;
  if (!count) return [];
  const key = "songInfo.lengthWarnings.beforeStart";
  const text = t(key, { count }, count);
  return [text === key ? englishBeforeStart(count) : text];
}
