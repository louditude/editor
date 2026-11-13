/**
 * Trimming the end of a song (owner 2026-11-13): everything timed at or after the new end leaves the song, anything
 * that runs over it is cut there. docs/flows/trim-end.md. The audio side (decode, cut, fade) is
 * src/services/SongTrimService.js; this module is only the song data, so tests/song-trim.js runs it in plain Node.
 *
 * Times are compared with a 1 ms tolerance: a note at 120.0004 with the end at 120 starts at the end, and goes.
 */

const EPS = 0.0005;

const finite = (value) => Number.isFinite(Number(value));
const startsAfter = (time, end) => finite(time) && Number(time) >= end - EPS;
/** The key a notes group and its notesOriginal twin share (sync moves `time`, never `originalTime`). */
const groupKey = (group) => (finite(group?.originalTime) ? Math.round(Number(group.originalTime) * 1e6) : null);

/**
 * "3:41.5", "3:41,5", "221.5", "221,5" -> seconds; null for anything else.
 * @param {string|number} text
 */
export function parseSongTime(text) {
  if (typeof text === "number") return Number.isFinite(text) && text >= 0 ? text : null;
  const value = String(text ?? "").trim().replace(",", ".");
  const clock = /^(\d+):([0-5]?\d(?:\.\d*)?)$/.exec(value);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  if (/^\d+(?:\.\d*)?$/.test(value)) return Number(value);
  return null;
}

/**
 * A bend curve of a note cut to `ratio` of its length: positions are 0..1 of the note's own length
 * (formats/notes-json.md), so they stretch by 1 / ratio; points past the new end go, and the curve's value at the
 * end is kept as a last point. The game reads the curve from 0 at the note start to the first point.
 */
export function cutBendValues(points, ratio) {
  if (!Array.isArray(points) || !points.length || !(ratio > 0) || ratio >= 1) return points;
  const kept = [];
  let previous = { position: 0, step: 0 };
  for (const point of points) {
    const position = Number(point.position) / ratio;
    if (position <= 1 + 1e-9) {
      kept.push({ ...point, position: Math.min(1, position) });
      previous = { position, step: Number(point.step) };
      continue;
    }
    if (previous.position < 1) {
      const share = (1 - previous.position) / (position - previous.position);
      const step = previous.step + (Number(point.step) - previous.step) * share;
      kept.push({ ...point, position: 1, step: Math.round(step * 1000) / 1000 });
    }
    break;
  }
  return kept;
}

/** Cuts one note (and its notesOriginal twin) to end at `end`. */
function cutNote(note, twin, end) {
  const time = Number(note.time);
  const duration = Number(note.duration);
  if (!(duration > 0) || time + duration <= end + EPS) return;
  const length = Math.max(0, end - time);
  const ratio = length / duration;
  note.duration = length;
  for (const target of [note, twin].filter(Boolean)) {
    if (target !== note && finite(target.duration)) target.duration = Number(target.duration) * ratio;
    if (finite(target.originalDuration)) target.originalDuration = Number(target.originalDuration) * ratio;
    if (Array.isArray(target.bendValues) && target.bendValues.length) {
      target.bendValues = cutBendValues(target.bendValues, ratio);
      const steps = target.bendValues.map((point) => Number(point.step)).filter(Number.isFinite);
      const max = steps.length ? Math.max(...steps) : 0;
      if ("maxBend" in target) target.maxBend = max;
      if ("bend" in target) target.bend = max;
    }
  }
}

/**
 * Trims one part in place: note groups that start at or after the end leave `notes` (and their twins
 * `notesOriginal`, matched by `originalTime`, so Clear sync cannot bring them back), notes that ring past it are
 * shortened, and so are cursor-only groups; bar starts, preset changes and the loudness curve stop there.
 *
 * @returns {{ notes: number, presetChanges: number, bars: number }} what was removed
 */
export function trimInstrument(instrument, end) {
  const removed = { notes: 0, presetChanges: 0, bars: 0 };
  if (!instrument) return removed;

  const originals = new Map();
  for (const group of instrument.notesOriginal || []) {
    const key = groupKey(group);
    if (key !== null && !originals.has(key)) originals.set(key, group);
  }
  const goneKeys = new Set();
  const keptGroups = [];
  for (const group of instrument.notes || []) {
    const key = groupKey(group);
    const twin = key === null ? null : originals.get(key);
    const notes = Array.isArray(group.g) ? group.g : [];
    const twinNotes = twin && Array.isArray(twin.g) && twin.g.length === notes.length ? twin.g : null;
    if (startsAfter(group.time, end)) {
      removed.notes += notes.length;
      if (key !== null) goneKeys.add(key);
      continue;
    }
    const keep = [];
    const keepTwin = [];
    notes.forEach((note, i) => {
      if (startsAfter(note.time ?? group.time, end)) {
        removed.notes++;
        return;
      }
      cutNote(note, twinNotes?.[i], end);
      keep.push(note);
      if (twinNotes) keepTwin.push(twinNotes[i]);
    });
    if (!keep.length && !group.cursorOnly) {
      if (key !== null) goneKeys.add(key);
      continue;
    }
    group.g = keep;
    if (twinNotes) twin.g = keepTwin;
    if (group.cursorOnly && finite(group.duration) && Number(group.time) + Number(group.duration) > end) {
      const ratio = (end - Number(group.time)) / Number(group.duration);
      group.duration = end - Number(group.time);
      if (twin && finite(twin.duration)) twin.duration = Number(twin.duration) * ratio;
    }
    keptGroups.push(group);
  }
  instrument.notes = keptGroups;
  if (Array.isArray(instrument.notesOriginal)) {
    instrument.notesOriginal = instrument.notesOriginal.filter((group) => !goneKeys.has(groupKey(group)));
  }

  if (Array.isArray(instrument.measures)) {
    const kept = instrument.measures.filter((time) => !startsAfter(time, end));
    removed.bars = instrument.measures.length - kept.length;
    instrument.measures = kept;
  }

  for (const preset of instrument.presets || []) {
    if (!Array.isArray(preset.timestamps)) continue;
    const kept = preset.timestamps.filter((time) => !startsAfter(time, end));
    removed.presetChanges += preset.timestamps.length - kept.length;
    preset.timestamps = kept;
  }

  instrument.loudnessCurve = trimLoudnessCurve(instrument.loudnessCurve, end);
  return removed;
}

/** The loudness curve's steps up to the end (the steps before it measured the same sound). */
export function trimLoudnessCurve(curve, end) {
  if (!curve || !Array.isArray(curve.lufs) || !(Number(curve.step) > 0)) return curve;
  const t0 = Number(curve.t0) || 0;
  const count = Math.max(1, Math.ceil((end - t0) / Number(curve.step) - 1e-9));
  if (count >= curve.lufs.length) return curve;
  return {
    ...curve,
    durationSec: Math.min(Number(curve.durationSec) || end, end),
    lufs: curve.lufs.slice(0, count),
    ...(Array.isArray(curve.held) ? { held: curve.held.slice(0, count) } : {}),
  };
}

/**
 * The bar grid: beats at or after the end go, then bars left without beats; `_beatsOriginal` loses the same bars and
 * beats (it is matched to `_beats` by position, and Clear sync copies it back).
 *
 * @returns {{ beats: object[], beatsOriginal: object[], bars: number }}
 */
export function trimBeats(beats, beatsOriginal, end) {
  const list = Array.isArray(beats) ? beats : [];
  const originals = Array.isArray(beatsOriginal) ? beatsOriginal : [];
  const keptBeats = [];
  const keptOriginals = [];
  list.forEach((bar, i) => {
    const data = Array.isArray(bar?.data) ? bar.data : [];
    const kept = data.filter((time) => !startsAfter(time, end));
    if (!kept.length) return;
    keptBeats.push({ ...bar, data: kept });
    const original = originals[i];
    if (original) {
      const originalData = Array.isArray(original.data) ? original.data : [];
      keptOriginals.push({ ...original, data: originalData.slice(0, kept.length) });
    }
  });
  // Original bars with no synced twin (none normally) are kept as they were.
  for (let i = list.length; i < originals.length; i++) keptOriginals.push(originals[i]);
  return { beats: keptBeats, beatsOriginal: keptOriginals, bars: list.length - keptBeats.length };
}

/**
 * Lyrics: syllables sung from the end on go, a syllable held over it is shortened; lines and tracks left empty go.
 * @returns {{ lyrics: object, lines: number }} `lines` = lines removed
 */
export function trimLyrics(lyrics, end) {
  let lines = 0;
  const tracks = [];
  for (const track of lyrics?.tracks || []) {
    const keptLines = [];
    for (const line of track.lines || []) {
      const syllables = [];
      for (const syllable of line.syllables || []) {
        if (startsAfter(syllable.time, end)) continue;
        const time = Number(syllable.time);
        const duration = Number(syllable.duration);
        if (duration > 0 && time + duration > end + EPS) {
          const length = Math.max(0, Math.round((end - time) * 1000) / 1000);
          const ratio = length / duration;
          syllables.push({
            ...syllable,
            duration: length,
            ...(finite(syllable.originalDuration) ? { originalDuration: Math.round(Number(syllable.originalDuration) * ratio * 1000) / 1000 } : {}),
          });
        } else {
          syllables.push(syllable);
        }
      }
      if (syllables.length) keptLines.push({ ...line, syllables });
      else lines++;
    }
    if (keptLines.length) tracks.push({ ...track, lines: keptLines });
  }
  return { lyrics: { ...(lyrics || {}), tracks }, lines };
}

/**
 * Light cues: a cue lasts until the next one of its track, so only cues that start at or after the end go.
 * @returns {{ lights: object, cues: number }}
 */
export function trimLights(lights, end) {
  let cues = 0;
  const result = { ...(lights || {}) };
  for (const [name, track] of Object.entries(result)) {
    if (!track || !Array.isArray(track.color_timeline)) continue;
    const kept = track.color_timeline.filter((cue) => !startsAfter(cue?.time, end));
    cues += track.color_timeline.length - kept.length;
    result[name] = { ...track, color_timeline: kept };
  }
  return { lights: result, cues };
}

/** Sync points from the end on go (they would sit past the audio). */
export function trimSyncPoints(points, end) {
  const list = Array.isArray(points) ? points : [];
  const kept = list.filter((point) => !startsAfter(point?.start, end));
  return { syncPoints: kept, removed: list.length - kept.length };
}

/**
 * Trims the song data in place.
 *
 * @param {{ instruments: object[], beats: object[], beatsOriginal: object[], syncPoints: object[], lyrics: object, lights: object }} song
 * @param {number} end seconds
 * @returns {{ song: object, removed: { parts: Array<{ name: string, notes: number }>, notes: number, presetChanges: number, bars: number, lyricLines: number, lightCues: number, syncPoints: number } }}
 */
export function trimSongData(song, end) {
  const removed = { parts: [], notes: 0, presetChanges: 0, bars: 0, lyricLines: 0, lightCues: 0, syncPoints: 0 };
  (song.instruments || []).forEach((instrument, index) => {
    const part = trimInstrument(instrument, end);
    removed.parts.push({ name: instrument?.name || `#${index + 1}`, notes: part.notes });
    removed.notes += part.notes;
    removed.presetChanges += part.presetChanges;
  });
  const beats = trimBeats(song.beats, song.beatsOriginal, end);
  song.beats = beats.beats;
  song.beatsOriginal = beats.beatsOriginal;
  removed.bars = beats.bars;
  const lyrics = trimLyrics(song.lyrics, end);
  song.lyrics = lyrics.lyrics;
  removed.lyricLines = lyrics.lines;
  const lights = trimLights(song.lights, end);
  song.lights = lights.lights;
  removed.lightCues = lights.cues;
  const sync = trimSyncPoints(song.syncPoints, end);
  song.syncPoints = sync.syncPoints;
  removed.syncPoints = sync.removed;
  return { song, removed };
}

/** What a trim at `end` would remove, without changing anything (the dialog's summary). */
export function trimPreview(song, end) {
  return trimSongData(JSON.parse(JSON.stringify({
    instruments: (song.instruments || []).map((instrument) => ({
      name: instrument.name,
      notes: instrument.notes,
      measures: instrument.measures,
      presets: instrument.presets,
    })),
    beats: song.beats,
    beatsOriginal: [],
    syncPoints: song.syncPoints,
    lyrics: song.lyrics,
    lights: song.lights,
  })), end).removed;
}
