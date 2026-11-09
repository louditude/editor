/**
 * The chord one held shape spells: the notes struck together on a beat the tab marks as a chord but
 * names in no way we read (Rocksmith's unnamed chord templates, an unknown spelling). Plain ESM.
 * See docs/reference/chord-names.md, "Shapes without a name".
 */
import { QUALITIES } from './chordDetect.js';
import { mod12 } from './chordSymbols.js';

/**
 * Qualities a shape may spell: the detector's, plus the fuller chords a hand can hold (the detector
 * sees one beat window, a shape is exact). Suffixes parse back to the same intervals
 * (qualityIntervals), tests/chord-names.js checks it.
 */
export const SHAPE_QUALITIES = Object.freeze([
  ...QUALITIES.filter((q) => q.iv.length > 2).map((q) => ({ suffix: q.suffix, iv: q.iv })),
  { suffix: 'm(maj7)', iv: [0, 3, 7, 11] },
  { suffix: '7b5', iv: [0, 4, 6, 10] },
  { suffix: '7#5', iv: [0, 4, 8, 10] },
  { suffix: 'add11', iv: [0, 4, 5, 7] },
  { suffix: 'madd11', iv: [0, 3, 5, 7] },
  { suffix: '9', iv: [0, 2, 4, 7, 10] },
  { suffix: 'm9', iv: [0, 2, 3, 7, 10] },
  { suffix: 'maj9', iv: [0, 2, 4, 7, 11] },
  { suffix: '7b9', iv: [0, 1, 4, 7, 10] },
  { suffix: '7#9', iv: [0, 3, 4, 7, 10] },
  { suffix: '69', iv: [0, 2, 4, 7, 9] },
  { suffix: 'maj7#11', iv: [0, 4, 6, 7, 11] },
]);

/** A seventh chord still reads without its fifth (C E Bb is C7); a triad, a sixth or an add chord does not. */
const hasSeventh = (quality) => quality.iv.includes(10) || quality.iv.includes(11);

/**
 * Chord of a shape, or null when the notes do not spell one.
 *
 * - Two pitch classes a fifth apart: a power chord, `G5` with the root lowest, `G5/D` with the fifth
 *   below (Rocksmith names these "G5" too). Any other two notes (a third, a sixth) belong to several
 *   chords: null.
 * - Three or more: the quality whose tones hold every note; a seventh chord may leave out its fifth.
 *   Fewer missing tones win, then the lowest note as the root, then the simpler chord. The lowest
 *   note other than the root becomes the bass (`C/E`).
 *
 * Measured on Rocksmith's own names (1,204 packs, 42,251 named shapes of guitar parts): see
 * docs/reference/chord-names.md, "Shapes without a name".
 *
 * @param {number[]} pitches - MIDI pitches in concert pitch
 * @returns {{ root: number, bass: number, intervals: number[], suffix: string }|null}
 */
export function chordFromPitches(pitches) {
  const list = (pitches || []).map(Number).filter(Number.isFinite);
  if (!list.length) return null;
  const pcs = new Set(list.map(mod12));
  const lowest = mod12(Math.min(...list));
  if (pcs.size < 2) return null;
  if (pcs.size === 2) {
    const other = [...pcs].find((pc) => pc !== lowest);
    const interval = mod12(other - lowest);
    if (interval === 7) return { root: lowest, bass: lowest, intervals: [0, 7], suffix: '5' };
    if (interval === 5) return { root: other, bass: lowest, intervals: [0, 7], suffix: '5' };
    return null;
  }
  let best = null;
  SHAPE_QUALITIES.forEach((quality, order) => {
    for (const root of pcs) {
      const tones = new Set(quality.iv.map((i) => mod12(root + i)));
      if ([...pcs].some((pc) => !tones.has(pc))) continue;
      const missing = quality.iv.filter((i) => !pcs.has(mod12(root + i)));
      if (missing.some((i) => i !== 7) || (missing.length && !hasSeventh(quality))) continue;
      const score = missing.length * 10 + (root === lowest ? 0 : 1) + quality.iv.length * 0.1 + order * 0.001;
      if (!best || score < best.score) best = { score, root, quality };
    }
  });
  if (!best) return null;
  return { root: best.root, bass: lowest, intervals: best.quality.iv.slice(), suffix: best.quality.suffix };
}
