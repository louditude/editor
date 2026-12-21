/**
 * Writes the repeats of a score out: every bar stands in the score as often as it is played, in playing order.
 *
 * Bar i of a song's grid (`_beats`) is bar i of every part and of the sheet, and time only goes forward
 * (docs/flows/import-notation.md, docs/integration/game-contract.md). A bar played twice therefore has to be two bars,
 * or the second pass has no notes and no bars. The order comes from alphaTab's player, which knows repeats, alternate
 * endings and the D.C. / D.S. / Coda / Fine jumps. Bars that say "play the last bar(s) again" (simile marks) get the
 * notes of those bars.
 */
import * as at from '@coderline/alphatab';
import { copyRawBendPoints } from './bendCurve.js';
import { ScoreDataExtractor } from './ScoreDataExtractor.js';
import { loadScoreHeadless, tickLookupOf } from '../utils/loadScoreHeadless.js';

const TICKS_PER_WHOLE = 3840;

/**
 * Links between notes are left out of the copies: alphaTab finds them again, the next note may be another one now.
 * Slurs it does not find again (MusicXML has them): copySlurs() links the copies.
 */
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

/** Indexes of the written bars in the order they are played. */
function playedOrder(score, settings) {
  const handler = new at.midi.AlphaSynthMidiFileHandler(new at.midi.MidiFile());
  const generator = new at.midi.MidiFileGenerator(score, settings, handler);
  generator.generate();
  return generator.tickLookup.masterBars.map((lookup) => lookup.masterBar.index);
}

/** The bar whose notes a bar plays: another one for a simile mark (the rule of alphaTab's MidiFileGenerator). */
function soundingBar(bar) {
  const { SimileMark } = at.model;
  if (bar.simileMark === SimileMark.None) return bar;
  const source = bar.simileMark === SimileMark.Simple ? bar.previousBar : bar.previousBar?.previousBar;
  return source ? soundingBar(source) : bar;
}

/** Does the pitch a tied note goes on with sound at the end of the bar played before it? */
function isHeldFrom(bar, voiceIndex, note) {
  const beats = bar?.voices[voiceIndex]?.beats || [];
  for (let i = beats.length - 1; i >= 0; i--) {
    const held = note.isStringed ? beats[i].getNoteOnString(note.string) : beats[i].getNoteWithRealValue(note.realValue);
    if (held) return held.realValue === note.realValue;
  }
  return false;
}

/** alphaTab's JSON (a Map per object) without the id, so the copy gets one of its own. */
function copyWithoutId(json) {
  const copy = new Map(json);
  copy.delete('id');
  return copy;
}

/**
 * @param {Map} json - the written bar
 * @param {Map} soundingJson - the bar whose notes it plays (the same one without a simile mark)
 * @param {object} sounding - that bar in the score
 * @param {object|null} jumpedFrom - the bar played before when it is not the one written before
 */
function copyBar(json, soundingJson, sounding, jumpedFrom) {
  const copyNote = (note, model, voiceIndex) => {
    const copy = copyWithoutId(note);
    NOTE_LINKS.forEach((link) => copy.delete(link));
    // Without its origin a slur's end breaks the drawing of the staff (alphaTab reads `slurOrigin.id`).
    copy.set('isslurdestination', false);
    const tiedOver = model.isTieDestination && model.tieOrigin?.beat.voice.bar !== sounding;
    if (jumpedFrom && tiedOver && !isHeldFrom(jumpedFrom, voiceIndex, model)) copy.set('istiedestination', false);
    return copy;
  };
  const copy = copyWithoutId(json);
  copy.set('similemark', at.model.SimileMark.None);
  copy.set('voices', soundingJson.get('voices').map((voice, v) => copyWithoutId(voice)
    .set('beats', voice.get('beats').map((beat, b) => copyWithoutId(beat)
      .set('notes', beat.get('notes').map((note, n) => copyNote(note, sounding.voices[v].beats[b].notes[n], v)))))));
  return copy;
}

/**
 * The slurs of the written score on the written-out one: on every pass that plays the bars from the slur's first note
 * to its last one after each other. A slur over a repeat's end goes to the bar after it only on the last pass.
 */
function copySlurs(staves, playedStaves, playedBars) {
  staves.forEach((staff, staffIndex) => {
    const sourceOf = (index) => soundingBar(staff.bars[playedBars[index]]);
    playedBars.forEach((_, index) => {
      const source = sourceOf(index);
      source.voices.forEach((voice, v) => voice.beats.forEach((beat, b) => beat.notes.forEach((note, n) => {
        const end = note.slurDestination;
        const ahead = end ? end.beat.voice.bar.index - source.index : -1;
        if (ahead < 0) return;
        for (let step = 1; step <= ahead; step++) {
          if (index + step >= playedBars.length || sourceOf(index + step).index !== source.index + step) return;
        }
        const bars = playedStaves[staffIndex].bars;
        const from = bars[index]?.voices[v]?.beats[b]?.notes[n];
        const to = bars[index + ahead]?.voices[end.beat.voice.index]?.beats[end.beat.index]?.notes[end.index];
        if (!from || !to) return;
        from.slurDestination = to;
        to.slurOrigin = from;
        to.isSlurDestination = true;
      })));
    });
  });
}

/** A master bar without its repeat signs. */
function copyMasterBar(json, masterBar, isFirst) {
  const copy = new Map(json)
    .set('isrepeatstart', false)
    .set('repeatcount', 0)
    .set('alternateendings', 0);
  copy.delete('directions');
  // The recording inside a Guitar Pro 8 file names a bar by its pass; nothing here reads those points.
  copy.delete('syncpoints');
  if (masterBar.isAnacrusis && !isFirst) {
    // Only a score's first bar can be a pickup: played again, it is a short bar.
    const ticks = masterBar.calculateDuration();
    const denominator = [4, 8, 16, 32].find((value) => ticks % (TICKS_PER_WHOLE / value) === 0);
    if (denominator) {
      copy.set('isanacrusis', false)
        .set('timesignaturecommon', false)
        .set('timesignaturedenominator', denominator)
        .set('timesignaturenumerator', (ticks * denominator) / TICKS_PER_WHOLE);
    }
  }
  return copy;
}

/**
 * @param {object} score - alphaTab score, loaded
 * @param {object} [settings] - the alphaTab settings it was loaded with
 * @returns {{ score: object, playedBars: number[] }|null} the written-out score and which written bar each of its bars
 *   is; null when the score is played as it stands
 */
export function writeOutRepeats(score, settings = new at.Settings()) {
  const hasSigns = score.masterBars.some((bar) => bar.repeatCount > 1 || bar.alternateEndings > 0 || bar.directions?.size > 0);
  const staves = score.tracks.flatMap((track) => track.staves);
  const hasSimiles = staves.some((staff) => staff.bars.some((bar) => soundingBar(bar) !== bar));
  if (!hasSigns && !hasSimiles) return null;
  const playedBars = playedOrder(score, settings);
  if (!hasSimiles && playedBars.length === score.masterBars.length && playedBars.every((bar, index) => bar === index)) return null;

  const json = at.model.JsonConverter.scoreToJsObject(score);
  const masterBars = json.get('masterbars');
  json.set('masterbars', playedBars.map((bar, index) => copyMasterBar(masterBars[bar], score.masterBars[bar], index === 0)));
  json.get('tracks').flatMap((track) => track.get('staves')).forEach((staffJson, staffIndex) => {
    const { bars } = staves[staffIndex];
    const written = staffJson.get('bars');
    staffJson.set('bars', playedBars.map((bar, index) => {
      const sounding = soundingBar(bars[bar]);
      const before = playedBars[index - 1];
      return copyBar(written[bar], written[sounding.index], sounding, index && before !== bar - 1 ? soundingBar(bars[before]) : null);
    }));
  });

  const played = at.model.JsonConverter.jsObjectToScore(json, settings);
  copySlurs(staves, played.tracks.flatMap((track) => track.staves), playedBars);
  played.tracks.flatMap((track) => track.staves).forEach((staff, staffIndex) => staff.bars.forEach((bar, index) => {
    const sounding = soundingBar(staves[staffIndex].bars[playedBars[index]]);
    bar.voices.forEach((voice, v) => voice.beats.forEach((beat, b) => beat.notes.forEach((note, n) =>
      copyRawBendPoints(sounding.voices[v].beats[b].notes[n], note))));
  }));
  return { score: played, playedBars };
}

/**
 * A recording's bar times for a written-out score. A list with one time per written bar (where its first pass starts)
 * leaves the later passes open: the score's own tempo places them between the bars around them.
 *
 * @param {number[]} barStarts - seconds, per played bar or per written bar
 * @param {number[]} playedBars - writeOutRepeats()'s
 * @param {number[]} scoreStarts - where the score's own tempo starts every played bar, seconds
 * @returns {number[]} seconds per played bar
 */
export function playedBarStarts(barStarts, playedBars, scoreStarts) {
  if (barStarts.length >= playedBars.length) return barStarts;
  const known = playedBars
    .map((bar, index) => ({ bar, index }))
    .filter(({ bar, index }) => bar < barStarts.length && playedBars.indexOf(bar) === index);
  if (known.length < 2) return barStarts;
  return scoreStarts.map((start, index) => {
    const next = known.findIndex((entry) => entry.index >= index);
    const right = next < 0 ? known.length - 1 : Math.max(1, next);
    const [from, to] = [known[right - 1], known[right]];
    const share = (start - scoreStarts[from.index]) / (scoreStarts[to.index] - scoreStarts[from.index]);
    return barStarts[from.bar] + (barStarts[to.bar] - barStarts[from.bar]) * share;
  });
}

/** A time this close before a bar line belongs to that bar (seconds): importers round their times to 1 ms. */
const BAR_EDGE = 0.002;
const ms = (value) => Math.round(value * 1000) / 1000;

/** Length of bar `index` of a bar grid; the last bar is as long as the one before it. */
function barLength(starts, index) {
  const next = starts[index + 1];
  const previous = starts[index - 1];
  return Number.isFinite(next) ? next - starts[index] : Number.isFinite(previous) ? starts[index] - previous : 0;
}

/** The bar a time stands in and its share of that bar; null before the first bar. */
function placeOnBars(time, starts) {
  if (!starts?.length || !Number.isFinite(time) || time < starts[0] - BAR_EDGE) return null;
  let bar = 0;
  while (bar + 1 < starts.length && starts[bar + 1] <= time + BAR_EDGE) bar += 1;
  const length = barLength(starts, bar);
  return { bar, share: length > 0 ? (time - starts[bar]) / length : 0 };
}

const timeOnBar = (starts, index, share) => starts[index] + share * barLength(starts, index);
const scaled = (value, starts, index, fromStarts, bar) => {
  const from = barLength(fromStarts, bar);
  return from > 0 ? (value * barLength(starts, index)) / from : value;
};

/**
 * Times of a song given on the written bars of its score, on every pass of their bars: an importer's lyrics and
 * preset changes when its bar times are one per written bar (or none) and the editor wrote the repeats out. Without
 * it they stood in the first pass only (game T-478).
 *
 * @param {number[]} playedBars - writeOutRepeats()'s
 * @param {{ from: number[], to: number[] }} recording - seconds per written bar the times are on, and per played bar
 * @param {{ from: number[], to: number[] }} [score] - the same on the score's own tempo, for `originalTime`
 */
export function timesOnEveryPass(playedBars, recording, score = recording) {
  const passes = [];
  playedBars.forEach((bar, index) => (passes[bar] ??= []).push(index));
  return {
    /** A preset change, once per pass of its bar. One at the start (the starting sound) or before it stays once. */
    change(time) {
      if (!(time > recording.from[0] + BAR_EDGE)) return [time];
      const place = placeOnBars(time, recording.from);
      return (passes[place.bar] ?? []).map((index) => ms(timeOnBar(recording.to, index, place.share)));
    },
    /** A lyric syllable, once per pass of its bar; placed by its score time when it has one. Before the first bar: once. */
    syllable(syllable) {
      const original = Number(syllable.originalTime);
      const hasOriginal = Number.isFinite(original);
      const place = hasOriginal ? placeOnBars(original, score.from) : placeOnBars(Number(syllable.time), recording.from);
      if (!place) return [syllable];
      return (passes[place.bar] ?? []).map((index) => {
        const copy = {
          ...syllable,
          time: ms(timeOnBar(recording.to, index, place.share)),
          duration: ms(scaled(Number(syllable.duration) || 0, recording.to, index, recording.from, place.bar)),
        };
        if (hasOriginal) {
          copy.originalTime = ms(timeOnBar(score.to, index, place.share));
          copy.originalDuration = ms(scaled(Number(syllable.originalDuration) || 0, score.to, index, score.from, place.bar));
        }
        return copy;
      });
    },
  };
}

/**
 * timesOnEveryPass() for an importer's song draft: the bar grids come from its score file, the one the importer timed
 * its lyrics and preset changes on (alphaTab times a written bar at its first pass), and the same file written out.
 *
 * @param {Uint8Array} bytes - the draft's score file
 * @param {number[]} playedBars - writeOutRepeats()'s for that score, as the editor loaded it
 * @param {number[]} barStarts - the draft's: seconds per written bar, or none (then the score's own tempo)
 * @returns {ReturnType<typeof timesOnEveryPass>|null} null when the score is played as it stands
 */
export function draftTimesOnEveryPass(bytes, playedBars, barStarts) {
  const extractor = new ScoreDataExtractor();
  const startsOf = (score, tickCache) => extractor.extractBeats(score, tickCache).map((bar) => Number(bar.data[0]));
  const written = loadScoreHeadless(bytes);
  const out = writeOutRepeats(written.score, written.settings);
  if (!out || out.playedBars.join() !== playedBars.join()) return null;
  const score = { from: startsOf(written.score, written.tickCache), to: startsOf(out.score, tickLookupOf(out.score, written.settings)) };
  const recording = barStarts.length > 1 ? { from: barStarts, to: playedBarStarts(barStarts, playedBars, score.to) } : score;
  return timesOnEveryPass(playedBars, recording, score);
}

/**
 * A lyrics track (formats/lyrics.md) with every syllable on every pass of its bar, in time order; a copy of a line's
 * first syllable starts a line.
 *
 * @param {object} track
 * @param {ReturnType<typeof timesOnEveryPass>} passes
 */
export function lyricsOnEveryPass(track, passes) {
  const placed = [];
  (track?.lines ?? []).forEach((line) =>
    (line?.syllables ?? []).forEach((syllable, index) =>
      passes.syllable(syllable).forEach((copy) => placed.push({ copy, lineStart: index === 0 }))));
  placed.sort((a, b) => a.copy.time - b.copy.time);
  const lines = [];
  for (const { copy, lineStart } of placed) {
    if (lineStart || !lines.length) lines.push({ syllables: [] });
    lines[lines.length - 1].syllables.push(copy);
  }
  return { ...track, lines };
}
