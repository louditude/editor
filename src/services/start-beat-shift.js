/**
 * Start-beat shift — detect and fix a bar grid that is rotated relative to the music.
 *
 * Some (modded) charts author the measure grid so bar lines fall a whole beat off the real
 * downbeat: the notes still play at the right audio time, but the score groups each bar with
 * a slice of the neighbouring bar and the metronome accents the wrong beat. The fingerprint
 * is a SQUEEZED first bar — the leading (silent count-in) bar is shorter than the rest,
 * because the authoring tool clamped the pre-audio downbeat to t=0.
 *
 * The fix must happen BEFORE the GP5 conversion, because the AlphaTab score/partitura is
 * built from the GP5: we rotate which ebeats are bar starts (Measure>=0) on the Song2014
 * model, so getBars() regroups every bar correctly. The notes keep their times; only the bar
 * lines move. The integer amount is NOT recoverable from the file (notes, sections, phrases
 * are all self-consistent within the authored grid), so it is a human call — detect only
 * gates the dialog, and `guess*` is just an editable suggestion.
 */

const SQUEEZE_RATIO_THRESHOLD = 0.9; // first bar duration / median bar duration below this = squeezed

function isNum(v) {
  return Number.isFinite(v);
}

/**
 * Detect the squeeze from a flat array of bar-downbeat times (seconds). Run this on the
 * UN-trimmed source grid (referenceMeasureStarts) BEFORE cutSilence removes the empty
 * leading bars — otherwise the squeezed first bar is gone and the signal is lost. The
 * signal is the first bar's DURATION vs the median bar duration.
 *
 * @param {number[]} measureStarts
 * @returns {{ squeezed:boolean, ratio:number, firstBarDur:number, realBarDur:number }|null}
 */
export function detectStartBeatShiftFromStarts(measureStarts) {
  const s = (Array.isArray(measureStarts) ? measureStarts : []).map(Number).filter(isNum);
  if (s.length < 5) return null;
  const durs = [];
  for (let i = 1; i < s.length; i++) durs.push(s[i] - s[i - 1]);
  const firstBarDur = durs[0];
  const ref = durs.slice(1, 33).filter((d) => d > 1e-4).sort((a, b) => a - b);
  if (!isNum(firstBarDur) || firstBarDur <= 1e-4 || !ref.length) return null;
  const realBarDur = ref[ref.length >> 1];
  const ratio = firstBarDur / realBarDur;
  return { squeezed: ratio < SQUEEZE_RATIO_THRESHOLD, ratio, firstBarDur, realBarDur };
}

/**
 * Best-effort pre-fill for the dialog: the whole-beat shift that lands the first played
 * note on its bar's downbeat (assumes the song starts on "1"). Recovers the integer shift
 * only when that holds (matches the "off by N beats" cases); pickup-starting songs guess
 * wrong, so it is just an editable suggestion.
 *
 * @param {number[]} measureStarts bar-downbeat times (seconds)
 * @param {number} firstNoteTime first played note time (seconds), same time base
 * @param {number} [beatsPerBar=4]
 * @returns {number} non-negative whole-beat guess (0 when unknown)
 */
export function guessStartBeatShiftFromStarts(measureStarts, firstNoteTime, beatsPerBar = 4) {
  const s = (Array.isArray(measureStarts) ? measureStarts : []).map(Number).filter(isNum);
  const t = Number(firstNoteTime);
  if (s.length < 2 || !isNum(t)) return 0;
  let bar = 0;
  for (let i = 0; i < s.length - 1; i++) {
    if (t >= s[i] && t < s[i + 1]) { bar = i; break; }
  }
  const start = s[bar];
  const end = s[bar + 1] ?? (start + (s[bar] - s[bar - 1] || 1));
  const phaseBeats = ((t - start) / (end - start || 1)) * beatsPerBar;
  const g = Math.round(phaseBeats) % beatsPerBar;
  return g < 0 ? g + beatsPerBar : g;
}

/**
 * Rotate which ebeats are bar starts by `beatsToShift` beats, on a Song2014 `Ebeats` array
 * (each `{ Time, Measure, Beat }`; a bar starts where `Measure >= 0`). Positive = shift the
 * bar lines LATER relative to the beats/notes (the usual fix for an early-clamped grid):
 * the new downbeat pattern is the old one translated by N, so bar lengths are preserved and
 * the first N (orphan, pre-downbeat) beats — including the clamped squeeze beat — are dropped
 * by getBars(). Returns a fresh, time-sorted array; the caller assigns it back to song.Ebeats.
 *
 * @param {Array<{Time:number, Measure:number, Beat:number}>} ebeats
 * @param {number} beatsToShift
 * @returns {Array<{Time:number, Measure:number, Beat:number}>}
 */
export function shiftSongEbeats(ebeats, beatsToShift) {
  const n = Math.trunc(Number(beatsToShift) || 0);
  if (!Array.isArray(ebeats) || ebeats.length === 0 || n === 0) return ebeats;
  const sorted = ebeats.slice().sort((a, b) => Number(a.Time) - Number(b.Time));
  const oldDown = sorted.map((e) => Number(e.Measure ?? -1) >= 0);
  let measureNo = 0;
  let beatInBar = 0;
  return sorted.map((e, i) => {
    const src = i - n;
    const isDown = src >= 0 && src < sorted.length && oldDown[src];
    if (isDown) {
      beatInBar = 1;
      return { ...e, Measure: measureNo++, Beat: 0 };
    }
    return { ...e, Measure: -1, Beat: beatInBar++ };
  });
}
