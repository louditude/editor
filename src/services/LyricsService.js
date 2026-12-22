/**
 * Song lyrics model (`lyrics.json` inside the .sngzip) and pure helpers:
 * normalize, import from AlphaTab scores, typed text,
 * sync-point scaling, timing shift, timing by hand and line text editing.
 *
 * Model: { tracks: [ { name, lang, timing, audioIds, lines: [ { syllables: [
 *   { text, join?, time, duration, originalTime, originalDuration, midi? } ], whole? } ] } ] }
 *
 * A line has a time as a whole or not at all. A line that nobody timed yet keeps its text with `time: null` here and
 * no time fields in the file: the editor never makes a time up, and the game passes over such a line.
 *
 * `whole: true`: only the start and the end of the line are known. Its syllables are spread evenly for readers that
 * know nothing else; the preview and the game light such a line up as a whole instead of filling it word by word.
 *
 * `timing`: "audio" = times are already audio seconds; sync points never move them.
 *           "score" = times come from the score tempo; sync points move them like notes.
 *
 * Relative imports only, so the module stays importable from plain Node.
 */
import { rescaleTime } from "../utils/timeScaling.js";

export const LYRICS_FILENAME = "lyrics.json";
export const LYRICS_TIMING_AUDIO = "audio";
export const LYRICS_TIMING_SCORE = "score";

/** Score import: a rest at least this long always starts a new line (seconds). */
const LINE_BREAK_GAP_SECONDS = 0.6;
/** Score import: a shorter rest starts a new line only before a capitalized word. */
const LINE_BREAK_MIN_GAP_SECONDS = 0.15;
/**
 * Capitalized-text import: a rest at least this long starts a new line anyway,
 * even inside a word, so a tab syllable a note off cannot pull the next phrase
 * onto the screen early (seconds).
 */
const LINE_BREAK_LONG_GAP_SECONDS = 1.5;
/** Lines longer than this (characters) are split at their widest word gap. */
const MAX_LINE_CHARS = 42;
/** Timing by hand: a very short press still gives every syllable this long (seconds). */
const MIN_SYLLABLE_SECONDS = 0.05;
/** Up to this much between two syllables is no rest (rounding in the file). */
const JOINED_SECONDS = 0.01;

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function toFiniteNumber(value, fallback = null) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function untimedSyllable(text) {
  return { text, time: null, duration: 0, originalTime: null, originalDuration: 0 };
}

function normalizeSyllable(raw) {
  if (!raw || typeof raw !== "object") return null;
  const text = typeof raw.text === "string" ? raw.text : "";
  if (!text) return null;
  const time = raw.time == null ? null : toFiniteNumber(raw.time);
  if (time === null) return raw.join === true ? { ...untimedSyllable(text), join: true } : untimedSyllable(text);
  const duration = Math.max(0, toFiniteNumber(raw.duration, 0));
  const out = {
    text,
    time,
    duration,
    originalTime: toFiniteNumber(raw.originalTime, time),
    originalDuration: Math.max(0, toFiniteNumber(raw.originalDuration, duration)),
  };
  if (raw.join === true) out.join = true;
  const midi = toFiniteNumber(raw.midi);
  if (midi !== null && midi >= 0 && midi <= 127) out.midi = Math.round(midi);
  return out;
}

function normalizeAudioIds(list) {
  if (!Array.isArray(list)) return [];
  const ids = [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n >= 0))];
  return ids.sort((a, b) => a - b);
}

export function normalizeLyricsTrack(raw, index = 0) {
  const src = raw && typeof raw === "object" ? raw : {};
  const lines = (Array.isArray(src.lines) ? src.lines : [])
    .map((line) => {
      const syllables = (Array.isArray(line?.syllables) ? line.syllables : []).map(normalizeSyllable).filter(Boolean);
      const timed = syllables.filter((s) => s.time !== null);
      return line?.whole === true && timed.length ? { whole: true, syllables: timed } : { syllables: timed.length ? timed : syllables };
    })
    .filter((line) => line.syllables.length > 0);
  return {
    name: typeof src.name === "string" && src.name.trim() ? src.name.trim() : `Lyrics ${index + 1}`,
    lang: typeof src.lang === "string" ? src.lang.trim() : "",
    timing: src.timing === LYRICS_TIMING_SCORE ? LYRICS_TIMING_SCORE : LYRICS_TIMING_AUDIO,
    audioIds: normalizeAudioIds(src.audioIds),
    lines,
  };
}

/** @returns {{ tracks: Array<ReturnType<typeof normalizeLyricsTrack>> }} */
export function normalizeLyrics(raw) {
  const tracks = Array.isArray(raw?.tracks) ? raw.tracks : [];
  return { tracks: tracks.map(normalizeLyricsTrack).filter((t) => t.lines.length > 0) };
}

/**
 * Object written to lyrics.json (rounded times, optional fields only when set). The game reads the lines in file
 * order, so the timed ones are written by time, wherever they stand in the text; the others keep their places.
 */
export function lyricsToSaveObject(lyrics) {
  const tracks = normalizeLyrics(lyrics).tracks.map((track) => {
    const out = { name: track.name };
    if (track.lang) out.lang = track.lang;
    out.timing = track.timing;
    if (track.audioIds.length) out.audioIds = track.audioIds;
    const byTime = timedLineOrder(track);
    let next = 0;
    const lines = track.lines.map((line) => (isLineTimed(line) ? track.lines[byTime[next++]] : line));
    out.lines = lines.map((line) => ({
      ...(line.whole ? { whole: true } : {}),
      syllables: line.syllables.map((s) => {
        const o = { text: s.text };
        if (s.join) o.join = true;
        if (s.time === null) return o;
        o.time = round3(s.time);
        o.duration = round3(s.duration);
        o.originalTime = round3(s.originalTime);
        o.originalDuration = round3(s.originalDuration);
        if (Number.isInteger(s.midi)) o.midi = s.midi;
        return o;
      }),
    }));
    return out;
  });
  return { tracks };
}

export function countSyllables(track) {
  return (track?.lines || []).reduce((sum, line) => sum + line.syllables.length, 0);
}

export function isLineTimed(line) {
  return Number.isFinite(line?.syllables?.[0]?.time);
}

/** Every word of the line has a time of its own (not only its start and its end). */
export function hasWordTimes(line) {
  return isLineTimed(line) && !line.whole;
}

/** The line's words: for each the indexes of its first and last syllable. */
export function lineWords(line) {
  const words = [];
  (line?.syllables || []).forEach((s, i, all) => {
    if (i > 0 && all[i - 1].join) words[words.length - 1].last = i;
    else words.push({ first: i, last: i });
  });
  return words;
}

/** The syllable is being sung or was, for the karaoke fill (the game: ULyricsDisplay::GetSyllableFill). */
export function isSyllableSung(line, index, time) {
  return time >= (line.whole ? lineStartTime(line) : line.syllables[index].time);
}

export function countUntimedLines(track) {
  return (track?.lines || []).filter((line) => !isLineTimed(line)).length;
}

/** Indexes of the lines that have a time, by their start (lines that start together stay in text order). */
export function timedLineOrder(track) {
  const lines = track?.lines || [];
  return lines
    .map((line, index) => index)
    .filter((index) => isLineTimed(lines[index]))
    .sort((a, b) => lineStartTime(lines[a]) - lineStartTime(lines[b]) || a - b);
}

/** Display text of a line: syllables joined, a space after every syllable without `join`. */
export function lineDisplayText(line) {
  const parts = [];
  (line?.syllables || []).forEach((s, i, all) => {
    parts.push(s.text);
    if (!s.join && i < all.length - 1) parts.push(" ");
  });
  return parts.join("");
}

/** Editable text of a line: syllables separated by spaces, `-` suffix = joins the next one. */
export function lineToEditText(line) {
  return (line?.syllables || []).map((s) => (s.join ? `${s.text}-` : s.text)).join(" ");
}

/** A syllable's text without the given marks at its end, and which of them were there. */
export function stripSuffixMarks(rawText, marks) {
  let text = String(rawText ?? "").trim();
  const found = new Set();
  while (text.length > 1 && marks.includes(text[text.length - 1])) {
    found.add(text[text.length - 1]);
    text = text.slice(0, -1).trimEnd();
  }
  return { text, found };
}

function startsWithUppercase(text) {
  const ch = String(text || "").charAt(0);
  return ch !== ch.toLowerCase() && ch === ch.toUpperCase();
}

function splitLongLine(syllables) {
  const text = lineDisplayText({ syllables });
  if (text.length <= MAX_LINE_CHARS || syllables.length < 2) return [syllables];
  let best = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < syllables.length - 1; i++) {
    if (syllables[i].join) continue; // never split inside a word
    const gap = syllables[i + 1].time - (syllables[i].time + syllables[i].duration);
    const balance = -Math.abs(i + 1 - syllables.length / 2) * 1e-3; // prefer the middle on ties
    const score = gap + balance;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  if (best < 0) return [syllables];
  return [...splitLongLine(syllables.slice(0, best + 1)), ...splitLongLine(syllables.slice(best + 1))];
}

/** Score lyrics carry no line breaks: split at rests, then cap the line length. */
export function groupSyllablesIntoLines(syllables) {
  const lines = [];
  let current = [];
  syllables.forEach((s, i) => {
    if (current.length) {
      const prev = syllables[i - 1];
      const gap = s.time - (prev.time + prev.duration);
      const breakHere =
        !prev.join &&
        (gap >= LINE_BREAK_GAP_SECONDS || (gap >= LINE_BREAK_MIN_GAP_SECONDS && startsWithUppercase(s.text)));
      if (breakHere) {
        lines.push(current);
        current = [];
      }
    }
    current.push(s);
  });
  if (current.length) lines.push(current);
  return lines.flatMap(splitLongLine).map((syls) => ({ syllables: syls }));
}

/** "I", "I'm", "I'll", … are capitalized inside a line too. */
function isPronounI(text) {
  const word = String(text || "").replace(/[^A-Za-z'’]+$/, "");
  return /^I(['’](m|ll|ve|d|s))?$/.test(word);
}

/**
 * Lyrics whose text capitalizes every line start: a new line before
 * each capitalized word (not "I", "I'm", … unless a sentence just ended) or after
 * a rest of 1.5 s or more (even inside a word), then the length cap. Shorter
 * rests inside a phrase ("in your … face") do not break it.
 */
export function groupSyllablesByCapitals(syllables) {
  const lines = [];
  let current = [];
  syllables.forEach((s, i) => {
    if (current.length) {
      const prev = syllables[i - 1];
      const gap = s.time - (prev.time + prev.duration);
      const breakHere =
        gap >= LINE_BREAK_LONG_GAP_SECONDS ||
        (!prev.join &&
          startsWithUppercase(s.text) &&
          (!isPronounI(s.text) || /[.?!]["'’)]*$/.test(prev.text)));
      if (breakHere) {
        lines.push(current);
        current = [];
      }
    }
    current.push(s);
  });
  if (current.length) lines.push(current);
  return lines.flatMap(splitLongLine).map((syls) => ({ syllables: syls }));
}

function collectVoiceBeats(track, score, tickCache) {
  const staff = track?.staves?.[0];
  if (!staff || !score?.masterBars) return [];
  const out = [];
  score.masterBars.forEach((masterBar, barIndex) => {
    const lookup = tickCache.getMasterBar(masterBar);
    const beats = staff.bars?.[barIndex]?.voices?.[0]?.beats || [];
    beats.forEach((beat, beatIndex) => {
      const start = tickCache.getBeatStart(beat);
      if (!Number.isFinite(start) || start < 0) return;
      let end = null;
      const next = beats[beatIndex + 1];
      if (next) {
        const nextStart = tickCache.getBeatStart(next);
        if (Number.isFinite(nextStart) && nextStart > start) end = nextStart;
      }
      if (end === null) end = lookup && lookup.end > start ? lookup.end : start + (beat.playbackDuration || 960);
      out.push({ beat, start, end, isRest: !!(beat.isRest || beat.isEmpty) });
    });
  });
  return out;
}

/**
 * Tracks/lines of an AlphaTab score that carry lyrics (GP, GPX, MusicXML).
 * @returns {Array<{ trackIndex:number, trackName:string, lineIndex:number, syllableCount:number, preview:string }>}
 */
export function listScoreLyricsSources(score) {
  const sources = [];
  (score?.tracks || []).forEach((track, trackIndex) => {
    const counts = [];
    const previews = [];
    (track.staves?.[0]?.bars || []).forEach((bar) => {
      (bar.voices?.[0]?.beats || []).forEach((beat) => {
        (beat.lyrics || []).forEach((text, lineIndex) => {
          const t = String(text || "").trim();
          if (!t) return;
          counts[lineIndex] = (counts[lineIndex] || 0) + 1;
          if (!previews[lineIndex]) previews[lineIndex] = [];
          if (previews[lineIndex].length < 8) previews[lineIndex].push(t);
        });
      });
    });
    counts.forEach((count, lineIndex) => {
      if (!count) return;
      sources.push({
        trackIndex,
        trackName: track.name || `Track ${trackIndex + 1}`,
        lineIndex,
        syllableCount: count,
        preview: previews[lineIndex].join(" "),
      });
    });
  });
  return sources;
}

/**
 * AlphaTab track lyrics line → lyrics track (score timing).
 * A syllable lasts over tied and empty-lyric beats (melisma, GP `_`) until the next syllable or rest.
 * @param {(tick:number, tickCache:object) => number} ticksToSeconds
 */
export function lyricsFromScoreTrack(track, score, tickCache, lineIndex, ticksToSeconds, options = {}) {
  const beats = collectVoiceBeats(track, score, tickCache);
  const syllables = [];
  for (let i = 0; i < beats.length; i++) {
    const entry = beats[i];
    if (entry.isRest) continue;
    const raw = String(entry.beat.lyrics?.[lineIndex] ?? "");
    const { text, found } = stripSuffixMarks(raw.replace(/_+$/g, ""), ["-"]);
    if (!text) continue;
    let endTick = entry.end;
    for (let j = i + 1; j < beats.length; j++) {
      const next = beats[j];
      if (next.isRest || String(next.beat.lyrics?.[lineIndex] ?? "").trim()) break;
      endTick = next.end;
    }
    const time = ticksToSeconds(entry.start, tickCache);
    const duration = Math.max(0, ticksToSeconds(endTick, tickCache) - time);
    const syl = { text, time, duration, originalTime: time, originalDuration: duration };
    if (found.has("-")) syl.join = true;
    const midi = entry.beat.notes?.[0]?.realValue;
    if (Number.isInteger(midi) && midi >= 0 && midi <= 127) syl.midi = midi;
    syllables.push(syl);
  }
  return normalizeLyricsTrack({
    name: options.name || track?.name || "Vocals",
    lang: options.lang || "",
    timing: LYRICS_TIMING_SCORE,
    audioIds: options.audioIds || [],
    lines: groupSyllablesIntoLines(syllables),
  });
}

/** Sync-point scaling for score-timed tracks (same math as notes). Mutates in place. */
export function scaleLyrics(lyrics, borders, minValue, maxValue) {
  (lyrics?.tracks || []).forEach((track) => {
    if (track.timing !== LYRICS_TIMING_SCORE) return;
    track.lines.filter(isLineTimed).forEach((line) => {
      line.syllables.forEach((s) => {
        const start = rescaleTime(s.time, borders, minValue, maxValue);
        const end = rescaleTime(s.time + s.duration, borders, minValue, maxValue);
        s.time = start;
        s.duration = Math.max(0, end - start);
      });
    });
  });
}

/** "Clear all sync points": score-timed syllables go back to their import times. Mutates in place. */
export function resetLyricsToOriginal(lyrics) {
  (lyrics?.tracks || []).forEach((track) => {
    if (track.timing !== LYRICS_TIMING_SCORE) return;
    track.lines.forEach((line) => {
      line.syllables.forEach((s) => {
        s.time = s.originalTime;
        s.duration = s.originalDuration;
      });
    });
  });
}

/** Shift a whole track in time (both current and original times). Mutates in place. */
export function shiftLyricsTrack(track, seconds) {
  const delta = toFiniteNumber(seconds, 0);
  if (!delta) return;
  (track?.lines || []).filter(isLineTimed).forEach((line) => shiftLine(line, delta));
}

function shiftLine(line, delta) {
  line.syllables.forEach((s) => {
    s.time += delta;
    s.originalTime += delta;
  });
}

function parseEditText(text) {
  const segments = [[]];
  String(text || "")
    .split(/\s+/)
    .filter(Boolean)
    .forEach((token) => {
      if (token === "/") {
        segments.push([]);
        return;
      }
      const { text: t, found } = stripSuffixMarks(token, ["-"]);
      if (!t) return;
      segments[segments.length - 1].push(found.has("-") ? { text: t, join: true } : { text: t });
    });
  return segments.filter((seg) => seg.length);
}

/**
 * Replace the text of one line. Syntax: see `lineToEditText`; a standalone `/` splits the line.
 * Same syllable count → timing kept. Different count → the words lose their times, the line keeps its span.
 * A line without a time stays without one. Empty text removes the line. Mutates the track in place.
 */
export function applyLineEditText(track, lineIndex, text) {
  const line = track?.lines?.[lineIndex];
  if (!line) return;
  const segments = parseEditText(text);
  const parsed = segments.flat();
  const old = line.syllables;

  if (!parsed.length) {
    track.lines.splice(lineIndex, 1);
    return;
  }

  let timed;
  if (parsed.length === old.length) {
    timed = parsed.map((p, i) => {
      const s = { ...old[i], text: p.text };
      if (p.join) s.join = true;
      else delete s.join;
      return s;
    });
  } else if (!isLineTimed(line)) {
    timed = parsed.map((p) => (p.join ? { ...untimedSyllable(p.text), join: true } : untimedSyllable(p.text)));
  } else {
    const first = old[0];
    const last = old[old.length - 1];
    const span = Math.max(0, last.time + last.duration - first.time);
    const origSpan = Math.max(0, last.originalTime + last.originalDuration - first.originalTime);
    const n = parsed.length;
    timed = parsed.map((p, i) => {
      const s = {
        text: p.text,
        time: first.time + (span * i) / n,
        duration: span / n,
        originalTime: first.originalTime + (origSpan * i) / n,
        originalDuration: origSpan / n,
      };
      if (p.join) s.join = true;
      return s;
    });
  }

  const newLines = [];
  let cursor = 0;
  segments.forEach((seg) => {
    newLines.push({ syllables: timed.slice(cursor, cursor + seg.length) });
    cursor += seg.length;
  });
  if (line.whole || (isLineTimed(line) && parsed.length !== old.length)) newLines.forEach(markWhole);
  track.lines.splice(lineIndex, 1, ...newLines);
}

export function mergeLineWithNext(track, lineIndex) {
  const line = track?.lines?.[lineIndex];
  const next = track?.lines?.[lineIndex + 1];
  if (!line || !next) return;
  const timed = [line, next].filter(isLineTimed);
  const inOrder = timed.length === 2 && lineStartTime(next) >= lineStartTime(line);
  const start = Math.min(...timed.map(lineStartTime));
  const end = Math.max(...timed.map(lineEndTime));
  const whole = Boolean(line.whole || next.whole);
  line.syllables.push(...next.syllables);
  track.lines.splice(lineIndex + 1, 1);
  if (whole) markWhole(line);
  // Only one of them had a time, or the second is sung first: the words share what time there is.
  if (timed.length && !inOrder) spreadLine(line, start, end);
}

/** Only the line's span is known. A line of one word has nothing more to know. */
function markWhole(line) {
  if (lineWords(line).length > 1) line.whole = true;
  else delete line.whole;
}

/** Sets a line's span and spreads its syllables evenly over it (current and original times). */
function spreadLine(line, start, end) {
  const n = line.syllables.length;
  const each = (end - start) / n;
  line.syllables.forEach((s, i) => {
    s.time = start + each * i;
    s.duration = each;
    s.originalTime = s.time;
    s.originalDuration = each;
  });
  markWhole(line);
}

/**
 * A track from typed text: one line per row, same syntax as the line editor.
 * Audio timing: the times are set by hand against the recording, until then the lines have none.
 */
export function lyricsTrackFromText(text, options = {}) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .flatMap(parseEditText)
    .map((syllables) => ({ syllables }));
  return normalizeLyricsTrack({
    name: options.name || "Vocals",
    lang: options.lang || "",
    timing: LYRICS_TIMING_AUDIO,
    audioIds: options.audioIds || [],
    lines,
  });
}

/**
 * Times one line: it is sung from `start` to `end`. No other line moves, also when the two overlap. A line that had a
 * time keeps the rhythm of its syllables, stretched; the others know only their span (`whole`). Mutates in place.
 */
export function setLineTiming(track, lineIndex, start, end) {
  const line = track?.lines?.[lineIndex];
  if (!line) return;
  const from = Math.max(0, toFiniteNumber(start, 0));
  const to = Math.max(toFiniteNumber(end, 0), from + MIN_SYLLABLE_SECONDS * line.syllables.length);
  const oldStart = lineStartTime(line);
  const oldSpan = isLineTimed(line) ? lineEndTime(line) - oldStart : 0;
  if (!(oldSpan > 0)) {
    spreadLine(line, from, to);
    return;
  }
  const scale = (to - from) / oldSpan;
  line.syllables.forEach((s) => {
    s.time = from + (s.time - oldStart) * scale;
    s.duration *= scale;
    s.originalTime = s.time;
    s.originalDuration = s.duration;
  });
}

/**
 * Times a line word by word: word i is sung from `starts[i]` to the next word's start, the last one to `end`. The
 * syllables of a word share its time, in the rhythm they had when it was their own. Mutates in place.
 * @param {number[]} starts - rising, one per word (`lineWords`)
 */
export function setWordTiming(track, lineIndex, starts, end) {
  const line = track?.lines?.[lineIndex];
  const words = lineWords(line);
  if (!words.length || starts.length !== words.length) return;
  const known = hasWordTimes(line);
  let from = Math.max(0, starts[0]);
  words.forEach(({ first, last }, i) => {
    const syllables = line.syllables.slice(first, last + 1);
    const to = Math.max(i + 1 < words.length ? starts[i + 1] : end, from + MIN_SYLLABLE_SECONDS * syllables.length);
    const shares = syllables.map((s) => (known ? s.duration : 1));
    const total = shares.reduce((sum, share) => sum + share, 0);
    let at = from;
    syllables.forEach((s, k) => {
      s.time = at;
      s.duration = (to - from) * (total > 0 ? shares[k] / total : 1 / syllables.length);
      s.originalTime = s.time;
      s.originalDuration = s.duration;
      at += s.duration;
    });
    from = to;
  });
  delete line.whole;
}

/** Between which times the start of a syllable (not the line's first) can be moved. */
export function syllableStartRange(line, index) {
  const before = line.syllables[index - 1];
  const syllable = line.syllables[index];
  return { from: before.time + MIN_SYLLABLE_SECONDS, to: syllable.time + syllable.duration - MIN_SYLLABLE_SECONDS };
}

/**
 * Moves the border between a syllable and the one before it: this one starts at `time` and ends where it ended, the
 * one before it lasts up to there (a rest between them stays one). No other syllable moves. Mutates in place.
 */
export function moveSyllableStart(track, lineIndex, index, time) {
  const line = track?.lines?.[lineIndex];
  if (!isLineTimed(line) || !(index > 0) || index >= line.syllables.length) return;
  const { from, to } = syllableStartRange(line, index);
  if (!(to > from)) return;
  const before = line.syllables[index - 1];
  const syllable = line.syllables[index];
  const start = Math.min(to, Math.max(from, time));
  const end = syllable.time + syllable.duration;
  const joined = before.time + before.duration >= syllable.time - JOINED_SECONDS;
  if (joined || before.time + before.duration > start) before.duration = start - before.time;
  syllable.time = start;
  syllable.duration = end - start;
  [before, syllable].forEach((s) => {
    s.originalTime = s.time;
    s.originalDuration = s.duration;
  });
  delete line.whole;
}

/** The line has no time any more. Mutates in place. */
export function clearLineTiming(track, lineIndex) {
  const line = track?.lines?.[lineIndex];
  if (!line) return;
  delete line.whole;
  line.syllables.forEach((s) => Object.assign(s, { time: null, duration: 0, originalTime: null, originalDuration: 0 }));
}

/** Moves a timed line to start at `start`, its length stays; with `later`, every line sung after it moves along. */
export function moveLineTo(track, lineIndex, start, { later = false } = {}) {
  const line = track?.lines?.[lineIndex];
  if (!isLineTimed(line)) return;
  const from = lineStartTime(line);
  const delta = Math.max(0, toFiniteNumber(start, 0)) - from;
  const moved = later ? track.lines.filter((other) => isLineTimed(other) && lineStartTime(other) >= from) : [line];
  moved.forEach((item) => shiftLine(item, delta));
}

export function lineStartTime(line) {
  return line?.syllables?.[0]?.time ?? 0;
}

export function lineEndTime(line) {
  const last = line?.syllables?.[line.syllables.length - 1];
  return last ? last.time + last.duration : 0;
}

/**
 * Line to show at `time` (the game uses the same rule, on the lines by time). Line i is visible from `leadSeconds`
 * before its start until it ends plus `holdSeconds`, but it gives way to the next line's lead-in once sung,
 * and always at the next line's start. Lines without a time are never shown.
 * @returns {number} line index or -1
 */
export function findDisplayLineIndex(track, time, leadSeconds = 2, holdSeconds = 1.5) {
  const order = timedLineOrder(track);
  for (let i = 0; i < order.length; i++) {
    const line = track.lines[order[i]];
    const end = lineEndTime(line);
    const nextStart = i + 1 < order.length ? lineStartTime(track.lines[order[i + 1]]) : Infinity;
    const visibleUntil = Math.min(nextStart, Math.max(end, Math.min(nextStart - leadSeconds, end + holdSeconds)));
    if (time < visibleUntil) {
      return time >= lineStartTime(line) - leadSeconds ? order[i] : -1;
    }
  }
  return -1;
}
