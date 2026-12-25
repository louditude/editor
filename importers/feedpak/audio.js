/**
 * The recordings of the package: the full mix, and the instruments on their own when somebody has split it. The files
 * stay as they are.
 */
import { MAX_GAME_AUDIO_TRACKS } from "../../src/constants/stemAudio.js";
import { encodeWav } from "../../src/utils/encodeWav.js";
import { list, text } from "./pack.js";

const FULL = "full";
const TYPES = { ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", wav: "audio/wav", mp3: "audio/mpeg", flac: "audio/flac", m4a: "audio/mp4", aac: "audio/aac" };
const CODECS = { vorbis: "ogg", opus: "ogg", pcm: "wav", mp3: "mp3", flac: "flac", aac: "m4a" };
/** Track names as the editor and the game give them to a song's stems. */
const NAMES = [[/drum|percussion/i, "Drums"], [/bass/i, "Bass"], [/^guitars?$/i, "Guitar"], [/^(vocals?|voice)([_ -][a-z]{2,3})?$/i, "Vocals"], [/^(piano|keys|keyboards?)$/i, "Piano"], [/^(other|rest)$/i, "Other"]];
/** Helpers for practising, not the song. */
const NOT_MUSIC = /click|metronome|count.?in/i;
/** Whether a stem sounds when the song opens. People write it by hand, too. */
const isOn = (value) => value === true || /^(true|on|yes)$/i.test(text(value));

const plainName = (id) => id.replace(/[_-]+/g, " ").replace(/^./, (first) => first.toUpperCase());

/**
 * @param {{ manifest: object, bytes: (path: unknown) => Promise<Uint8Array|null> }} pack
 * @returns {Promise<{ mix: Blob|null, stems: Array<{ id: string, name: string, file: Blob }> }>}
 */
export async function openAudio({ manifest, bytes }) {
  let mix = null;
  const stems = [];
  const isFull = (stem) => text(stem?.id).toLowerCase() === FULL;
  const music = list(manifest.stems).filter((stem) => stem && !NOT_MUSIC.test(`${text(stem.id)} ${text(stem.name)}`));
  // One that is off beside others that are on is another take or the voice in another language.
  const someOn = music.some((stem) => !isFull(stem) && isOn(stem.default));
  for (const stem of music) {
    const id = text(stem.id);
    if (someOn && !isFull(stem) && !isOn(stem.default)) continue;
    const data = await bytes(stem.file);
    if (!data?.length) continue;
    const ending = CODECS[text(stem.codec).toLowerCase()] ?? text(stem.file).split(".").at(-1).toLowerCase();
    const file = new Blob([data], { type: TYPES[ending] ?? "audio/ogg" });
    if (isFull(stem)) mix = file;
    else {
      const wanted = NAMES.find(([pattern]) => pattern.test(id))?.[1] ?? (text(stem.name) || plainName(id) || "Stem");
      const taken = stems.filter(({ base }) => base === wanted).length;
      stems.push({ id, base: wanted, name: taken ? `${wanted} ${taken + 1}` : wanted, file });
    }
  }
  return { mix, stems: stems.map(({ id, name, file }) => ({ id, name, file })) };
}

/** The stems are the mix, taken apart, when it holds them at about their own level. */
const SAME_LEVEL = [0.8, 1.25];
/** What the stems leave out is worth a track when a second of it is this loud, by itself and against the mix. */
const HEARD = 0.01;
const HEARD_IN_MIX = 0.2;

/**
 * What the full mix has and the stems do not, for example the strings of a song split into guitar, bass, drums and
 * voice. Without it they would be missing in the editor.
 * @param {(file: Blob) => Promise<{ sampleRate: number, channels: Float32Array[] }>} decode
 * @returns {Promise<{ rest: Blob|null, fits: boolean }>} `fits` is false when the stems are not parts of this mix
 */
export async function findRest(mix, stems, decode) {
  const { sampleRate, channels } = await decode(mix);
  const sides = [channels[0], channels[1] ?? channels[0]];
  const length = sides[0].length;
  const sum = [new Float32Array(length), new Float32Array(length)];
  for (const { file } of stems) {
    const stem = (await decode(file)).channels;
    sum.forEach((side, index) => {
      const source = stem[index] ?? stem[0];
      const count = Math.min(length, source.length);
      for (let at = 0; at < count; at += 1) side[at] += source[at];
    });
  }
  let both = 0;
  let own = 0;
  sides.forEach((side, index) => {
    for (let at = 0; at < length; at += 1) {
      both += side[at] * sum[index][at];
      own += sum[index][at] ** 2;
    }
  });
  const level = own ? both / own : 0;
  if (level < SAME_LEVEL[0] || level > SAME_LEVEL[1]) return { rest: null, fits: false };

  let heard = false;
  for (let from = 0; from < length; from += sampleRate) {
    const stop = Math.min(length, from + sampleRate);
    let [left, full] = [0, 0];
    sides.forEach((side, index) => {
      for (let at = from; at < stop; at += 1) {
        full += side[at] ** 2;
        left += (side[at] - sum[index][at]) ** 2;
      }
    });
    const loud = Math.sqrt(left / (2 * (stop - from)));
    if (loud > HEARD && loud > HEARD_IN_MIX * Math.sqrt(full / (2 * (stop - from)))) heard = true;
  }
  if (!heard) return { rest: null, fits: true };
  const [left, right] = sides.map((side, index) => side.map((value, at) => value - sum[index][at]));
  return { rest: encodeWav(left, right, sampleRate), fits: true };
}

/**
 * The song's tracks. The mix never plays together with its stems.
 * @returns {Promise<{ tracks: Array<{ id?: string, name: string, file: Blob }>, refused: boolean }>} `refused`: there are stems, but
 *   the song cannot be put together from them, so the mix came along
 */
export async function chooseTracks({ mix, stems }, useStems, decode) {
  if (!mix) return { tracks: stems, refused: false };
  const whole = [{ name: "Full song", file: mix }];
  if (!useStems || !stems.length) return { tracks: whole, refused: false };
  const { rest, fits } = await findRest(mix, stems, decode);
  const tracks = rest ? [...stems, { name: stems.some(({ name }) => name === "Other") ? "Rest" : "Other", file: rest }] : stems;
  return fits && tracks.length <= MAX_GAME_AUDIO_TRACKS ? { tracks, refused: false } : { tracks: whole, refused: true };
}
