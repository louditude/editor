/**
 * Chord names of a song (game T-299): one timeline in concert pitch, from the chord names people wrote
 * in any track (each track's names first moved to concert pitch, checked against the notes) and, where
 * nobody wrote any, chords found from the notes. Each part then gets the names in its own frame: keys
 * in concert pitch, a guitar the shape its fingers play ("G (F)" in D standard, the concert name only
 * when the two differ). See docs/reference/chord-names.md.
 *
 * Plain ESM on the alphaTab model (the editor, the Songsterr CLI and Node tests).
 */
import * as alphaTab from '@coderline/alphatab';
import {
  chordPitchClasses,
  chordText,
  estimateKey,
  keyInFrame,
  mod12,
  parseChordSymbol,
  sameChord,
} from './chordSymbols.js';
import { detectChords } from './chordDetect.js';
import { chordFromPitches } from './chordShape.js';
import {
  CHORD_ID_DETECTED,
  CHORD_ID_TAB,
  TICKS_PER_WHOLE,
  fromBarRelativeSources,
  isDetectedChordId,
  isOwnChordId,
  scoreBars,
  scoreChordSources,
} from './chordSources.js';

/** A written chord holds at most this many bars when no other follows (then the notes decide). */
export const HOLD_BARS = 4;
/** How far after a written chord its notes are compared when checking the frame (2 whole notes). */
const FRAME_CHECK_TICKS = 2 * TICKS_PER_WHOLE;

const HARMONY_ROLES = new Set(['pitched', 'bass']);

/** Concert chord a name of ours stands for: "G (F)" -> F, a name without brackets as it is. */
function parseOwnName(text) {
  const m = /^(.+?)\s*\((.+)\)$/.exec(String(text || '').trim());
  const concert = m ? parseChordSymbol(m[2]) : null;
  if (concert) return concert;
  return parseChordSymbol(text);
}

/** How well chords fit the notes around them (higher is better). */
function frameFit(marks, notes, shift) {
  let score = 0;
  for (let i = 0; i < marks.length; i++) {
    const { tick, chord } = marks[i];
    if (chord.nc) continue;
    const end = Math.min(i + 1 < marks.length ? marks[i + 1].tick : Infinity, tick + FRAME_CHECK_TICKS);
    const h = new Array(12).fill(0);
    for (const n of notes) {
      if (n.start >= end) break;
      const a = Math.max(n.start, tick);
      const b = Math.min(n.end, end);
      if (b > a) h[mod12(n.pitch)] += b - a;
    }
    const total = h.reduce((x, y) => x + y, 0);
    if (total <= 0) continue;
    const pcs = chordPitchClasses(chord, shift);
    let inside = 0;
    pcs.forEach((pc) => {
      inside += h[pc];
    });
    score += inside / total + (h[mod12(chord.root + shift)] > 0 ? 0.25 : 0);
  }
  return score;
}

/**
 * Semitones from the names a track wrote to concert pitch. Only the conventions tabs use are tried:
 * concert (0), capo shapes (capo), shapes as if in E standard (tuning), both. The notes decide; a tie
 * keeps the earlier candidate (most tab authors name the sounding chord).
 */
export function writtenFrame(source, marks, harmonyNotes) {
  const tuningOnly = source.frameShift - source.capo;
  const candidates = [...new Set([0, source.capo, tuningOnly, source.frameShift].map((x) => Math.round(x)))];
  if (candidates.length === 1) return candidates[0];
  const own = source.notes.slice().sort((a, b) => a.start - b.start);
  const notes = own.length >= 8 ? own : harmonyNotes;
  let best = candidates[0];
  let bestScore = -Infinity;
  for (const k of candidates) {
    const s = frameFit(marks, notes, k);
    if (s > bestScore + 1e-9) {
      best = k;
      bestScore = s;
    }
  }
  return best;
}

function barStartTicks(score) {
  return (score?.masterBars || []).map((masterBar) => masterBar.start);
}

function songEndTick(score) {
  const bars = score?.masterBars || [];
  const last = bars[bars.length - 1];
  return last ? last.start + last.calculateDuration() : 0;
}

/** Tick where a mark in bar `barIndex` stops holding (HOLD_BARS later). */
function holdEnd(starts, tick, endTick) {
  let bar = 0;
  while (bar + 1 < starts.length && starts[bar + 1] <= tick) bar++;
  const target = bar + HOLD_BARS;
  return target < starts.length ? starts[target] : endTick;
}

/**
 * Chords a track marks but names in no way we read (Rocksmith's unnamed chord templates, an unknown
 * spelling), merged into its readable marks. The notes struck there decide: one pitch class (an octave)
 * or all inside the chord that holds → it goes on (a partial shape of it); otherwise the shape's own
 * chord (`chordFromPitches`), or, when the notes spell none, a break that ends the chord before so the
 * detector looks at the notes there.
 *
 * @param {object} source - trackChordSource()
 * @param {Array<object>} marks - its readable marks in concert pitch, sorted, one per tick
 * @param {Array<{ tick: number }>} unread - its marks without a readable name
 * @returns {Array<object>} marks plus `{ tick, chord, written: null, shape: true }` and `{ tick, break: true }`
 */
function withShapeMarks(source, marks, unread, starts, endTick) {
  if (!unread.length) return marks;
  const named = new Set(marks.map((m) => m.tick));
  const ticks = [...new Set(unread.map((m) => m.tick))].filter((tick) => !named.has(tick)).sort((a, b) => a - b);
  const struck = new Map();
  for (const n of source.notes) {
    if (!struck.has(n.start)) struck.set(n.start, []);
    struck.get(n.start).push(n.pitch);
  }
  const out = [];
  let next = 0;
  for (const tick of ticks) {
    while (next < marks.length && marks[next].tick < tick) out.push(marks[next++]);
    const pitches = struck.get(tick) || [];
    // One pitch class (a single note, an octave) names nothing and ends nothing.
    if (new Set(pitches.map(mod12)).size < 2) continue;
    const last = out[out.length - 1];
    const holding = last && !last.break && !last.chord.nc && holdEnd(starts, last.tick, endTick) > tick ? last.chord : null;
    if (holding) {
      const tones = chordPitchClasses(holding);
      if (pitches.every((pitch) => tones.has(mod12(pitch)))) continue;
    }
    const chord = chordFromPitches(pitches);
    out.push(chord ? { tick, chord, written: null, shape: true } : { tick, break: true });
  }
  while (next < marks.length) out.push(marks[next++]);
  return out;
}

/**
 * The song's chord timeline in concert pitch.
 *
 * @param {object} score - alphaTab score
 * @param {Array<object>} sources - scoreChordSources() (+ fromBarRelativeSources())
 * @param {{ detect?: boolean }} [options] - false: written names only
 * @returns {{ entries: Array<{ tick: number, chord: object, source: 'tab'|'detected', written: { text: string, frame: number }|null }>, key: { tonic: number, minor: boolean }|null }}
 */
export function buildChordTimeline(score, sources, { detect = true } = {}) {
  const starts = barStartTicks(score);
  const endTick = songEndTick(score);
  const harmonyNotes = sources
    .filter((source) => HARMONY_ROLES.has(source.role))
    .flatMap((source) => source.notes)
    .sort((a, b) => a.start - b.start);

  const histogram = new Array(12).fill(0);
  harmonyNotes.forEach((n) => {
    histogram[mod12(n.pitch)] += n.end - n.start;
  });
  const key = estimateKey(histogram);

  // Written names per track, in concert pitch.
  const perSource = [];
  for (const source of sources) {
    if (source.role === 'drums' || !source.marks.length) continue;
    const own = [];
    const foreign = [];
    const unread = [];
    for (const mark of source.marks) {
      if (isDetectedChordId(mark.id)) continue;
      if (isOwnChordId(mark.id)) {
        const chord = parseOwnName(mark.text);
        if (chord) own.push({ tick: mark.tick, chord, written: null });
        continue;
      }
      const chord = parseChordSymbol(mark.text);
      if (chord) foreign.push({ tick: mark.tick, chord });
      else unread.push(mark);
    }
    let marks = own;
    if (foreign.length) {
      const k = writtenFrame(source, foreign, harmonyNotes);
      marks = marks.concat(
        foreign.map(({ tick, chord }) => ({
          tick,
          chord: chord.nc ? chord : { ...chord, root: mod12(chord.root + k), bass: mod12(chord.bass + k) },
          written: chord.nc ? null : { text: chord.text, frame: k },
        }))
      );
    }
    // One mark per position (two voices of a staff may both carry it).
    marks.sort((a, b) => a.tick - b.tick);
    const unique = marks.filter((m, i) => i === 0 || m.tick !== marks[i - 1].tick);
    // Shapes a guitar or keys track marks without a name we read; a bass's double stops name nothing.
    const all = source.role === 'pitched' ? withShapeMarks(source, unique, unread, starts, endTick) : unique;
    if (all.some((m) => !m.break)) perSource.push(all);
  }

  // The track with the most names leads; others fill the bars it leaves open. A name holds until the
  // track's next mark (a break too), HOLD_BARS bars at most: `until`.
  perSource.sort((a, b) => b.filter((m) => !m.break).length - a.filter((m) => !m.break).length);
  const covered = [];
  const isCovered = (tick) => covered.some(([a, b]) => tick >= a && tick < b);
  let accepted = [];
  for (const marks of perSource) {
    const taken = new Set(marks.filter((m) => !m.break && !isCovered(m.tick)));
    marks.forEach((m, i) => {
      if (!taken.has(m)) return;
      const next = i + 1 < marks.length ? marks[i + 1].tick : endTick;
      m.until = Math.min(next, holdEnd(starts, m.tick, endTick));
      covered.push([m.tick, m.until]);
    });
    accepted = accepted.concat([...taken].map((m) => ({ ...m, source: 'tab' })));
  }
  accepted.sort((a, b) => a.tick - b.tick);

  let entries = accepted;
  if (detect && harmonyNotes.length) {
    // Open stretches: from the first note to the end, minus what the written names hold.
    const firstNote = harmonyNotes[0].start;
    const holds = accepted.map((m, i) => [
      m.tick,
      Math.min(i + 1 < accepted.length ? accepted[i + 1].tick : endTick, m.until),
    ]);
    const open = [];
    let cursor = firstNote;
    for (const [a, b] of holds) {
      if (a > cursor) open.push([cursor, a]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < endTick) open.push([cursor, endTick]);

    if (open.length) {
      const toWhole = (n) => ({ start: n.start / TICKS_PER_WHOLE, end: n.end / TICKS_PER_WHOLE, pitch: n.pitch, isBass: n.isBass });
      const segments = detectChords(harmonyNotes.map(toWhole), scoreBars(score));
      const detected = [];
      for (const seg of segments) {
        const t0 = Math.round(seg.t0 * TICKS_PER_WHOLE);
        const t1 = Math.round(seg.t1 * TICKS_PER_WHOLE);
        for (const [a, b] of open) {
          const from = Math.max(a, t0);
          if (from < Math.min(b, t1)) {
            detected.push({
              tick: from,
              chord: { root: seg.root, bass: seg.bass ?? seg.root, intervals: seg.intervals, suffix: seg.suffix },
              written: null,
              source: 'detected',
            });
          }
        }
      }
      entries = accepted.concat(detected).sort((a, b) => a.tick - b.tick);
    }
  }

  // Only changes: a chord equal to the one before is dropped.
  const out = [];
  for (const entry of entries) {
    const top = out[out.length - 1];
    if (top && top.tick === entry.tick) {
      if (top.source === 'detected' && entry.source === 'tab') out[out.length - 1] = entry;
      continue;
    }
    if (top && sameChord(top.chord, entry.chord)) continue;
    out.push(entry);
  }
  return { entries: out, key };
}

/** Name of a timeline chord in a pitch frame (0 = concert). */
export function chordNameInFrame(entry, frame, key) {
  const { chord, written } = entry;
  if (chord.nc) return 'N.C.';
  const inFrame = (shift) =>
    written && mod12(written.frame - shift) === 0
      ? written.text
      : chordText(chord, -shift, keyInFrame(key, shift));
  const concert = inFrame(0);
  if (mod12(frame) === 0) return concert;
  return `${inFrame(frame)} (${concert})`;
}

function trackMeanPitch(track) {
  let sum = 0;
  let count = 0;
  (track?.staves || []).forEach((staff) =>
    (staff.bars || []).forEach((bar) =>
      (bar.voices || []).forEach((voice) =>
        (voice.beats || []).forEach((beat) =>
          (beat.notes || []).forEach((note) => {
            const p = Number(note.realValue);
            if (Number.isFinite(p)) {
              sum += p;
              count++;
            }
          })
        )
      )
    )
  );
  return count ? sum / count : 0;
}

/** Beats of a staff with their score tick, voice 0 first. */
function staffBeats(staff) {
  const list = [];
  (staff?.bars || []).forEach((bar) => {
    const barStart = bar.masterBar?.start ?? 0;
    (bar.voices || []).forEach((voice) => {
      (voice.beats || []).forEach((beat) => {
        if (beat.graceType) return;
        list.push({
          beat,
          staff,
          voice: voice.index,
          tick: barStart + (beat.playbackStart ?? beat.displayStart ?? 0),
          played: !beat.isEmpty && (beat.notes || []).some((note) => !note.isTieDestination),
        });
      });
    });
  });
  return list.sort((a, b) => a.tick - b.tick || a.voice - b.voice);
}

function clearChords(track) {
  const originals = new Map();
  (track?.staves || []).forEach((staff) => {
    (staff.bars || []).forEach((bar) =>
      (bar.voices || []).forEach((voice) =>
        (voice.beats || []).forEach((beat) => {
          if (beat.chordId) {
            const chord = staff.chords?.get?.(beat.chordId) ?? null;
            if (chord) originals.set(beat, chord);
            beat.chordId = null;
          }
        })
      )
    );
    if (staff.chords) staff.chords = new Map();
  });
  return originals;
}

/**
 * Writes the timeline onto the tracks of the parts, each in its frame. Earlier chords of those tracks
 * are replaced. A chord goes on the first staff (display order) that plays a note at its position, else
 * on the next note before the following chord; a part that plays nothing new over a chord gets none
 * (the game shows names on notes, and a chord on a whole-bar rest does not survive the GP7 export).
 *
 * @param {object} score
 * @param {{ entries: Array<object>, key: object|null }} timeline
 * @param {Array<{ trackIndexes: number[], frameShift: number }>} targets
 * @returns {number[]} chords written per target
 */
export function writeChordTimeline(score, timeline, targets) {
  return targets.map((target) => {
    const tracks = (target.trackIndexes || []).map((index) => score.tracks?.[index]).filter(Boolean);
    if (!tracks.length) return 0;
    const ordered = tracks.length > 1 ? tracks.slice().sort((a, b) => trackMeanPitch(b) - trackMeanPitch(a)) : tracks;
    const originals = new Map();
    tracks.forEach((track) => clearChords(track).forEach((chord, beat) => originals.set(beat, chord)));

    const staves = ordered.flatMap((track) => track.staves || []);
    const beatsByStaff = staves.map((staff) => staffBeats(staff));
    const ids = new Map();
    let written = 0;
    let lastName = null;

    timeline.entries.forEach((entry, i) => {
      const next = i + 1 < timeline.entries.length ? timeline.entries[i + 1].tick : Infinity;
      const name = chordNameInFrame(entry, target.frameShift, timeline.key);
      // A chord this part skipped (nothing played over it) leaves the one before: no repeat.
      if (name === lastName) return;
      let pick = null;
      for (const beats of beatsByStaff) {
        pick = beats.find((b) => b.tick === entry.tick && b.played) ?? null;
        if (pick) break;
      }
      if (!pick) {
        for (const beats of beatsByStaff) {
          const candidate = beats.find((b) => b.tick > entry.tick && b.tick < next && b.played);
          if (candidate && (!pick || candidate.tick < pick.tick)) pick = candidate;
        }
      }
      if (!pick) return;

      lastName = name;
      const prefix = entry.source === 'detected' ? CHORD_ID_DETECTED : CHORD_ID_TAB;
      const idKey = `${prefix}${name}`;
      const perStaff = ids.get(pick.staff) ?? new Map();
      ids.set(pick.staff, perStaff);
      let id = perStaff.get(idKey);
      if (!id) {
        id = `${prefix}${perStaff.size + 1}`;
        perStaff.set(idKey, id);
        const chord = new alphaTab.model.Chord();
        chord.name = name;
        chord.showName = true;
        chord.showDiagram = false;
        chord.showFingering = false;
        // The file's own diagram stays when its name is the one written here.
        const original = originals.get(pick.beat);
        if (original && entry.source === 'tab' && original.strings?.length) {
          chord.firstFret = original.firstFret;
          chord.strings = original.strings.slice();
          chord.barreFrets = (original.barreFrets || []).slice();
          chord.showDiagram = original.showDiagram;
          chord.showFingering = original.showFingering;
        }
        pick.staff.addChord(id, chord);
      }
      pick.beat.chordId = id;
      written++;
    });
    return written;
  });
}

/**
 * The whole chord pass on a loaded score: reads every track (plus `extraSources`, the Songsterr tracks
 * that were not imported), builds the timeline and writes the parts' tracks.
 *
 * @param {object} score - alphaTab score (finished)
 * @param {object} options
 * @param {Array<{ trackIndexes: number[], kind: 'guitar'|'piano' }>} options.targets - parts that show chords
 * @param {Array<object>} [options.extraSources] - toBarRelativeSources() of other tracks
 * @param {Map<number, number>|object} [options.extraCapoByTrack] - capo the file's pitches lack, by track
 * @param {boolean} [options.detect] - fill the open stretches with chords found from the notes
 * @returns {{ tab: number, shape: number, detected: number, detectedNames: string[], written: number[], changed: boolean, key: object|null }}
 */
export function applySongChords(score, { targets, extraSources = [], extraCapoByTrack = null, detect = true }) {
  const sources = scoreChordSources(score, { extraCapoByTrack });
  const extra = fromBarRelativeSources(extraSources, score);
  const timeline = buildChordTimeline(score, sources.concat(extra), { detect });

  const before = targets.reduce(
    (sum, target) =>
      sum + (target.trackIndexes || []).reduce((s, index) => s + (sources[index]?.marks.length || 0), 0),
    0
  );
  const resolved = targets.map((target) => ({
    trackIndexes: target.trackIndexes,
    frameShift: target.kind === 'guitar' ? sources[target.trackIndexes?.[0]]?.frameShift ?? 0 : 0,
  }));
  const written = writeChordTimeline(score, timeline, resolved);

  const detectedNames = [];
  timeline.entries.forEach((entry) => {
    if (entry.source !== 'detected') return;
    const name = chordNameInFrame(entry, 0, timeline.key);
    if (!detectedNames.includes(name)) detectedNames.push(name);
  });
  const anyWritten = written.some((count) => count > 0);
  return {
    tab: timeline.entries.filter((entry) => entry.source === 'tab').length,
    // Of those, named from the notes of a shape the tab marks without a name we read.
    shape: timeline.entries.filter((entry) => entry.shape).length,
    detected: anyWritten ? timeline.entries.filter((entry) => entry.source === 'detected').length : 0,
    detectedNames: anyWritten ? detectedNames : [],
    written,
    changed: before > 0 || anyWritten,
    key: timeline.key,
  };
}
