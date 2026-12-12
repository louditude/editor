/**
 * Lyrics on the sheet music: the song's score-timed lyrics (a Songsterr import's
 * vocal track, src/songsterr/lyrics.js) drawn with the notes of every part.
 *
 * alphaTab draws `beat.lyrics` (a band above the tablature, below standard
 * notation), so each syllable goes onto the part's beat at or just before its
 * score time (`originalTime`, the time the sheet layout is keyed by). Syllables
 * that fall on one beat (a chord held under a sung line) are joined into one
 * text: "lone" + "ly" -> "lonely", words with a space, a word that goes on at
 * the next beat ends with "-".
 *
 * Only for the render: `applySheetLyrics` returns a function that puts the
 * beats' own lyrics back, so the score file (score.gp, saved after a chord
 * pass) never carries them.
 *
 * Plain ESM, no DOM and no store imports: runs in the editor and the Node tools.
 */
import { LYRICS_TIMING_SCORE } from '../LyricsService.js';
import { sheetTrackOrder } from './sheetLayout.js';

/** A syllable this much before a beat still goes onto that beat (seconds). */
const SNAP_SECONDS = 0.03;

/**
 * Syllables of the first score-timed lyrics track, by score time.
 *
 * @param {{ tracks?: Array<object> }|null} lyrics - lyrics.json content / the project store's lyrics
 * @returns {Array<{ text: string, time: number, join: boolean }>}
 */
export function sheetLyricSyllables(lyrics) {
  const track = (lyrics?.tracks ?? []).find(
    (entry) => entry?.timing === LYRICS_TIMING_SCORE && (entry.lines ?? []).some((line) => line?.syllables?.length)
  );
  if (!track) return [];
  const syllables = [];
  for (const line of track.lines) {
    for (const syllable of line?.syllables ?? []) {
      const text = String(syllable?.text ?? '').trim();
      const time = Number(syllable?.originalTime ?? syllable?.time);
      if (!text || !Number.isFinite(time)) continue;
      syllables.push({ text, time, join: syllable.join === true });
    }
  }
  return syllables.sort((a, b) => a.time - b.time);
}

/**
 * Beat texts from syllables already grouped per beat (in time order).
 *
 * @param {Array<Array<{ text: string, join: boolean }>>} groups
 * @returns {string[]}
 */
export function sheetLyricTexts(groups) {
  return groups.map((group) => {
    let text = '';
    group.forEach((syllable, index) => {
      if (index > 0 && !group[index - 1].join) text += ' ';
      text += syllable.text;
    });
    return group.length && group[group.length - 1].join ? `${text}-` : text;
  });
}

/** Indexes of the bars where none of the part's tracks plays a note (rests only, or empty). */
function silentBars(score, trackIndexes) {
  const silent = new Set();
  const barCount = score?.masterBars?.length ?? 0;
  for (let barIndex = 0; barIndex < barCount; barIndex += 1) {
    const played = trackIndexes.some((trackIndex) =>
      (score.tracks?.[trackIndex]?.staves ?? []).some((staff) =>
        (staff?.bars?.[barIndex]?.voices ?? []).some((voice) =>
          (voice?.beats ?? []).some((beat) => !beat.isRest && !beat.isEmpty && (beat.notes?.length ?? 0) > 0)
        )
      )
    );
    if (!played) silent.add(barIndex);
  }
  return silent;
}

/**
 * Puts the syllables onto the first voice of the part's top track (the upper
 * staff of a two-track piano part, sheetTrackOrder). Nothing to place leaves the
 * score as it is.
 *
 * @param {object} score - alphaTab score
 * @param {number[]} trackIndexes - the part's score tracks
 * @param {number} instrumentType
 * @param {Array<{ text: string, time: number, join: boolean }>} syllables - sheetLyricSyllables()
 * @param {object} tickCache - alphaTab MidiTickLookup of that score
 * @param {(tick: number, tickCache: object) => number} ticksToSeconds
 * @returns {{ restore: () => void, beats: number }} `restore` puts the beats' own lyrics back;
 *   `beats`: how many beats got a text
 */
export function applySheetLyrics(score, trackIndexes, instrumentType, syllables, tickCache, ticksToSeconds) {
  const none = { restore: () => {}, beats: 0 };
  if (!syllables?.length || !trackIndexes?.length || !tickCache) return none;
  const trackIndex = sheetTrackOrder(score, trackIndexes, instrumentType)[0];
  const staff = score?.tracks?.[trackIndex]?.staves?.[0];
  if (!staff) return none;

  const silent = silentBars(score, trackIndexes);
  const beats = [];
  (staff.bars ?? []).forEach((bar, barIndex) => {
    for (const beat of bar?.voices?.[0]?.beats ?? []) {
      const tick = tickCache.getBeatStart(beat);
      if (!Number.isFinite(tick) || tick < 0) continue;
      beats.push({ beat, barIndex, time: ticksToSeconds(tick, tickCache) });
    }
  });
  if (!beats.length) return none;
  beats.sort((a, b) => a.time - b.time);

  // A bar the part does not play is drawn narrow: a sung line piled onto its one rest would run over the
  // bars around it, so it gets no text.
  const groups = beats.map(() => []);
  let at = 0;
  for (const syllable of [...syllables].sort((a, b) => a.time - b.time)) {
    while (at + 1 < beats.length && beats[at + 1].time <= syllable.time + SNAP_SECONDS) at += 1;
    if (!silent.has(beats[at].barIndex)) groups[at].push(syllable);
  }
  const texts = sheetLyricTexts(groups);

  const saved = beats.map(({ beat }) => beat.lyrics);
  let placed = 0;
  beats.forEach(({ beat }, index) => {
    beat.lyrics = texts[index] ? [texts[index]] : null;
    if (texts[index]) placed += 1;
  });
  return {
    restore: () => beats.forEach(({ beat }, index) => {
      beat.lyrics = saved[index];
    }),
    beats: placed,
  };
}
