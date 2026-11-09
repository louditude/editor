/**
 * Song lyrics model (`lyrics.json` inside the .sngzip) and pure helpers:
 * normalize, import from Rocksmith SNG vocals and AlphaTab scores, typed text,
 * sync-point scaling, timing shift, timing by hand and line text editing.
 *
 * Model: { tracks: [ { name, lang, timing, audioIds, lines: [ { syllables: [
 *   { text, join?, time, duration, originalTime, originalDuration, midi? } ] } ] } ] }
 *
 * `timing`: "audio" = times are already audio seconds (PSARC vocals); sync points never move them.
 *           "score" = times come from the score tempo; sync points move them like notes.
 *
 * Relative imports only, so the module stays importable from plain Node (tools/).
 */
import { rescaleTime } from "../utils/timeScaling.js";

export const LYRICS_FILENAME = "lyrics.json";
export const LYRICS_TIMING_AUDIO = "audio";
export const LYRICS_TIMING_SCORE = "score";

/** Rocksmith writes this note value for unpitched syllables. */
const RS_UNPITCHED_NOTE = 254;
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
/** Typed text: where a line sits until it is timed by hand (seconds per line, gap between lines). */
const TYPED_LINE_SECONDS = 3;
const TYPED_LINE_GAP_SECONDS = 0.2;
/** Timing by hand: a very short press still gives every syllable this long (seconds). */
const MIN_SYLLABLE_SECONDS = 0.05;

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function toFiniteNumber(value, fallback = null) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeSyllable(raw) {
  if (!raw || typeof raw !== "object") return null;
  const text = typeof raw.text === "string" ? raw.text : "";
  const time = toFiniteNumber(raw.time);
  if (!text || time === null) return null;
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
    .map((line) => ({
      syllables: (Array.isArray(line?.syllables) ? line.syllables : []).map(normalizeSyllable).filter(Boolean),
    }))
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

/** Object written to lyrics.json (rounded times, optional fields only when set). */
export function lyricsToSaveObject(lyrics) {
  const tracks = normalizeLyrics(lyrics).tracks.map((track) => {
    const out = { name: track.name };
    if (track.lang) out.lang = track.lang;
    out.timing = track.timing;
    if (track.audioIds.length) out.audioIds = track.audioIds;
    out.lines = track.lines.map((line) => ({
      syllables: line.syllables.map((s) => {
        const o = { text: s.text };
        if (s.join) o.join = true;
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

function stripSuffixMarks(rawText, marks) {
  let text = String(rawText ?? "").trim();
  const found = new Set();
  while (text.length > 1 && marks.includes(text[text.length - 1])) {
    found.add(text[text.length - 1]);
    text = text.slice(0, -1).trimEnd();
  }
  return { text, found };
}

/**
 * Rocksmith 2014 SNG `Vocals` → lyrics track (audio timing).
 * Suffix `-` joins the next syllable, suffix `+` ends the line.
 * @param {Array<{Time:number, Length:number, Note:number, Lyrics:string}>} vocals
 * @param {{ name?: string, lang?: string, timeOffset?: number, audioIds?: number[] }} options
 */
export function lyricsFromRocksmithVocals(vocals, options = {}) {
  const list = Array.isArray(vocals) ? vocals : [];
  const timeOffset = toFiniteNumber(options.timeOffset, 0);
  const pitched = new Set(list.map((v) => v.Note).filter((n) => n !== RS_UNPITCHED_NOTE));
  const keepMidi = pitched.size > 1; // a single value is an authoring placeholder, not a melody

  const lines = [];
  let current = [];
  list.forEach((v) => {
    const { text, found } = stripSuffixMarks(v.Lyrics, ["+", "-"]);
    const time = toFiniteNumber(v.Time);
    if (text && time !== null) {
      const t = time + timeOffset;
      const d = Math.max(0, toFiniteNumber(v.Length, 0));
      const syl = { text, time: t, duration: d, originalTime: t, originalDuration: d };
      if (found.has("-")) syl.join = true;
      if (keepMidi && Number.isInteger(v.Note) && v.Note !== RS_UNPITCHED_NOTE && v.Note >= 0 && v.Note <= 127) {
        syl.midi = v.Note;
      }
      current.push(syl);
    }
    if (found.has("+") && current.length) {
      lines.push({ syllables: current });
      current = [];
    }
  });
  if (current.length) lines.push({ syllables: current });

  // Drop syllables pushed before 0 by the intro cut.
  const kept = lines
    .map((line) => ({ syllables: line.syllables.filter((s) => s.time + s.duration > 0) }))
    .filter((line) => line.syllables.length);

  return normalizeLyricsTrack({
    name: options.name || "Vocals",
    lang: options.lang || "",
    timing: LYRICS_TIMING_AUDIO,
    audioIds: options.audioIds || [],
    lines: kept,
  });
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
 * Lyrics whose text capitalizes every line start (Songsterr): a new line before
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
 * Tracks/lines of an AlphaTab score that carry lyrics (GP, GPX, MusicXML; Songsterr GP exports).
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
    track.lines.forEach((line) => {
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
  (track?.lines || []).forEach((line) => {
    line.syllables.forEach((s) => {
      s.time += delta;
      s.originalTime += delta;
    });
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
 * Same syllable count → timing kept. Different count → the line's span is divided evenly.
 * Empty text removes the line. Mutates the track in place.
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
  track.lines.splice(lineIndex, 1, ...newLines);
}

export function mergeLineWithNext(track, lineIndex) {
  const line = track?.lines?.[lineIndex];
  const next = track?.lines?.[lineIndex + 1];
  if (!line || !next) return;
  line.syllables.push(...next.syllables);
  track.lines.splice(lineIndex + 1, 1);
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
}

/**
 * A track from typed text: one line per row, same syntax as the line editor.
 * Audio timing: the times are set by hand against the recording. Until then the
 * lines sit one after another from 0, so the track is always valid.
 */
export function lyricsTrackFromText(text, options = {}) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .flatMap(parseEditText)
    .map((seg, i) => {
      const line = { syllables: seg.map((p) => ({ ...p })) };
      spreadLine(line, i * TYPED_LINE_SECONDS, (i + 1) * TYPED_LINE_SECONDS - TYPED_LINE_GAP_SECONDS);
      return line;
    });
  return normalizeLyricsTrack({
    name: options.name || "Vocals",
    lang: options.lang || "",
    timing: LYRICS_TIMING_AUDIO,
    audioIds: options.audioIds || [],
    lines,
  });
}

/**
 * Times one line by hand: its syllables spread evenly over [start, end]. Keeps the
 * lines in order: the start cannot go before the previous line's end, and later
 * lines the new span runs into move back, keeping their lengths. Mutates in place.
 */
export function setLineTiming(track, lineIndex, start, end) {
  const lines = track?.lines || [];
  const line = lines[lineIndex];
  if (!line) return;
  const from = Math.max(0, toFiniteNumber(start, 0), lineIndex > 0 ? lineEndTime(lines[lineIndex - 1]) : 0);
  const to = Math.max(toFiniteNumber(end, 0), from + MIN_SYLLABLE_SECONDS * line.syllables.length);
  spreadLine(line, from, to);

  let cursor = to;
  for (let i = lineIndex + 1; i < lines.length; i++) {
    const delta = cursor - lineStartTime(lines[i]);
    if (delta <= 0) break;
    lines[i].syllables.forEach((s) => {
      s.time += delta;
      s.originalTime += delta;
    });
    cursor = lineEndTime(lines[i]);
  }
}

export function lineStartTime(line) {
  return line?.syllables?.[0]?.time ?? 0;
}

export function lineEndTime(line) {
  const last = line?.syllables?.[line.syllables.length - 1];
  return last ? last.time + last.duration : 0;
}

/**
 * Line to show at `time` (the game uses the same rule). Line i is visible from `leadSeconds` before
 * its start until it ends plus `holdSeconds`, but it gives way to the next line's lead-in once sung,
 * and always at the next line's start.
 * @returns {number} line index or -1
 */
export function findDisplayLineIndex(track, time, leadSeconds = 2, holdSeconds = 1.5) {
  const lines = track?.lines || [];
  for (let i = 0; i < lines.length; i++) {
    const start = lineStartTime(lines[i]);
    const end = lineEndTime(lines[i]);
    const nextStart = i + 1 < lines.length ? lineStartTime(lines[i + 1]) : Infinity;
    const visibleUntil = Math.min(nextStart, Math.max(end, Math.min(nextStart - leadSeconds, end + holdSeconds)));
    if (time < visibleUntil) {
      return time >= start - leadSeconds ? i : -1;
    }
  }
  return -1;
}
