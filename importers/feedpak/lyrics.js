/** The words of the song: syllables in seconds of the recording. */
import { groupSyllablesByCapitals, normalizeLyricsTrack, stripSuffixMarks } from "../../src/services/LyricsService.js";
import { list, number, text } from "./pack.js";

/** A pitch belongs to the syllable that begins this near to it, in seconds. */
const SAME_TIME = 0.03;
/** As many as a song draft takes (src/importers/songDraft.js). */
const MAX_TRACKS = 8;

function linesOf(source, pitches) {
  const lines = [[]];
  for (const entry of list(source)) {
    // "-" joins the next syllable to this one, "+" ends the line.
    const { text: word, found } = stripSuffixMarks(entry?.w, ["+", "-"]);
    const time = number(entry?.t);
    if (word && time >= 0) {
      const duration = Math.max(0, number(entry.d, 0));
      const midi = pitches.find((note) => Math.abs(note.time - time) <= SAME_TIME)?.midi;
      lines.at(-1).push({ text: word, time, duration, originalTime: time, originalDuration: duration, ...(found.has("-") && { join: true }), ...(midi && { midi }) });
    }
    if (found.has("+") && lines.at(-1).length) lines.push([]);
  }
  const written = lines.filter(({ length }) => length);
  return written.length === 1 ? groupSyllablesByCapitals(written[0]) : written.map((syllables) => ({ syllables }));
}

/**
 * @param {{ manifest: object, json: (path: unknown) => Promise<any> }} pack
 * @param {Array<{ id?: string, name: string }>} recordings - the song's tracks: the words are linked to the voice
 */
export async function readLyrics({ manifest, json }, recordings) {
  const read = (path) => json(path).catch((error) => {
    console.warn("[feedpak] lyrics skipped", error);
    return null;
  });
  const pitches = list((await read(manifest.vocal_pitch))?.notes)
    .map((note) => ({ time: number(note?.t), midi: number(note?.midi) }))
    .filter(({ time, midi }) => time >= 0 && Number.isInteger(midi) && midi > 0 && midi <= 127);

  const listed = list(manifest.lyric_tracks).filter((track) => text(track?.file));
  // "lyrics" is the first of the tracks once more.
  const main = text(manifest.lyrics) && !listed.some(({ file }) => text(file) === text(manifest.lyrics)) ? [{ file: manifest.lyrics }] : [];
  const tracks = [];
  const voiceOf = (stem) => {
    const own = recordings.findIndex(({ id }) => text(stem) && id === text(stem));
    return own >= 0 ? own : recordings.findIndex(({ name }) => name === "Vocals");
  };
  for (const { file, language, kind, name, stem } of [...main, ...listed].slice(0, MAX_TRACKS)) {
    const isText = kind === "translation" || kind === "transliteration";
    const lines = linesOf(await read(file), isText ? [] : pitches);
    if (!lines.length) continue;
    tracks.push(normalizeLyricsTrack({
      // "Original" says which of the tracks it is, not who sings.
      name: text(name).replace(/^original$/i, "") || (isText ? `Vocals (${kind})` : "Vocals"),
      lang: text(language) || (isText ? "" : text(manifest.language)),
      timing: "audio",
      audioIds: voiceOf(stem) >= 0 ? [voiceOf(stem)] : [],
      lines,
    }));
  }
  return tracks;
}
