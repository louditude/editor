/**
 * Merges the note groups of several score tracks into one part's timeline —
 * e.g. a piano written as separate left-hand and right-hand tracks, played as a
 * single part.
 *
 * Groups sitting at (practically) the same time become one group, so a chord
 * split across both hands stays a single strum for the game.
 *
 * Source-neutral: used by the editor import (ScoreService) and the Songsterr
 * CLI alike.
 */

/** Two note groups closer than this are treated as the same strum/hit. */
export const MERGE_EPSILON_SECONDS = 0.002;

/**
 * @param {Array<Array<object>>} noteLists - one ScoreDataExtractor notes array per track
 * @returns {Array<object>}
 */
export function mergeNoteGroups(noteLists) {
  const lists = noteLists.filter((list) => Array.isArray(list) && list.length);
  if (lists.length === 0) return [];
  if (lists.length === 1) return lists[0];

  const all = lists
    .flat()
    .slice()
    .sort((a, b) => Number(a.time) - Number(b.time));

  const merged = [];
  for (const group of all) {
    const previous = merged[merged.length - 1];
    if (previous && Math.abs(Number(group.time) - Number(previous.time)) <= MERGE_EPSILON_SECONDS) {
      // A bar-start stop of a resting track holds no notes: it must not take over the other track's
      // (a group keeping `cursorOnly` is skipped by the editor's playback, the difficulty and the chord names).
      if (group.cursorOnly && !previous.cursorOnly) {
        previous.section = previous.section || group.section;
        continue;
      }
      if (previous.cursorOnly && !group.cursorOnly) {
        merged[merged.length - 1] = {
          ...group,
          g: [...(group.g ?? [])],
          ...(previous.section && !group.section ? { section: previous.section } : {}),
        };
        continue;
      }
      previous.g = [...(previous.g ?? []), ...(group.g ?? [])];
      previous.section = previous.section || group.section;
      if (!previous.chordName && group.chordName) {
        previous.chordName = group.chordName;
        if (group.chordDetected) previous.chordDetected = true;
      }
      previous.weight = Math.max(Number(previous.weight) || 0, Number(group.weight) || 0);
      continue;
    }
    merged.push({ ...group, g: [...(group.g ?? [])] });
  }

  return merged;
}
