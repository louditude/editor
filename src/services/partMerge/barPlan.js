/**
 * Several guitar (or bass) tracks as one part, bar by bar (game T-311, ADR 0086).
 *
 * A score often spreads one player's job over several tracks: the riff on one, the solo or the intro on another. One
 * player can play one of them at a time, so a merged part takes each bar whole from one track: the first track of the
 * part wins a bar two tracks play differently (the author can pick another, per conflict), the others fill the bars
 * where it rests. Comparing, suggesting and planning all work on bars, whatever the file: a track is given as
 * `{ partId, kind, tuning, capo, bars }`, each bar `{ played, held, key, section }` (barKey() makes `key`).
 * Piano hands and split drum kits are never merged here: their tracks do sound together (mergeNoteGroups).
 *
 * Plain ESM, no DOM and no store imports: used by the importers, the renderer and the tools.
 */

/** Track kinds one player plays one track of at a time. */
const KINDS_MERGED_BY_BARS = new Set(['guitar', 'bass']);

/** A track keeping less than this share of its bars is mostly thrown away by the merge: warn. */
const WARN_BELOW_KEPT_SHARE = 0.5;

/** "Almost fit" suggestions: the bars to pick may be at most this share of the bars the group plays (owner 2026-12-21). */
export const NEAR_FIT_CONFLICT_SHARE = 0.1;

/** @param {string} kind - 'guitar' | 'bass' | 'piano' | 'drums' | … */
export function mergesByBars(kind) {
  return KINDS_MERGED_BY_BARS.has(kind);
}

function hashText(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return hash >>> 0;
}

/**
 * A bar's key: equal when two tracks strike the same pitches at the same places.
 *
 * @param {Map<number, string[]>} struck - place in the bar -> pitches struck there
 * @returns {number} 0 for a bar without struck notes
 */
export function barKey(struck) {
  if (!struck.size) return 0;
  const content = [...struck.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([place, pitches]) => `${place}=${[...pitches].sort().join(',')}`)
    .join('|');
  return hashText(content);
}

/** Section name per bar, from the first track that names one there. */
function sectionsByBar(tracks, barCount) {
  return Array.from({ length: barCount }, (_, bar) => {
    for (const track of tracks) {
      const section = track.bars[bar]?.section;
      if (section) return section;
    }
    return '';
  });
}

function sameIds(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * The bars where the tracks play different things, as ranges: one range per run of bars with the same tracks, cut
 * at section names, so a choice can be made per section. `startBar` identifies a range (`choices`).
 */
function contestedRanges(tracks, barCount, sections) {
  const ranges = [];
  let currentSection = '';

  for (let bar = 0; bar < barCount; bar++) {
    if (sections[bar]) currentSection = sections[bar];

    const players = tracks.filter((track) => track.bars[bar]?.played);
    if (new Set(players.map((track) => track.bars[bar].key)).size < 2) continue;

    const partIds = players.map((track) => track.partId);
    const last = ranges[ranges.length - 1];
    if (last && last.endBar === bar - 1 && sameIds(last.partIds, partIds) && !sections[bar]) {
      last.endBar = bar;
    } else {
      ranges.push({ startBar: bar, endBar: bar, partIds, section: currentSection });
    }
  }

  return ranges;
}

/**
 * Which track each bar comes from.
 *
 * @param {Array<{ partId: number, bars: Array<object> }>} tracks - first = wins by default
 * @param {Record<number, number>} [choices] - conflict range `startBar` -> the partId that plays it
 * @returns {{ barCount: number, sources: Array<number|null>, conflicts: Array<{ startBar: number, endBar: number,
 *   partIds: number[], section: string, winner: number }>, conflictBars: number,
 *   stats: Record<number, { played: number, kept: number }> }} `sources[bar]`: a partId, or null for a rest bar
 */
export function planBarMerge(tracks, choices = {}) {
  const barCount = Math.max(0, ...tracks.map((track) => track.bars.length));
  const sections = sectionsByBar(tracks, barCount);

  const conflicts = contestedRanges(tracks, barCount, sections).map((range) => ({
    ...range,
    winner: range.partIds.includes(Number(choices[range.startBar])) ? Number(choices[range.startBar]) : range.partIds[0],
  }));
  const winnerOfBar = new Map();
  for (const conflict of conflicts) {
    for (let bar = conflict.startBar; bar <= conflict.endBar; bar++) winnerOfBar.set(bar, conflict.winner);
  }

  const trackById = new Map(tracks.map((track) => [track.partId, track]));
  const sources = [];
  // The track playing so far: a bar several tracks play alike stays with it, so the tone does not flip.
  let current = null;

  for (let bar = 0; bar < barCount; bar++) {
    const players = tracks.filter((track) => track.bars[bar]?.played);
    let source = null;

    if (winnerOfBar.has(bar)) {
      source = winnerOfBar.get(bar);
    } else if (players.length) {
      source = players.some((track) => track.partId === current) ? current : players[0].partId;
    } else {
      // Nobody strikes a note: a note ringing over from the bar taken before stays, anything else is a rest.
      const previous = sources[bar - 1];
      source = previous != null && trackById.get(previous).bars[bar]?.held ? previous : null;
    }

    sources.push(source);
    if (source !== null) current = source;
  }

  // A bar another track plays alike is not lost: only the losers of a conflict are.
  const stats = {};
  for (const track of tracks) {
    const played = track.bars.filter((entry) => entry.played).length;
    const lost = track.bars.filter(
      (entry, bar) => entry.played && winnerOfBar.has(bar) && trackById.get(winnerOfBar.get(bar)).bars[bar].key !== entry.key
    ).length;
    stats[track.partId] = { played, kept: played - lost };
  }

  return {
    barCount,
    sources,
    conflicts,
    conflictBars: conflicts.reduce((sum, conflict) => sum + conflict.endBar - conflict.startBar + 1, 0),
    stats,
  };
}

/** True when, with these choices, a track loses more than half of its bars: separate parts may serve it better. */
export function losesMost(plan) {
  return Object.values(plan.stats).some(({ played, kept }) => played > 0 && kept < played * WARN_BELOW_KEPT_SHARE);
}

export function sameList(a, b) {
  const first = a ?? [];
  const second = b ?? [];
  return first.length === second.length && first.every((value, index) => Number(value) === Number(second[index]));
}

/** Frets mean the same notes only with one tuning (the same strings) and one capo. */
export function tracksFit(a, b) {
  return a.kind === b.kind && sameList(a.tuning, b.tuning) && (Number(a.capo) || 0) === (Number(b.capo) || 0);
}

/**
 * Groups of tracks that never play different things in one bar, each adding bars of its own (a pure double adds
 * nothing and stays out). The first track of a group is its main one: a preferred track, else the most played.
 *
 * With `conflictShare` above 0 a group may have bars its tracks play differently ("almost fit"), at most that share of
 * the bars it plays; each group then says how many (`conflictBars`).
 *
 * @param {Array<object>} tracks - `{ partId, kind, tuning, capo, bars }`
 * @param {number[]} [preferred] - partIds that lead a group first (a source's main guitar and bass)
 * @param {{ conflictShare?: number }} [options]
 * @returns {Array<{ kind: string, partIds: number[], conflictBars?: number }>}
 */
export function suggestBarMerges(tracks, preferred = [], { conflictShare = 0 } = {}) {
  const playedBars = (track) => track.bars.filter((bar) => bar.played).length;
  const rank = (track) => (preferred.includes(track.partId) ? 0 : 1);
  const remaining = tracks
    .filter((track) => mergesByBars(track.kind) && playedBars(track) > 0)
    .sort((a, b) => rank(a) - rank(b) || playedBars(b) - playedBars(a) || a.partId - b.partId);

  const suggestions = [];
  while (remaining.length > 1) {
    const anchor = remaining.shift();
    const group = [anchor];
    // What the group plays so far: bar -> key
    const keys = new Map();
    let conflictBars = 0;
    const take = (track) =>
      track.bars.forEach((bar, index) => {
        if (bar.played && !keys.has(index)) keys.set(index, bar.key);
      });
    take(anchor);

    for (let index = 0; index < remaining.length; ) {
      const track = remaining[index];
      const played = track.bars.map((bar, barIndex) => ({ bar, barIndex })).filter(({ bar }) => bar.played);
      const clashes = played.filter(({ bar, barIndex }) => keys.has(barIndex) && keys.get(barIndex) !== bar.key).length;
      const added = played.filter(({ barIndex }) => !keys.has(barIndex)).length;
      const allowed = conflictShare > 0 && conflictBars + clashes <= conflictShare * (keys.size + added);
      if (tracksFit(anchor, track) && (!clashes || allowed) && added > 0) {
        group.push(track);
        take(track);
        conflictBars += clashes;
        remaining.splice(index, 1);
      } else {
        index++;
      }
    }

    if (group.length > 1) {
      const suggestion = { kind: anchor.kind, partIds: group.map((track) => track.partId) };
      suggestions.push(conflictShare > 0 ? { ...suggestion, conflictBars } : suggestion);
    }
  }

  return suggestions;
}

/**
 * The runs of bars one track plays. Rest bars between two runs of one track stay inside the run; `switchBar` is where
 * the run's sound comes in: the start of the rests before it, not under its first note.
 *
 * @param {Array<number|null>} sources - planBarMerge().sources
 * @returns {Array<{ partId: number, startBar: number, endBar: number, switchBar: number }>}
 */
export function sourceRuns(sources) {
  const runs = [];
  let firstRestBar = null;

  sources.forEach((partId, bar) => {
    if (partId === null) {
      if (firstRestBar === null) firstRestBar = bar;
      return;
    }
    const last = runs[runs.length - 1];
    if (last?.partId === partId) {
      last.endBar = bar;
    } else {
      runs.push({ partId, startBar: bar, endBar: bar, switchBar: firstRestBar ?? bar });
    }
    firstRestBar = null;
  });

  return runs;
}
