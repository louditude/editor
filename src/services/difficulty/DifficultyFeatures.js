/**
 * Difficulty features of one arrangement, computed from notes.json-shaped data
 * (the editor / game contract, see docs/formats/notes-json.md).
 *
 * Input: { groups, beats, kind }
 *   groups - notes.json `notes[]`: [{ time, g: [note] }]; empty (cursor-only) groups are ignored
 *   beats  - manifest `_beats` ([{ data: [beatTimes] }] per bar) or a flat [{ time, downbeat }] list
 *   kind   - 'guitar' | 'bass' | 'piano' | 'drums'
 * Note fields read: midi, time, string (1-based, 1 = thickest), fret, bend / maxBend, slide / slideType,
 * hopo, tapped, harmonic, pinchHarmonic, palmMuted, muted, vibrato, tremolo, slapped, popped, accent,
 * tie, hand ('L' | 'R', piano, optional); drum hits: piece, hihat, art, velocity, ghost, flam
 * (docs/formats/notes-json.md, "Drum hits").
 *
 * Every feature is a plain number. The model (difficultyModel.js) picks the ones it uses; the
 * rest are kept for research (tools/difficulty/). Changing a formula here changes the model
 * input: retrain (tools/difficulty/README.md).
 *
 * Relative imports only, so the module stays importable from plain Node (tools/).
 */

/** Notes closer than this (seconds) form one onset. */
const ONSET_EPS = 0.012;
/** Gaps longer than this count as rest: they do not dilute the density (seconds). */
const MAX_COUNTED_GAP = 2.0;
/** Sliding window for the peak density (seconds, 1 s hop). */
const PEAK_WINDOW = 4;
/** Grid tolerance for rhythm classification (beats). */
const GRID_TOL = 0.04;
/** Piano: widest comfortable interval inside one hand (semitones). */
const PIANO_MAX_HAND_SPAN = 16;
/** Minimum onsets for a meaningful estimate. */
export const MIN_ONSETS = 8;

function pct(sorted, p) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[i];
}
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const asc = (a) => [...a].sort((x, y) => x - y);

function entropy(counts) {
  const tot = counts.reduce((s, v) => s + v, 0);
  if (!tot) return 0;
  let h = 0;
  for (const c of counts) {
    if (!c) continue;
    const p = c / tot;
    h -= p * Math.log2(p);
  }
  return h;
}

/** Max onsets per second over sliding windows of `win` seconds (1 s hop). */
export function peakRate(times, win = PEAK_WINDOW) {
  let best = 0;
  for (let t0 = times[0], j0 = 0, j1 = 0; t0 < times[times.length - 1]; t0 += 1) {
    while (j0 < times.length && times[j0] < t0) j0++;
    while (j1 < times.length && times[j1] < t0 + win) j1++;
    best = Math.max(best, (j1 - j0) / win);
  }
  return best;
}

/** A tie destination continues an earlier note: it is not a new attack. */
const isTieContinuation = (n) => n.tie === 'stop' || n.tie === 'continue' || n.tieContinue === true;

/** Max gap between a `toNext` slide's end and its landing note (seconds). */
const SLIDE_LANDING_GAP = 0.03;

/**
 * Merges groups that start together into onsets and drops empty groups, tie continuations and
 * legato slide landings. The import splits a legato slide (`slideOutType` 2, AlphaTab Legato) into
 * the slide note and a landing note on the target fret; the landing is not a new attack (Rocksmith
 * stores it as a linked CHILD note). Shift slides (1) are re-picked and packages written before
 * `slideOutType` existed carry no flag: their landings stay onsets.
 */
export function onsetsOf(groups) {
  const out = [];
  const lastOnString = new Map();
  const isSlideLanding = (n) => {
    const prev = n.string > 0 ? lastOnString.get(n.string) : null;
    return !!prev && prev.slide && prev.slideType === 'toNext' && prev.slideOutType === 2
      && (prev.slideTarget == null || prev.slideTarget < 0 || prev.slideTarget === n.fret)
      && Math.abs(n.time - (prev.time + (prev.duration || 0))) < SLIDE_LANDING_GAP;
  };
  for (const grp of groups || []) {
    const notes = (grp.g || []).filter((n) => !isTieContinuation(n) && !isSlideLanding(n));
    for (const n of grp.g || []) if (n.string > 0) lastOnString.set(n.string, n);
    if (!notes.length) continue;
    const t = grp.time ?? notes[0].time;
    const last = out[out.length - 1];
    if (last && t - last.time < ONSET_EPS) last.notes.push(...notes);
    else out.push({ time: t, notes: [...notes] });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

/** `_beats` ([{ data }] per bar) or a flat list -> [{ time, downbeat }]. */
export function normalizeBeats(beats) {
  if (!Array.isArray(beats) || !beats.length) return [];
  if (Array.isArray(beats[0]?.data)) {
    const flat = [];
    for (const bar of beats) (bar.data || []).forEach((time, i) => flat.push({ time: Number(time), downbeat: i === 0 }));
    return flat.filter((b) => Number.isFinite(b.time)).sort((a, b) => a.time - b.time);
  }
  return beats.map((b) => ({ time: Number(b.time), downbeat: !!b.downbeat })).filter((b) => Number.isFinite(b.time));
}

/** Fractional beat index of time t on the beat grid. */
function makeBeatPhase(beats) {
  const bt = beats.map((b) => b.time);
  return (t) => {
    let lo = 0;
    let hi = bt.length - 1;
    if (t <= bt[0]) return (t - bt[0]) / (bt[1] - bt[0]);
    if (t >= bt[hi]) return hi + (t - bt[hi]) / (bt[hi] - bt[hi - 1]);
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (bt[m] <= t) lo = m;
      else hi = m;
    }
    return lo + (t - bt[lo]) / (bt[lo + 1] - bt[lo]);
  };
}

/** Distance (in beats) of a phase to the nearest multiple of 1/div. */
const gridErr = (phase, div) => Math.abs(phase * div - Math.round(phase * div)) / div;

/**
 * Piano hand assignment. Notes with an explicit `hand` keep it. Otherwise each onset's sorted
 * pitches are split where they best match the two running hand centres, with a penalty when a
 * hand would span more than PIANO_MAX_HAND_SPAN or hold more than 5 notes.
 *
 * @returns {{ L: Array<{time: number, midis: number[]}>, R: Array<{time: number, midis: number[]}> }}
 */
export function assignHands(onsets) {
  const hands = { L: [], R: [] };
  let cL = 48;
  let cR = 67;
  const spanPenalty = (h) => (h.length && h[h.length - 1] - h[0] > PIANO_MAX_HAND_SPAN ? 40 * (h[h.length - 1] - h[0] - PIANO_MAX_HAND_SPAN) : 0);
  for (const o of onsets) {
    let L;
    let R;
    if (o.notes.every((n) => n.hand === 'L' || n.hand === 'R')) {
      L = o.notes.filter((n) => n.hand === 'L').map((n) => n.midi);
      R = o.notes.filter((n) => n.hand === 'R').map((n) => n.midi);
    } else {
      const m = o.notes.map((n) => n.midi).sort((a, b) => a - b);
      let best = null;
      for (let k = 0; k <= m.length; k++) {
        const l = m.slice(0, k);
        const r = m.slice(k);
        let cost = spanPenalty(l) + spanPenalty(r) + (l.length > 5 || r.length > 5 ? 100 : 0);
        for (const x of l) cost += Math.abs(x - cL);
        for (const x of r) cost += Math.abs(x - cR);
        if (!best || cost < best.cost) best = { cost, l, r };
      }
      L = best.l;
      R = best.r;
    }
    L.sort((a, b) => a - b);
    R.sort((a, b) => a - b);
    if (L.length) {
      hands.L.push({ time: o.time, midis: L });
      cL = 0.7 * cL + 0.3 * mean(L);
    }
    if (R.length) {
      hands.R.push({ time: o.time, midis: R });
      cR = 0.7 * cR + 0.3 * mean(R);
    }
    if (cR - cL < 7) {
      const mid = (cL + cR) / 2;
      cL = mid - 3.5;
      cR = mid + 3.5;
    }
  }
  return hands;
}

function timeFeatures(f, onsets) {
  const times = onsets.map((o) => o.time);
  const iois = [];
  for (let i = 1; i < onsets.length; i++) iois.push(times[i] - times[i - 1]);
  const activeTime = iois.reduce((s, d) => s + Math.min(d, MAX_COUNTED_GAP), 0) + 0.5;
  const noteCount = onsets.reduce((s, o) => s + o.notes.length, 0);
  f.song_len = times[times.length - 1] - times[0];
  f.nps = onsets.length / activeTime;
  f.notes_ps = noteCount / activeTime;
  const sIoi = asc(iois);
  f.ioi_p10 = pct(sIoi, 0.1);
  f.ioi_p50 = pct(sIoi, 0.5);
  f.fast_frac = iois.filter((d) => d < 0.15).length / iois.length;
  f.vfast_frac = iois.filter((d) => d < 0.1).length / iois.length;
  const rates = [];
  for (let t0 = times[0], j0 = 0, j1 = 0; t0 < times[times.length - 1]; t0 += 1) {
    while (j0 < times.length && times[j0] < t0) j0++;
    while (j1 < times.length && times[j1] < t0 + PEAK_WINDOW) j1++;
    if (j1 - j0 >= 2) rates.push((j1 - j0) / PEAK_WINDOW);
  }
  const sRates = asc(rates);
  f.nps_p50 = pct(sRates, 0.5);
  f.nps_p90 = pct(sRates, 0.9);
  f.nps_max = sRates[sRates.length - 1] || 0;
  return activeTime;
}

function rhythmFeatures(f, onsets, beats) {
  const zero = ['offbeat_frac', 'off8_frac', 'sixteenth_frac', 'tuplet_frac', 'rhythm_entropy', 'tempo', 'onsets_per_beat_p90'];
  if (beats.length < 4) {
    for (const k of zero) f[k] = 0;
    return;
  }
  const phaseOf = makeBeatPhase(beats);
  const ph = onsets.map((o) => phaseOf(o.time));
  let offbeat = 0;
  let off8 = 0;
  let sixteenth = 0;
  let tuplet = 0;
  for (const p of ph) {
    const e8 = gridErr(p, 2);
    const e16 = gridErr(p, 4);
    if (gridErr(p, 1) > GRID_TOL) offbeat++;
    if (e8 > GRID_TOL) off8++;
    if (e8 > GRID_TOL && e16 <= GRID_TOL) sixteenth++;
    if (e16 > GRID_TOL && (gridErr(p, 3) <= GRID_TOL || gridErr(p, 6) <= GRID_TOL)) tuplet++;
  }
  f.offbeat_frac = offbeat / ph.length;
  f.off8_frac = off8 / ph.length;
  f.sixteenth_frac = sixteenth / ph.length;
  f.tuplet_frac = tuplet / ph.length;
  // Inter-onset intervals in beats, quantized to 1/12 beat: size of the rhythm vocabulary.
  const q = new Map();
  for (let i = 1; i < ph.length; i++) {
    const d = ph[i] - ph[i - 1];
    if (d > 4) continue;
    const k = Math.round(d * 12);
    q.set(k, (q.get(k) || 0) + 1);
  }
  f.rhythm_entropy = entropy([...q.values()]);
  const bpm = [];
  for (let i = 1; i < beats.length; i++) bpm.push(60 / (beats[i].time - beats[i - 1].time));
  f.tempo = pct(asc(bpm.filter((x) => x > 20 && x < 400)), 0.5);
  const perBeat = new Map();
  for (const p of ph) {
    const b = Math.floor(p + 0.02);
    perBeat.set(b, (perBeat.get(b) || 0) + 1);
  }
  f.onsets_per_beat_p90 = pct(asc([...perBeat.values()]), 0.9);
}

/**
 * Repetition: how much of the part is material already played earlier. A segment's signature is
 * its onset positions + pitches / frets. `unique_measures` / `repeat_frac` use bars,
 * `unique_beats` / `beat_repeat_frac` single beats (finer: counts distinct figures, not bars).
 */
function repetitionFeatures(f, onsets, beats, kind) {
  const bars = segmentRepetition(onsets, beats.filter((b) => b.downbeat).map((b) => b.time), kind);
  f.repeat_frac = bars.repeatFrac;
  f.unique_measures = bars.unique;
  const single = segmentRepetition(onsets, beats.map((b) => b.time), kind);
  f.beat_repeat_frac = single.repeatFrac;
  f.unique_beats = single.unique;
}

function segmentRepetition(onsets, downs, kind) {
  if (!downs.length) return { repeatFrac: 0, unique: 0 };
  const seen = new Set();
  let mi = 0;
  let cur = [];
  let total = 0;
  let repeated = 0;
  const flush = () => {
    if (!cur.length) return;
    total++;
    const sig = cur.join('|');
    if (seen.has(sig)) repeated++;
    else seen.add(sig);
    cur = [];
  };
  for (const o of onsets) {
    while (mi + 1 < downs.length && o.time >= downs[mi + 1] - ONSET_EPS) {
      flush();
      mi++;
    }
    const len = (downs[mi + 1] ?? downs[mi] + 2) - downs[mi];
    const pos = Math.round(((o.time - downs[mi]) / len) * 48);
    const key = o.notes.map((n) => (kind === 'piano' ? n.midi
      : kind === 'drums' ? `${n.piece}:${n.hihat || ''}` : `${n.string}:${n.fret}`)).sort().join(',');
    cur.push(`${pos}@${key}`);
  }
  flush();
  return { repeatFrac: total ? repeated / total : 0, unique: seen.size };
}

function pitchAndTechniqueFeatures(f, onsets) {
  const allNotes = onsets.flatMap((o) => o.notes);
  const midis = asc(allNotes.map((n) => n.midi).filter((m) => m > 0));
  f.pitch_range = pct(midis, 0.98) - pct(midis, 0.02);
  const pcCounts = new Array(12).fill(0);
  for (const m of midis) pcCounts[m % 12]++;
  f.pc_entropy = entropy(pcCounts);
  const sigs = onsets.map((o) => o.notes.map((n) => n.midi).sort((a, b) => a - b).join(','));
  f.vocab = new Set(sigs).size / Math.sqrt(onsets.length);

  const rate = (pred) => allNotes.filter(pred).length / allNotes.length;
  const bendOf = (n) => n.maxBend || n.bend || 0;
  f.t_bend = rate((n) => bendOf(n) > 0);
  f.bend_amt = mean(allNotes.map(bendOf).filter((b) => b > 0));
  f.t_slide = rate((n) => n.slide && n.slideType === 'toNext');
  f.t_uslide = rate((n) => n.slide && n.slideType && n.slideType !== 'toNext');
  f.t_hopo = rate((n) => n.hopo);
  f.t_tap = rate((n) => n.tapped);
  f.t_harm = rate((n) => n.harmonic);
  f.t_pinch = rate((n) => n.pinchHarmonic);
  f.t_vib = rate((n) => n.vibrato > 0);
  f.t_pm = rate((n) => n.palmMuted);
  f.t_mute = rate((n) => n.muted);
  f.t_trem = rate((n) => n.tremolo);
  f.t_slap = rate((n) => n.slapped || n.popped);
  f.t_accent = rate((n) => n.accent);
  const tech = [f.t_bend, f.t_slide, f.t_uslide, f.t_hopo, f.t_tap, f.t_harm, f.t_pinch, f.t_vib, f.t_pm, f.t_mute, f.t_trem, f.t_slap];
  f.tech_kinds = tech.filter((r) => r > 0.01).length;

  const sizes = onsets.map((o) => o.notes.length);
  f.poly_mean = mean(sizes);
  f.chord_frac = sizes.filter((s) => s >= 2).length / onsets.length;
  f.chord3_frac = sizes.filter((s) => s >= 3).length / onsets.length;
}

/** Fretting hand and chord shapes (guitar / bass). */
function fretFeatures(f, onsets, activeTime) {
  const frets = onsets.flatMap((o) => o.notes.map((n) => n.fret || 0));
  const fretted = asc(frets.filter((x) => x > 0));
  f.fret_mean = mean(fretted);
  f.fret_p95 = pct(fretted, 0.95);
  f.high_frac = frets.filter((x) => x >= 12).length / frets.length;
  f.open_frac = frets.filter((x) => x === 0).length / frets.length;

  // Hand position = lowest fretted fret; a 4-fret window is the neutral hand, moves out of it are shifts.
  let pos = null;
  let prevT = 0;
  let shiftSum = 0;
  let bigShifts = 0;
  const shiftSpeed = [];
  const spans = [];
  let chordChanges = 0;
  let prevShape = null;
  let barre = 0;
  const strMoves = [];
  let skips = 0;
  let prevStr = null;
  let prevSingleT = 0;
  const shapes = new Set();
  for (const o of onsets) {
    const fr = o.notes.filter((n) => n.fret > 0 && !n.muted).map((n) => n.fret);
    if (fr.length) {
      const lo = Math.min(...fr);
      const hi = Math.max(...fr);
      if (pos != null) {
        const d = lo < pos ? pos - lo : Math.max(0, hi - (pos + 3));
        shiftSum += d;
        if (d >= 5) bigShifts++;
        if (d >= 3) shiftSpeed.push(d / Math.max(0.05, o.time - prevT));
        if (d > 0) pos = lo;
      } else pos = lo;
      prevT = o.time;
      if (fr.length >= 2) spans.push(hi - lo);
      if (o.notes.length >= 4 && fr.length >= 4 && fr.filter((x) => x === lo).length >= 2) barre++;
    }
    if (o.notes.length >= 2) {
      const shape = o.notes.map((n) => `${n.string}:${n.fret}`).sort().join(',');
      if (shape !== prevShape) chordChanges++;
      prevShape = shape;
      shapes.add(shape);
    } else {
      const s = o.notes[0].string;
      if (prevStr != null && o.time - prevSingleT < 1.0) {
        const d = Math.abs(s - prevStr);
        strMoves.push(d);
        if (d >= 2) skips++;
      }
      prevStr = s;
      prevSingleT = o.time;
    }
  }
  f.shift_ps = shiftSum / activeTime;
  f.big_shift_ps = bigShifts / activeTime;
  f.shift_speed_p90 = pct(asc(shiftSpeed), 0.9);
  f.span_p95 = pct(asc(spans), 0.95);
  f.span_wide_frac = spans.filter((s) => s >= 4).length / onsets.length;
  f.chord_change_ps = chordChanges / activeTime;
  f.barre_frac = barre / onsets.length;
  f.str_move_mean = mean(strMoves);
  f.str_skip_frac = strMoves.length ? skips / strMoves.length : 0;
  f.unique_shapes = shapes.size;
}

/** Two hands (piano). */
function handFeatures(f, onsets, activeTime) {
  const hands = assignHands(onsets);
  for (const h of ['L', 'R']) {
    const seq = hands[h];
    const k = h.toLowerCase();
    f[`${k}_nps`] = seq.length / activeTime;
    f[`${k}_nps_max`] = seq.length ? peakRate(seq.map((x) => x.time)) : 0;
    f[`${k}_span_p95`] = pct(asc(seq.map((x) => x.midis[x.midis.length - 1] - x.midis[0])), 0.95);
    f[`${k}_poly`] = mean(seq.map((x) => x.midis.length));
    const leaps = [];
    const leapSpeed = [];
    for (let i = 1; i < seq.length; i++) {
      const a = seq[i - 1].midis;
      const b = seq[i].midis;
      const d = Math.abs((b[0] + b[b.length - 1]) / 2 - (a[0] + a[a.length - 1]) / 2);
      leaps.push(d);
      if (d >= 7) leapSpeed.push(d / Math.max(0.05, seq[i].time - seq[i - 1].time));
    }
    f[`${k}_leap_p90`] = pct(asc(leaps), 0.9);
    f[`${k}_leap_speed_p90`] = pct(asc(leapSpeed), 0.9);
  }
  const lT = new Set(hands.L.map((x) => Math.round(x.time * 50)));
  const rT = new Set(hands.R.map((x) => Math.round(x.time * 50)));
  let both = 0;
  for (const o of onsets) {
    const key = Math.round(o.time * 50);
    if (lT.has(key) && rT.has(key)) both++;
  }
  f.hand_sync = both / onsets.length;
  f.span_p95 = Math.max(f.l_span_p95, f.r_span_p95);
  f.busy_hand2 = Math.min(f.l_nps_max, f.r_nps_max);
}

/** Hands vs feet of a drum hit: the kick and the hi-hat pedal are played with the feet. */
const isKick = (n) => n.piece === 'kick';
const isPedalHat = (n) => n.piece === 'hihat' && n.hihat === 'pedal';
const isHandHit = (n) => !isKick(n) && !isPedalHat(n);
const isTom = (n) => /^tom/.test(n.piece || '');

/**
 * Drum part: the hands (sticking speed, moves around the kit, fills), the feet (kick speed, double kick,
 * hi-hat pedal), the coordination of the limbs (how many play together, a kick without the hands,
 * syncopation), the techniques (ghost notes, accents, flams, rolls, open hi-hat, chokes) and the
 * dynamics. A hand onset holds at most two hand hits (two sticks).
 */
function drumFeatures(f, onsets, activeTime, grid) {
  const hand = [];
  const kick = [];
  let pedal = 0;
  let limbs = 0;
  let limbs3 = 0;
  let kickWithoutHands = 0;
  let twoHands = 0;
  for (const o of onsets) {
    const h = o.notes.filter(isHandHit);
    const k = o.notes.some(isKick);
    const p = o.notes.some(isPedalHat);
    const handCount = Math.min(2, new Set(h.map((n) => n.piece)).size);
    if (handCount) hand.push({ time: o.time, count: handCount, notes: h });
    if (k) kick.push(o.time);
    if (p) pedal++;
    if (handCount === 2) twoHands++;
    if (k && !handCount) kickWithoutHands++;
    const n = handCount + (k ? 1 : 0) + (p ? 1 : 0);
    limbs += n;
    if (n >= 3) limbs3++;
  }

  // Hands: hits (one per stick) per second, the fastest stretch, sticking gaps.
  const handHits = hand.reduce((s, x) => s + x.count, 0);
  f.hand_hits_ps = handHits / activeTime;
  const handTimes = hand.flatMap((x) => (x.count === 2 ? [x.time, x.time] : [x.time]));
  f.hand_nps_max = handTimes.length ? peakRate(handTimes) : 0;
  const handGaps = [];
  for (let i = 1; i < hand.length; i++) handGaps.push(hand[i].time - hand[i - 1].time);
  f.hand_fast_frac = handGaps.length ? handGaps.filter((d) => d < 0.1).length / handGaps.length : 0;
  f.hand_vfast_frac = handGaps.length ? handGaps.filter((d) => d < 0.07).length / handGaps.length : 0;
  f.two_hands_frac = twoHands / onsets.length;

  // Around the kit: toms and crashes, moves between pieces (not the time-keeping hi-hat / ride),
  // fills (bars with 3+ tom hits).
  const allHand = hand.flatMap((x) => x.notes);
  f.tom_frac = allHand.length ? allHand.filter(isTom).length / allHand.length : 0;
  f.tom_ps = allHand.filter(isTom).length / activeTime;
  f.crash_ps = allHand.filter((n) => n.piece === 'crash').length / activeTime;
  let moves = 0;
  let prevSet = null;
  for (const x of hand) {
    const set = [...new Set(x.notes.map((n) => n.piece))].sort().join(',');
    if (prevSet !== null && set !== prevSet && set !== 'hihat' && set !== 'ride') moves++;
    prevSet = set;
  }
  f.kit_move_ps = moves / activeTime;
  f.hand_pieces = new Set(allHand.map((n) => n.piece)).size;
  const downs = grid.filter((b) => b.downbeat).map((b) => b.time);
  if (downs.length) {
    const tomsPerBar = new Map();
    let bi = 0;
    for (const x of hand) {
      while (bi + 1 < downs.length && x.time >= downs[bi + 1] - ONSET_EPS) bi++;
      const toms = x.notes.filter(isTom).length;
      if (toms) tomsPerBar.set(bi, (tomsPerBar.get(bi) || 0) + toms);
    }
    f.fill_bar_frac = [...tomsPerBar.values()].filter((c) => c >= 3).length / downs.length;
  } else f.fill_bar_frac = 0;

  // Feet: kick rate and its fastest stretch, double kick (gaps under 150 / 100 ms), the longest fast run.
  f.kick_ps = kick.length / activeTime;
  f.kick_nps_max = kick.length ? peakRate(kick) : 0;
  const kickGaps = [];
  for (let i = 1; i < kick.length; i++) kickGaps.push(kick[i] - kick[i - 1]);
  f.kick_fast_frac = kickGaps.length ? kickGaps.filter((d) => d < 0.15).length / kickGaps.length : 0;
  f.kick_vfast_frac = kickGaps.length ? kickGaps.filter((d) => d < 0.1).length / kickGaps.length : 0;
  let run = 0;
  let bestRun = 0;
  for (const d of kickGaps) {
    run = d < 0.15 ? run + 1 : 0;
    bestRun = Math.max(bestRun, run);
  }
  f.kick_run_max = bestRun;
  f.pedal_hat_ps = pedal / activeTime;

  // Coordination: limbs per onset, three or more limbs at once, kicks the hands do not play with,
  // kick and snare off the 8th grid.
  f.limbs_mean = limbs / onsets.length;
  f.limbs3_frac = limbs3 / onsets.length;
  f.kick_alone_frac = kick.length ? kickWithoutHands / kick.length : 0;
  if (grid.length >= 4) {
    const phaseOf = makeBeatPhase(grid);
    const offEighth = (times) => times.filter((t) => gridErr(phaseOf(t), 2) > GRID_TOL).length;
    f.kick_off8_frac = kick.length ? offEighth(kick) / kick.length : 0;
    const snares = hand.filter((x) => x.notes.some((n) => n.piece === 'snare')).map((x) => x.time);
    f.snare_off8_frac = snares.length ? offEighth(snares) / snares.length : 0;
  } else {
    f.kick_off8_frac = 0;
    f.snare_off8_frac = 0;
  }

  // Techniques and dynamics.
  const all = onsets.flatMap((o) => o.notes);
  const rate = (pred) => all.filter(pred).length / all.length;
  f.d_ghost = rate((n) => n.ghost);
  f.d_accent = rate((n) => n.accent);
  f.d_flam = rate((n) => n.flam);
  f.d_roll = rate((n) => n.tremolo);
  f.d_open_hat = rate((n) => n.piece === 'hihat' && (n.hihat === 'open' || n.hihat === 'half'));
  f.d_choke = rate((n) => n.art === 'choke');
  f.d_rim = rate((n) => n.art === 'rimshot' || n.art === 'sidestick');
  f.d_bell = rate((n) => n.art === 'bell');
  let hatChanges = 0;
  let prevOpen = null;
  for (const n of all) {
    if (n.piece !== 'hihat' || n.hihat === 'pedal') continue;
    const open = n.hihat === 'open' || n.hihat === 'half';
    if (prevOpen !== null && open !== prevOpen) hatChanges++;
    prevOpen = open;
  }
  f.hat_change_ps = hatChanges / activeTime;
  const vel = asc(all.map((n) => n.velocity).filter((v) => Number.isFinite(v)));
  f.dyn_range = vel.length ? (pct(vel, 0.9) - pct(vel, 0.1)) / 127 : 0;
  f.drum_tech_kinds = [f.d_ghost, f.d_accent, f.d_flam, f.d_roll, f.d_open_hat, f.d_choke, f.d_rim, f.d_bell]
    .filter((r) => r > 0.01).length;
}

/**
 * @param {{ groups: Array<object>, beats?: Array<object>, kind?: 'guitar'|'bass'|'piano'|'drums' }} input
 * @returns {Record<string, number>|null} null when the part has fewer than MIN_ONSETS onsets
 */
export function computeDifficultyFeatures({ groups, beats = [], kind = 'guitar' }) {
  const onsets = onsetsOf(groups);
  if (onsets.length < MIN_ONSETS) return null;
  const grid = normalizeBeats(beats);
  const f = { n_onsets: onsets.length, n_notes: onsets.reduce((s, o) => s + o.notes.length, 0) };
  const activeTime = timeFeatures(f, onsets);
  rhythmFeatures(f, onsets, grid);
  repetitionFeatures(f, onsets, grid, kind);
  pitchAndTechniqueFeatures(f, onsets);
  if (kind === 'piano') handFeatures(f, onsets, activeTime);
  else if (kind === 'drums') drumFeatures(f, onsets, activeTime, grid);
  else fretFeatures(f, onsets, activeTime);
  // Inverted forms, so every model weight is >= 0 ("more = harder").
  f.single_frac = 1 - f.chord_frac;
  f.novel_frac = 1 - f.repeat_frac;
  f.beat_novel_frac = 1 - f.beat_repeat_frac;
  if (kind !== 'piano' && kind !== 'drums') f.fretted_frac = 1 - f.open_frac;
  return f;
}
