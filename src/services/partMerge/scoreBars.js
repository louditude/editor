/**
 * The bar merge (barPlan.js) on an alphaTab score: what each track plays per bar, tracks that only copy another one,
 * and the merged tracks themselves (docs/flows/import-notation.md § Parts of several tracks).
 *
 * A merged track is built like the written-out repeats (scoreRepeats.js): the score goes through alphaTab's JSON, the
 * new track takes each bar whole from the track the plan picked for it, and the JSON becomes a score again. The new
 * track is added after the file's own tracks, which stay as they are: the chord pass reads them, and a part later added
 * from the song's score finds them.
 *
 * Plain ESM, no DOM and no store imports.
 */
import * as at from '@coderline/alphatab';
import { copyRawBendPoints } from '../bendCurve.js';
import { barKey } from './barPlan.js';

/** Links between notes: alphaTab finds them again in the copy, where the next note may be another one now. */
const NOTE_LINKS = [
  'tieoriginnoteid',
  'tiedestinationnoteid',
  'hammerpulloriginnoteid',
  'hammerpulldestinationnoteid',
  'slideoriginnoteid',
  'slidetargetnoteid',
  'sluroriginnoteid',
  'slurdestinationnoteid',
];

function notePitch(note) {
  if (note.isDead) return `x${note.string}`;
  if (note.isPercussion) return `p${note.percussionArticulation}`;
  return String(Number(note.realValue));
}

/** What one staff bar strikes: place in the bar (ticks) -> pitches; `tied` when a note rings over from before. */
function struckOf(bar, struck = new Map()) {
  let tied = false;
  for (const voice of bar?.voices ?? []) {
    for (const beat of voice.beats ?? []) {
      for (const note of beat.notes ?? []) {
        if (note.isTieDestination) {
          tied = true;
          continue;
        }
        const place = Number(beat.playbackStart) || 0;
        if (!struck.has(place)) struck.set(place, []);
        struck.get(place).push(notePitch(note));
      }
    }
  }
  return { struck, tied };
}

function sectionOf(masterBar) {
  return String(masterBar?.section?.text || masterBar?.section?.marker || '').trim();
}

/**
 * What a track does in each bar, every staff together (barPlan.js shape).
 *
 * @param {object} score - alphaTab score
 * @param {number} trackIndex
 * @returns {Array<{ played: boolean, held: boolean, key: number, section: string }>}
 */
export function barsOfScoreTrack(score, trackIndex) {
  const track = score.tracks[trackIndex];
  return score.masterBars.map((masterBar, index) => {
    const struck = new Map();
    let tied = false;
    for (const staff of track?.staves ?? []) {
      tied = struckOf(staff.bars[index], struck).tied || tied;
    }
    const played = struck.size > 0;
    return { played, held: !played && tied, key: barKey(struck), section: sectionOf(masterBar) };
  });
}

/** The open strings of a track's first staff, lowest first, and its capo: two tracks fit when both match. */
export function stringsOfScoreTrack(score, trackIndex) {
  const staff = score.tracks[trackIndex]?.staves?.[0];
  return {
    tuning: [...(staff?.tuning ?? [])].reverse(),
    capo: Number(staff?.capo) || 0,
  };
}

/** A staff's notes in order: bar, place in the bar, pitch (a dead or a drum note: its own mark). */
function staffNotes(staff) {
  const notes = [];
  (staff?.bars ?? []).forEach((bar, barIndex) => bar.voices.forEach((voice) => voice.beats.forEach((beat) => beat.notes.forEach((note) => {
    const pitch = note.isDead || note.isPercussion ? notePitch(note) : Number(note.realValue);
    notes.push({ at: `${barIndex}:${Number(beat.playbackStart) || 0}`, pitch });
  }))));
  return notes.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : String(a.pitch) < String(b.pitch) ? -1 : 1));
}

/** The same notes at the same places, all moved by one number of octaves (none included). */
function sameStaff(a, b) {
  if (a.length !== b.length) return false;
  const shift = typeof a[0]?.pitch === 'number' && typeof b[0]?.pitch === 'number' ? a[0].pitch - b[0].pitch : 0;
  if (shift % 12 !== 0) return false;
  return a.every((note, index) => note.at === b[index].at
    && (typeof note.pitch === 'number' ? note.pitch - b[index].pitch === shift : note.pitch === b[index].pitch));
}

function noteCount(track) {
  let count = 0;
  for (const staff of track?.staves ?? []) {
    for (const bar of staff.bars ?? []) {
      for (const voice of bar.voices ?? []) {
        for (const beat of voice.beats ?? []) count += beat.notes?.length ?? 0;
      }
    }
  }
  return count;
}

/**
 * Tracks that only repeat another one: every staff with notes is, note for note, a staff of the other track, maybe
 * moved by whole octaves (one shift for the whole staff): a "Print" copy of a piano written an octave lower, a
 * "Piano (LH)" that is the lower staff of "Piano (RH)".
 * The original is the track of the same kind with the most notes, at equal count the first.
 *
 * @param {object} score - alphaTab score
 * @param {Array<{ trackIndex: number, kind: string }>} tracks - the tracks to look at, with their kinds
 * @returns {Map<number, number>} copy's track index -> the original's
 */
export function trackCopies(score, tracks) {
  const facts = tracks
    .map(({ trackIndex, kind }) => {
      const track = score.tracks[trackIndex];
      const staves = (track?.staves ?? []).map(staffNotes).filter((notes) => notes.length > 0);
      return { trackIndex, kind, staves, notes: noteCount(track) };
    })
    .filter((fact) => fact.notes > 0);
  const outranks = (a, b) => a.notes > b.notes || (a.notes === b.notes && a.trackIndex < b.trackIndex);

  const copies = new Map();
  for (const copy of facts) {
    const original = facts
      .filter((other) => other !== copy && other.kind === copy.kind && outranks(other, copy))
      .filter((other) => copy.staves.every((notes) => other.staves.some((theirs) => sameStaff(notes, theirs))))
      .sort((a, b) => b.notes - a.notes || a.trackIndex - b.trackIndex)[0];
    if (original) copies.set(copy.trackIndex, original.trackIndex);
  }
  return copies;
}

function keepBend(from, to) {
  if (to) copyRawBendPoints(from, to);
}

function copyWithoutId(json) {
  const copy = new Map(json);
  copy.delete('id');
  return copy;
}

/**
 * Which notes of a source bar the merged track keeps, per voice and beat: every one, except (`tiesFromBefore` false)
 * the notes tied in from a bar that was not taken, and the ties on from those: nothing was struck for them to ring on
 * from.
 */
function keptMask(bar, tiesFromBefore) {
  const dropped = new Set();
  return bar.voices.map((voice) => voice.beats.map((beat) => beat.notes.map((note) => {
    if (tiesFromBefore || !note.isTieDestination) return true;
    const origin = note.tieOrigin;
    if (!origin || origin.beat.voice.bar !== bar || dropped.has(origin)) {
      dropped.add(note);
      return false;
    }
    return true;
  })));
}

/**
 * A bar of the merged track: the source's notes (`kept`: keptMask()), or only rests (`kept` null). A beat left without
 * notes is a rest.
 */
function copyBar(json, kept, leadsIntoNext = true) {
  return copyWithoutId(json).set('voices', json.get('voices').map((voice, v) => {
    const beats = voice.get('beats');
    return copyWithoutId(voice).set('beats', beats.map((beat, b) => {
      const copy = copyWithoutId(beat);
      const last = !leadsIntoNext && b === beats.length - 1;
      const notes = beat.get('notes')
        .filter((_, n) => Boolean(kept?.[v]?.[b]?.[n]))
        .map((note) => {
          const noteCopy = copyWithoutId(note);
          NOTE_LINKS.forEach((link) => noteCopy.delete(link));
          noteCopy.set('isslurdestination', false);
          if (last) {
            // The next bar is another track's: a hammer-on or a legato slide has nowhere to go.
            noteCopy.set('ishammerpullorigin', false);
            const slide = noteCopy.get('slideouttype');
            if (slide === at.model.SlideOutType.Shift || slide === at.model.SlideOutType.Legato) {
              noteCopy.set('slideouttype', at.model.SlideOutType.None);
            }
          }
          return noteCopy;
        });
      if (last) copy.set('islegatoorigin', false);
      if (!notes.length) {
        copy.delete('chordid');
        copy.set('text', null);
      }
      return copy.set('notes', notes);
    }));
  }));
}

/** The source notes a bar copy keeps, in order, for the bend points alphaTab's JSON does not carry. */
function keptNotes(bar, kept) {
  return bar.voices.map((voice, v) => voice.beats.map((beat, b) => beat.notes.filter((_, n) => kept[v][b][n])));
}

/**
 * The score with one new track per merge, each bar from the track its plan picked (null: a rest bar). The file's tracks
 * stay, in place.
 *
 * @param {object} score - alphaTab score, loaded (and written out, when the song counts its repeats so)
 * @param {Array<{ partIds: number[], plan: { sources: Array<number|null> }, name: string }>} merges - `partIds`: track
 *   indexes, the first is the head (its staves, sound and look)
 * @param {object} [settings] - the alphaTab settings the score was loaded with
 * @returns {{ score: object, trackIndexes: number[] }} the new score and each merge's track in it
 */
export function withMergedTracks(score, merges, settings = new at.Settings()) {
  if (!merges.length) return { score, trackIndexes: [] };
  const json = at.model.JsonConverter.scoreToJsObject(score);
  const tracksJson = json.get('tracks');
  const firstNew = tracksJson.length;
  /** Per new track: [staffIndex, barIndex, notes of the source per voice and beat] */
  const bends = [];

  merges.forEach(({ partIds, plan, name }) => {
    const head = tracksJson[partIds[0]];
    const headTrack = score.tracks[partIds[0]];
    const sources = plan.sources;
    const copies = [];
    const staves = head.get('staves').map((staffJson, staffIndex) => {
      const bars = staffJson.get('bars').map((headBar, bar) => {
        const source = sources[bar];
        const sourceBar = source === null ? null : tracksJson[source]?.get('staves')[staffIndex]?.get('bars')[bar];
        if (!sourceBar) return copyBar(headBar, null);
        const model = score.tracks[source].staves[staffIndex].bars[bar];
        const kept = keptMask(model, sources[bar - 1] === source);
        copies.push([staffIndex, bar, keptNotes(model, kept)]);
        return copyBar(sourceBar, kept, bar + 1 >= sources.length || sources[bar + 1] === source);
      });
      return new Map(staffJson).set('bars', bars);
    });
    bends.push(copies);
    tracksJson.push(new Map(head)
      .set('staves', staves)
      .set('name', name || headTrack?.name || '')
      .set('shortname', name || headTrack?.shortName || ''));
  });

  const merged = at.model.JsonConverter.jsObjectToScore(json, settings);
  // The file's own tracks: alphaTab's JSON keeps no bend points as the file has them.
  score.tracks.forEach((track, trackIndex) => track.staves.forEach((staff, staffIndex) => staff.bars.forEach((bar, barIndex) =>
    bar.voices.forEach((voice, v) => voice.beats.forEach((beat, b) => beat.notes.forEach((note, n) =>
      keepBend(note, merged.tracks[trackIndex].staves[staffIndex].bars[barIndex]?.voices[v]?.beats[b]?.notes[n])))))));
  bends.forEach((copies, index) => copies.forEach(([staffIndex, barIndex, voices]) => voices.forEach((beats, v) =>
    beats.forEach((notes, b) => notes.forEach((note, n) =>
      keepBend(note, merged.tracks[firstNew + index].staves[staffIndex].bars[barIndex]?.voices[v]?.beats[b]?.notes[n]))))));

  return { score: merged, trackIndexes: merges.map((_, index) => firstNew + index) };
}

/**
 * The sound of a part merged by bars: each run of bars has its track's GM program and name, switched at the start of
 * the rests before the run (presetsFromSchedule in src/tones/soundPresets.js).
 *
 * @param {Array<{ partId: number, startBar: number, switchBar: number }>} runs - sourceRuns(plan.sources)
 * @param {number[]} measureStarts - seconds per bar
 * @param {(partId: number) => { instrumentId: number|null, trackName: string }} soundOf
 */
export function runsSoundSchedule(runs, measureStarts, soundOf) {
  const startOf = (bar) => measureStarts[bar] ?? measureStarts[measureStarts.length - 1] ?? 0;
  return runs.map((run, index) => ({ ...soundOf(run.partId), time: index === 0 ? 0 : startOf(run.switchBar) }));
}
