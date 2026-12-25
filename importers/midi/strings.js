/**
 * String/fret assignment for guitar and bass parts from MIDI pitches.
 *
 * Given a standard or custom tuning (open strings as MIDI notes, lowest first) and notes with MIDI keys,
 * assigns each note to a string and fret. For chords, minimises hand stretch.
 */

/** Standard tunings as MIDI note numbers, lowest string first. */
export const TUNINGS = {
  guitar: [40, 45, 50, 55, 59, 64],
  bass: [28, 33, 38, 43],
  bass5: [23, 28, 33, 38, 43],
  guitar7: [35, 40, 45, 50, 55, 59, 64],
};

const MAX_FRET = 24;

/** All (string, fret) options for a MIDI key on a tuning. String 1 = lowest. */
function candidates(midi, tuning) {
  const out = [];
  for (let s = 0; s < tuning.length; s++) {
    const fret = midi - tuning[s];
    if (fret >= 0 && fret <= MAX_FRET) out.push({ string: s + 1, fret });
  }
  return out;
}

/**
 * Assigns string and fret to every note. Notes at the same tick form a chord and are assigned together
 * to minimise hand stretch. Notes outside the tuning's range are dropped.
 *
 * @param {Array<{ tick: number, end: number, key: number }>} notes — sorted by tick
 * @param {number[]} tuning — open string MIDI notes, lowest first
 * @returns {Array<{ tick: number, end: number, string: number, fret: number, midi: number }>}
 */
export function assignStrings(notes, tuning) {
  const out = [];
  let i = 0;
  while (i < notes.length) {
    let j = i;
    while (j < notes.length && notes[j].tick === notes[i].tick) j++;
    const chord = notes.slice(i, j);
    i = j;
    if (chord.length === 1) {
      const options = candidates(chord[0].key, tuning);
      if (!options.length) continue;
      const pick = options.reduce((a, b) => (a.fret <= b.fret ? a : b));
      out.push({ tick: chord[0].tick, end: chord[0].end, ...pick, midi: chord[0].key });
    } else {
      const assigned = assignChord(chord, tuning);
      if (assigned) out.push(...assigned);
    }
  }
  return out;
}

function assignChord(chord, tuning) {
  const perNote = chord.map((note) => candidates(note.key, tuning));
  if (perNote.some((c) => !c.length)) return null;
  let best = null;
  let bestCost = Infinity;
  search([], perNote, 0);
  return best;

  function search(picked, remaining, depth) {
    if (depth === remaining.length) {
      const strings = new Set(picked.map((p) => p.string));
      if (strings.size < picked.length) return;
      const frets = picked.map((p) => p.fret).filter((f) => f > 0);
      const stretch = frets.length ? Math.max(...frets) - Math.min(...frets) : 0;
      const totalFret = frets.reduce((s, f) => s + f, 0);
      const cost = stretch * 100 + totalFret;
      if (cost < bestCost) {
        bestCost = cost;
        best = picked.map((p, idx) => ({ tick: chord[idx].tick, end: chord[idx].end, ...p, midi: chord[idx].key }));
      }
      return;
    }
    for (const option of remaining[depth]) {
      picked.push(option);
      search(picked, remaining, depth + 1);
      picked.pop();
    }
  }
}

/**
 * Suggests a tuning for the notes: standard, or drop if the lowest note demands it.
 * @returns {{ tuning: number[], name: string }}
 */
export function suggestTuning(notes, type) {
  const base = type === "bass" ? TUNINGS.bass : TUNINGS.guitar;
  if (!notes.length) return { tuning: base, name: type === "bass" ? "Bass standard" : "Guitar standard" };
  const lowest = Math.min(...notes.map((n) => n.key));
  if (lowest >= base[0]) return { tuning: base, name: type === "bass" ? "Bass standard" : "Guitar standard" };
  const drop = base.map((s, i) => (i === 0 ? s - (base[0] - lowest) : s));
  const semitones = base[0] - lowest;
  const name = semitones === 2 ? `Drop ${type === "bass" ? "C" : "D"}` : `${semitones} down`;
  return { tuning: drop, name };
}
