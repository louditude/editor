/**
 * What the chord pass reads from an alphaTab score: the bar grid, every pitched track's notes in
 * concert pitch and the chord names written on its beats. Plain ESM that only walks the model (no
 * alphaTab import), so the Songsterr main process can use it too. See docs/reference/chord-names.md.
 *
 * Positions are score ticks (960 per quarter, 3840 per whole note), written order (repeats not unrolled).
 */
import { tuningShift } from './chordSymbols.js';

export const TICKS_PER_WHOLE = 3840;

/** Chord ids the chord pass writes: `lt-tab-<n>` (a name a person wrote), `lt-auto-<n>` (found by notes). */
export const CHORD_ID_TAB = 'lt-tab-';
export const CHORD_ID_DETECTED = 'lt-auto-';

export function isDetectedChordId(id) {
  return typeof id === 'string' && id.startsWith(CHORD_ID_DETECTED);
}

export function isOwnChordId(id) {
  return typeof id === 'string' && (id.startsWith(CHORD_ID_TAB) || id.startsWith(CHORD_ID_DETECTED));
}

const VOCAL_NAME = /\b(vocals?|voice|vox|singer|choir|lyrics?)\b/i;
const BASS_NAME = /\bbass\b/i;
const DRUM_NAME = /\bdrums?\b|\bpercussion\b/i;

/**
 * Role of a track for the chord pass: `drums` and `vocals` are left out of the harmony, `bass` notes
 * weigh more (they mark the root), the rest is `pitched`.
 */
export function trackRole(track) {
  const staff = track?.staves?.[0];
  if (track?.staves?.some((s) => s?.isPercussion)) return 'drums';
  const name = String(track?.name || '');
  const program = Number(track?.playbackInfo?.program);
  if (VOCAL_NAME.test(name) || (program >= 52 && program <= 54) || program === 85) return 'vocals';
  if (DRUM_NAME.test(name) && !BASS_NAME.test(name)) return 'drums';
  const tuning = Array.isArray(staff?.tuning) ? staff.tuning : [];
  if ((BASS_NAME.test(name) && !/drum/i.test(name)) || (program >= 32 && program <= 39)) return 'bass';
  if (tuning.length >= 4 && Math.max(...tuning) <= 48) return 'bass';
  return 'pitched';
}

/** Bar grid of a score in whole notes (the detector's unit). */
export function scoreBars(score) {
  return (score?.masterBars || []).map((masterBar) => ({
    start: masterBar.start / TICKS_PER_WHOLE,
    len: masterBar.calculateDuration() / TICKS_PER_WHOLE,
    sig: [masterBar.timeSignatureNumerator, masterBar.timeSignatureDenominator],
  }));
}

/**
 * Notes and chord names of one track.
 *
 * @param {object} track - alphaTab track (score finished)
 * @param {number} trackIndex
 * @param {{ extraCapo?: number }} [options] - semitones the file's pitches lack: a Songsterr capo
 *   (frets relative to the capo, the converter writes no staff capo)
 */
export function trackChordSource(track, trackIndex, { extraCapo = 0 } = {}) {
  const role = trackRole(track);
  const staff0 = track?.staves?.[0];
  const tuning = Array.isArray(staff0?.tuning) ? staff0.tuning.slice() : [];
  const capo = (Number(staff0?.capo) || 0) + (Number(extraCapo) || 0);
  const isString = tuning.length > 0 && !staff0?.isPercussion;
  const source = {
    trackIndex,
    name: String(track?.name || ''),
    role,
    tuning,
    capo,
    // Semitones between the names in this track's frame (shapes) and concert pitch.
    frameShift: isString ? capo + tuningShift(tuning, { bass: role === 'bass' }) : 0,
    notes: [],
    marks: [],
  };
  if (role === 'drums') return source;

  (track?.staves || []).forEach((staff, staffIndex) => {
    // Open notes by pitch, so a tied note extends the note it continues.
    const open = new Map();
    (staff?.bars || []).forEach((bar) => {
      const masterBar = bar.masterBar;
      const barStart = masterBar?.start ?? 0;
      (bar.voices || []).forEach((voice) => {
        (voice.beats || []).forEach((beat) => {
          const tick = barStart + (beat.playbackStart ?? beat.displayStart ?? 0);
          if (beat.chordId && beat.chord && !beat.graceType) {
            source.marks.push({
              tick,
              text: String(beat.chord.name || ''),
              id: String(beat.chordId),
              staffIndex,
              voiceIndex: voice.index,
            });
          }
          if (beat.isEmpty || beat.isRest || beat.graceType) return;
          const end = tick + (beat.playbackDuration || 0);
          (beat.notes || []).forEach((note) => {
            if (note.isDead) return;
            const pitch = Number(note.realValue) + (Number(extraCapo) || 0);
            if (!Number.isFinite(pitch)) return;
            const previous = open.get(pitch);
            if (note.isTieDestination && previous && previous.end >= tick - 1) {
              previous.end = Math.max(previous.end, end);
              return;
            }
            const entry = { start: tick, end, pitch, isBass: role === 'bass' };
            source.notes.push(entry);
            open.set(pitch, entry);
          });
        });
      });
    });
  });
  source.marks.sort((a, b) => a.tick - b.tick || a.staffIndex - b.staffIndex || a.voiceIndex - b.voiceIndex);
  return source;
}

/**
 * Chord sources of every track of a score.
 * @param {object} score
 * @param {{ extraCapoByTrack?: Map<number, number>|object }} [options]
 */
export function scoreChordSources(score, { extraCapoByTrack = null } = {}) {
  const capoOf = (index) => {
    if (!extraCapoByTrack) return 0;
    return extraCapoByTrack instanceof Map ? extraCapoByTrack.get(index) || 0 : extraCapoByTrack[index] || 0;
  };
  return (score?.tracks || []).map((track, index) => trackChordSource(track, index, { extraCapo: capoOf(index) }));
}

/**
 * Sources of another score (the Songsterr tracks that were not imported) as plain JSON with bar-relative
 * positions, so they can cross IPC and land on the imported score's own bar grid.
 */
export function toBarRelativeSources(sources, score) {
  const starts = (score?.masterBars || []).map((masterBar) => masterBar.start);
  const locate = (tick) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= tick) lo = mid;
      else hi = mid - 1;
    }
    return [lo, tick - (starts[lo] ?? 0)];
  };
  return sources
    .filter((source) => source.role !== 'drums' && (source.notes.length || source.marks.length))
    .map((source) => ({
      name: source.name,
      role: source.role,
      tuning: source.tuning,
      capo: source.capo,
      frameShift: source.frameShift,
      notes: source.notes.map((n) => {
        const [bar, offset] = locate(n.start);
        return [bar, offset, n.end - n.start, n.pitch];
      }),
      marks: source.marks.map((m) => {
        const [bar, offset] = locate(m.tick);
        return [bar, offset, m.text];
      }),
    }));
}

/** Bar-relative sources back to ticks of `score` (bars past its end are dropped). */
export function fromBarRelativeSources(relative, score) {
  const starts = (score?.masterBars || []).map((masterBar) => masterBar.start);
  const at = (bar, offset) => (bar < starts.length ? starts[bar] + offset : null);
  return (Array.isArray(relative) ? relative : []).map((source, index) => {
    const notes = [];
    for (const [bar, offset, length, pitch] of source.notes || []) {
      const start = at(bar, offset);
      if (start === null) continue;
      notes.push({ start, end: start + length, pitch, isBass: source.role === 'bass' });
    }
    const marks = [];
    for (const [bar, offset, text] of source.marks || []) {
      const tick = at(bar, offset);
      if (tick === null) continue;
      marks.push({ tick, text: String(text || ''), id: '', staffIndex: 0, voiceIndex: 0 });
    }
    return {
      trackIndex: -1 - index,
      name: String(source.name || ''),
      role: source.role || 'pitched',
      tuning: Array.isArray(source.tuning) ? source.tuning : [],
      capo: Number(source.capo) || 0,
      frameShift: Number(source.frameShift) || 0,
      notes,
      marks,
      extra: true,
    };
  });
}
