/**
 * Chord detection from notes: pitch-class evidence per beat, chord templates, Viterbi smoothing.
 *
 * Built and measured on 104 random Songsterr songs (game T-299, 2026-11-06): against the chord names
 * tab authors wrote, root + major / minor matched 81 % of the time (88 % at the marks), the full name
 * about 60 %. Parameters were fitted by a random search on that sample. Plain ESM, no dependencies.
 * See docs/reference/chord-names.md.
 *
 * Units: positions in whole notes (a 4/4 bar is 1.0). Notes carry concert pitch.
 */

/**
 * Chord qualities. `cost` is a prior against the quality; four-note chords, sus, dim and aug cost three
 * times their fitted value, so a plain triad wins unless the extension clearly sounds (a lead sheet
 * reads "C", not "Cadd9", when the guitar rings an open string now and then).
 */
export const QUALITIES = Object.freeze([
  { suffix: '', iv: [0, 4, 7], cost: 0 },
  { suffix: 'm', iv: [0, 3, 7], cost: 0 },
  { suffix: '5', iv: [0, 7], cost: 0.02 },
  { suffix: '7', iv: [0, 4, 7, 10], cost: 0.09 },
  { suffix: 'm7', iv: [0, 3, 7, 10], cost: 0.09 },
  { suffix: 'maj7', iv: [0, 4, 7, 11], cost: 0.12 },
  { suffix: 'sus4', iv: [0, 5, 7], cost: 0.15 },
  { suffix: 'sus2', iv: [0, 2, 7], cost: 0.15 },
  { suffix: 'dim', iv: [0, 3, 6], cost: 0.18 },
  { suffix: 'aug', iv: [0, 4, 8], cost: 0.24 },
  { suffix: '6', iv: [0, 4, 7, 9], cost: 0.18 },
  { suffix: 'm6', iv: [0, 3, 7, 9], cost: 0.21 },
  { suffix: 'add9', iv: [0, 2, 4, 7], cost: 0.18 },
  { suffix: 'madd9', iv: [0, 2, 3, 7], cost: 0.21 },
  { suffix: '7sus4', iv: [0, 5, 7, 10], cost: 0.21 },
  { suffix: 'm7b5', iv: [0, 3, 6, 10], cost: 0.21 },
  { suffix: 'dim7', iv: [0, 3, 6, 9], cost: 0.24 },
]);

/** Fitted weights (random search, 2026-11-06). */
export const DETECT_PARAMS = Object.freeze({
  outside: 0.383, // penalty per weight of non-chord tones
  miss: 0.268, // penalty per chord tone with no evidence
  missRoot: 0.21, // extra penalty when the root itself is absent
  bassRoot: 0.324, // bonus when the lowest sounding note is the root
  bassInChord: 0.045, // bonus when the lowest note is another chord tone (inversion)
  bassWeight: 2.143, // extra weight of bass-part notes
  onsetWeight: 0.756, // extra weight of notes that start inside the window
  change: 0.744, // cost of a chord change off the strong beats
  changeBar: 0.165, // cost of a change on a bar line
  changeHalf: 0.481, // cost of a change on the half bar
  eps: 0.03, // evidence below this counts as absent
  bassMinShare: 0.7, // addBass: share of a piece a chord tone must be lowest for, to be its bass
  bassOtherShare: 0.9, // addBass: the same for a bass outside the chord ("D/C")
  bassDownbeat: 0.5, // addBass: extra weight of the lowest note at a piece's start, in piece lengths
});

/**
 * One window per beat: compound meters (6/8, 9/8, 12/8) count dotted quarters, x/16 counts quarters.
 * @param {Array<{ start: number, len: number, sig: [number, number] }>} bars
 */
export function beatWindows(bars) {
  const out = [];
  bars.forEach((bar, barIndex) => {
    const [num, den] = bar.sig;
    let step = 1 / den;
    if (den === 8 && num % 3 === 0 && num > 3) step = 3 / 8;
    if (den >= 16) step = 1 / 4;
    const count = Math.max(1, Math.round(bar.len / step));
    for (let i = 0; i < count; i++) {
      const t0 = bar.start + i * step;
      const t1 = Math.min(bar.start + bar.len, t0 + step);
      if (t1 - t0 < 1e-6) continue;
      out.push({ t0, t1, bar: barIndex, beat: i, beats: count });
    }
  });
  return out;
}

function windowEvidence(notesSorted, w, p) {
  const h = new Array(12).fill(0);
  let lowest = Infinity;
  for (const n of notesSorted) {
    if (n.start >= w.t1) break;
    if (n.end <= w.t0) continue;
    const a = Math.max(n.start, w.t0);
    const b = Math.min(n.end, w.t1);
    if (b <= a) continue;
    let weight = (b - a) / (w.t1 - w.t0);
    if (n.start >= w.t0 - 1e-9) weight *= 1 + p.onsetWeight;
    if (n.isBass) weight *= p.bassWeight;
    h[((n.pitch % 12) + 12) % 12] += weight;
    if (n.pitch < lowest) lowest = n.pitch;
  }
  const total = h.reduce((a, b) => a + b, 0);
  return {
    h: total > 0 ? h.map((x) => x / total) : h,
    total,
    bass: Number.isFinite(lowest) ? ((lowest % 12) + 12) % 12 : null,
  };
}

function candidates() {
  const list = [];
  for (let root = 0; root < 12; root++) {
    for (const q of QUALITIES) list.push({ root, q, pcs: q.iv.map((i) => (root + i) % 12) });
  }
  return list;
}

function scoreChord(ev, cand, p) {
  const inSet = new Array(12).fill(false);
  for (const pc of cand.pcs) inSet[pc] = true;
  let s = 0;
  for (let pc = 0; pc < 12; pc++) s += inSet[pc] ? ev.h[pc] : -p.outside * ev.h[pc];
  for (const pc of cand.pcs) if (ev.h[pc] < p.eps) s -= p.miss;
  if (ev.h[cand.root] < p.eps) s -= p.missRoot;
  if (ev.bass !== null) {
    if (ev.bass === cand.root) s += p.bassRoot;
    else if (inSet[ev.bass]) s += p.bassInChord;
  }
  return s - cand.q.cost;
}

/**
 * Detects the chords of a song.
 *
 * Silent windows hold the chord before them; leading silence gets no chord. Each chord also gets its bass
 * (`addBass`): `bass` equals `root` unless the lowest note says otherwise ("Gm/F").
 *
 * @param {Array<{ start: number, end: number, pitch: number, isBass?: boolean }>} notes - concert pitch
 * @param {Array<{ start: number, len: number, sig: [number, number] }>} bars
 * @param {object} [params] - overrides of DETECT_PARAMS
 * @returns {Array<{ t0: number, t1: number, root: number, bass: number, suffix: string, intervals: number[] }>}
 */
export function detectChords(notes, bars, params = {}) {
  const p = { ...DETECT_PARAMS, ...params };
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const wins = beatWindows(bars);
  const cands = candidates();
  const N = cands.length;
  const emission = wins.map((w) => {
    const ev = windowEvidence(sorted, w, p);
    if (ev.total <= 1e-9) return null;
    const row = new Float64Array(N);
    for (let i = 0; i < N; i++) row[i] = scoreChord(ev, cands[i], p);
    return row;
  });

  let prev = new Float64Array(N);
  const back = [];
  for (let wi = 0; wi < wins.length; wi++) {
    const w = wins[wi];
    const changeCost = w.beat === 0
      ? p.changeBar
      : w.beats % 2 === 0 && w.beat === w.beats / 2 ? p.changeHalf : p.change;
    let bestPrev = 0;
    for (let i = 1; i < N; i++) if (prev[i] > prev[bestPrev]) bestPrev = i;
    const cur = new Float64Array(N);
    const bk = new Int32Array(N);
    const e = emission[wi];
    for (let i = 0; i < N; i++) {
      const stay = prev[i];
      const move = prev[bestPrev] - changeCost;
      if (stay >= move) {
        cur[i] = stay;
        bk[i] = i;
      } else {
        cur[i] = move;
        bk[i] = bestPrev;
      }
      if (e) cur[i] += e[i];
    }
    back.push(bk);
    prev = cur;
  }
  if (!wins.length) return [];
  let last = 0;
  for (let i = 1; i < N; i++) if (prev[i] > prev[last]) last = i;
  const path = new Array(wins.length);
  for (let wi = wins.length - 1; wi >= 0; wi--) {
    path[wi] = last;
    last = back[wi][last];
  }

  const segments = [];
  let started = false;
  for (let wi = 0; wi < wins.length; wi++) {
    if (!started && !emission[wi]) continue;
    started = true;
    const c = cands[path[wi]];
    const top = segments[segments.length - 1];
    if (top && top.root === c.root && top.suffix === c.q.suffix) {
      top.t1 = wins[wi].t1;
      continue;
    }
    segments.push({ t0: wins[wi].t0, t1: wins[wi].t1, root: c.root, suffix: c.q.suffix, intervals: c.q.iv.slice() });
  }
  return addBass(segments, sorted, wins, p);
}

/** A seventh lighter than this share of the upper voices counts as absent from them. */
const UPPER_EPS = 0.03;
/** A chord's seventh written only by the bass: the name drops it and gets the bass ("Gm7" over F -> "Gm/F"). */
const WITHOUT_SEVENTH = Object.freeze({ '7': '', m7: 'm', maj7: '', m7b5: 'dim', '7sus4': 'sus4' });

/**
 * Where a piece of a song sounds each pitch class as its lowest note, and above it. A note of the bass's
 * pitch class doubled an octave up still belongs to the bass unless it sounds above another chord note
 * (F2 + F3 under D4 G4 Bb4 is a bass in octaves; F4 over D4 is a seventh in the chord).
 */
function bassProfile(notesSorted, a, b, downbeat) {
  const active = [];
  const cuts = new Set([a, b]);
  for (const n of notesSorted) {
    if (n.start >= b) break;
    if (n.end <= a) continue;
    active.push(n);
    if (n.start > a) cuts.add(n.start);
    if (n.end < b) cuts.add(n.end);
  }
  const low = new Array(12).fill(0);
  const upper = new Array(12).fill(0);
  const times = [...cuts].sort((x, y) => x - y);
  for (let i = 0; i + 1 < times.length; i++) {
    const x = times[i];
    const y = times[i + 1];
    const sounding = active.filter((n) => n.start <= x + 1e-9 && n.end >= y - 1e-9);
    if (!sounding.length) continue;
    let lowest = Infinity;
    for (const n of sounding) lowest = Math.min(lowest, n.pitch);
    const bassPc = ((lowest % 12) + 12) % 12;
    let lowestOther = Infinity;
    for (const n of sounding) if (((n.pitch % 12) + 12) % 12 !== bassPc) lowestOther = Math.min(lowestOther, n.pitch);
    low[bassPc] += y - x;
    if (i === 0) low[bassPc] += downbeat * (b - a);
    for (const n of sounding) {
      const pc = ((n.pitch % 12) + 12) % 12;
      if (pc !== bassPc || n.pitch > lowestOther) upper[pc] += y - x;
    }
  }
  return { low, upper };
}

/** Pieces of a chord for its bass: split at bar lines and half bars (bars of an even beat count). */
function bassPieces(segment, wins) {
  const pieces = [];
  for (const w of wins) {
    if (w.t1 <= segment.t0 + 1e-9 || w.t0 >= segment.t1 - 1e-9) continue;
    const split = w.beat === 0 || (w.beats % 2 === 0 && w.beat === w.beats / 2);
    const top = pieces[pieces.length - 1];
    if (top && !split) top.t1 = Math.min(segment.t1, w.t1);
    else pieces.push({ t0: Math.max(segment.t0, w.t0), t1: Math.min(segment.t1, w.t1), bar: w.bar });
  }
  return pieces.length ? pieces : [{ t0: segment.t0, t1: segment.t1, bar: -1 }];
}

/**
 * The bass of each found chord, named as musicians write it (owner, 2026-11-06, Feeling Good: a held Gm over
 * the bass line G-F-Eb-D read "Gm, Gm7, Ebmaj7, Gm"; now "Gm, Gm/F, Ebmaj7, Gm/D").
 *
 * - Each chord is cut at bar lines and half bars; a piece's bass is the pitch class that is lowest for most of
 *   the time it sounds, its start counting extra (`bassDownbeat`); a chord tone needs `bassMinShare` of
 *   that, a note outside the chord `bassOtherShare`, else the root. A silent piece keeps the bass before it.
 * - A piece over the fifth takes the root when a piece of the same chord in the same bar has the root in the
 *   bass (a root-fifth bass pattern is one chord, not "C, C/G, C, C/G"); a half bar over the fifth ("Gm/D")
 *   keeps it.
 * - A seventh only the bass plays leaves the name ("Gm7" over F is "Gm/F"); a seventh no voice of a piece
 *   plays leaves that piece's name too.
 * - Pieces with the same name join again.
 */
export function addBass(segments, notesSorted, wins, p = DETECT_PARAMS) {
  const out = [];
  for (const seg of segments) {
    const pieces = bassPieces(seg, wins).map((piece) => {
      const { low, upper } = bassProfile(notesSorted, piece.t0, piece.t1, p.bassDownbeat);
      const lowTotal = low.reduce((x, y) => x + y, 0);
      let best = -1;
      for (let pc = 0; pc < 12; pc++) if (best < 0 || low[pc] > low[best]) best = pc;
      const inChord = seg.intervals.includes((best - seg.root + 12) % 12);
      const need = inChord ? p.bassMinShare : p.bassOtherShare;
      const bass = lowTotal > 0 ? (low[best] / lowTotal >= need ? best : seg.root) : null;
      return { ...piece, bass, low, upper };
    });
    let previous = seg.root;
    pieces.forEach((piece) => {
      if (piece.bass === null) piece.bass = previous;
      previous = piece.bass;
    });
    const fifth = (seg.root + 7) % 12;
    const rootBars = new Set(pieces.filter((piece) => piece.bass === seg.root).map((piece) => piece.bar));
    pieces.forEach((piece) => {
      if (piece.bass === fifth && rootBars.has(piece.bar)) piece.bass = seg.root;
    });
    for (const piece of pieces) {
      let suffix = seg.suffix;
      let intervals = seg.intervals.slice();
      const seventh = intervals.find((iv) => iv === 10 || iv === 11);
      if (seventh !== undefined && Object.prototype.hasOwnProperty.call(WITHOUT_SEVENTH, suffix)) {
        const pc = (seg.root + seventh) % 12;
        const upperTotal = piece.upper.reduce((x, y) => x + y, 0);
        const inUpper = upperTotal > 0 && piece.upper[pc] / upperTotal >= UPPER_EPS;
        const anywhere = inUpper || piece.low[pc] > 0;
        if (!inUpper && (piece.bass === pc || !anywhere)) {
          suffix = WITHOUT_SEVENTH[suffix];
          intervals = intervals.filter((iv) => iv !== seventh);
        }
      }
      const top = out[out.length - 1];
      if (
        top &&
        Math.abs(top.t1 - piece.t0) < 1e-9 &&
        top.root === seg.root &&
        top.bass === piece.bass &&
        top.suffix === suffix
      ) {
        top.t1 = piece.t1;
        continue;
      }
      out.push({ t0: piece.t0, t1: piece.t1, root: seg.root, bass: piece.bass, suffix, intervals });
    }
  }
  return out;
}
