/**
 * Chord names onto note groups (`chordName` in notesN.json). Plain ESM.
 *
 * A chord name sits on a beat of the score, which may be a rest or a held note; the game shows it on a
 * note group. Each name goes to the first group that starts at or after it and before the next name; a
 * name over which nothing new is played is dropped. See docs/formats/notes-json.md.
 */

/** Groups closer than this count as the same time (merged parts use 2 ms). */
const SAME_TIME = 0.003;

/**
 * @param {Array<object>} groups - note groups sorted by time (`time`, or `originalTime` when `useOriginal`)
 * @param {Array<{ time: number, name: string, detected?: boolean, bar?: number }>} marks
 * @param {{ useOriginal?: boolean }} [options]
 * @returns {number} names attached
 */
export function attachChordNames(groups, marks, { useOriginal = false } = {}) {
  if (!Array.isArray(groups)) return 0;
  const timeOf = (group) => Number(useOriginal ? group.originalTime ?? group.time : group.time);
  for (const group of groups) {
    if (!group) continue;
    delete group.chordName;
    delete group.chordDetected;
  }
  const sorted = (Array.isArray(marks) ? marks : [])
    .filter((mark) => mark && mark.name && Number.isFinite(Number(mark.time)))
    .sort((a, b) => a.time - b.time);

  let attached = 0;
  let index = 0;
  let lastName = null;
  let lastBar = null;
  sorted.forEach((mark, i) => {
    const next = i + 1 < sorted.length ? sorted[i + 1].time : Infinity;
    while (index < groups.length && (groups[index]?.cursorOnly || timeOf(groups[index]) < mark.time - SAME_TIME)) {
      index++;
    }
    const group = groups[index];
    if (!group || timeOf(group) >= next - SAME_TIME || group.chordName) return;
    // A name repeated in the same bar is left out (the tab marks every strum of one chord).
    if (mark.name === lastName && mark.bar !== undefined && mark.bar === lastBar) return;
    group.chordName = mark.name;
    if (mark.detected) group.chordDetected = true;
    lastName = mark.name;
    lastBar = mark.bar;
    attached++;
  });
  return attached;
}
