import { projectStore } from "@/store/project";
import { STEM_AUDIO_ROLE_ORDER } from "@/constants/stemAudio";
import { INSTRUMENT_TYPE } from "@/constants/instrumentTypes";

/**
 * Merging audio tracks and splitting one track by the parts' notes (owner 2026-11-12: a split that went wrong is
 * merged back, a track that holds two instruments is split by their notes). docs/architecture/stem-engine.md
 * § Merge tracks and § Split by notes.
 *
 * Every part, lyrics track and light cue points at tracks by index (`audioIds`, `audio_channel`), and the game mutes
 * a part's tracks while it is played, so both edits move those references (projectStore.remapAudioIds): a part that
 * played over any merged track plays over the merged one; a split track's parts get their own new tracks, and a part
 * left out of the split all of them.
 */

/** "Lead & Rhythm" -> "Lead_Rhythm": a file name part. */
function fileSafe(name) {
  return String(name).replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "track";
}

/** Distinct, valid track indices, low to high. */
function trackIndexes(indexes) {
  const count = projectStore.getAudioCount();
  return [...new Set((indexes || []).map(Number))].filter((i) => Number.isInteger(i) && i >= 0 && i < count).sort((a, b) => a - b);
}

/** INSTRUMENT_TYPE -> the stem role that names a merged track of that instrument. */
const ROLE_BY_TYPE = {
  [INSTRUMENT_TYPE.GUITAR]: "Guitar",
  [INSTRUMENT_TYPE.BASS]: "Bass",
  [INSTRUMENT_TYPE.PIANO]: "Piano",
  [INSTRUMENT_TYPE.DRUMS]: "Drums",
};

/**
 * The merged track's name: a stem role every name holds ("Lead Guitar" + "Guitar other" -> "Guitar"), else the
 * instrument of every part that plays over the tracks ("Lead" + "Rhythm" + "Lead & Rhythm" with guitar parts only ->
 * "Guitar"), else the first track's name. Saved into the song (the game's stem panel shows it): English, like the
 * stem names.
 *
 * @param {string[]} names
 * @param {number[]} [partTypes] INSTRUMENT_TYPE of each part over the tracks (mergedPartTypes)
 */
export function defaultMergedName(names, partTypes = []) {
  const list = (names || []).map((name) => String(name || "").trim()).filter(Boolean);
  const role = list.length && STEM_AUDIO_ROLE_ORDER.find((candidate) =>
    list.every((name) => new RegExp(`\\b${candidate}\\b`, "i").test(name))
  );
  if (role) return role;
  const types = [...new Set(partTypes || [])];
  if (types.length === 1 && ROLE_BY_TYPE[types[0]]) return ROLE_BY_TYPE[types[0]];
  return list[0] || "Mix";
}

/** INSTRUMENT_TYPE of every part that plays over any of the tracks. */
export function mergedPartTypes(indexes) {
  const merged = new Set(trackIndexes(indexes));
  return projectStore.getInstruments()
    .filter((instrument) => (instrument.audioIds || []).some((id) => merged.has(Number(id))))
    .map((instrument) => instrument.type);
}

/**
 * What a merge changes, for the dialog: the parts and lyrics tracks that will play over the merged track, and the
 * parts among them that played over only some of the merged tracks (they now mute the whole merged track).
 *
 * @param {number[]} indexes the tracks to merge
 * @returns {{ parts: string[], partly: string[], lyrics: number }}
 */
export function mergeEffects(indexes) {
  const merged = new Set(trackIndexes(indexes));
  const parts = [];
  const partly = [];
  projectStore.getInstruments().forEach((instrument, index) => {
    const ids = (instrument.audioIds || []).map(Number);
    const inside = ids.filter((id) => merged.has(id));
    if (!inside.length) return;
    const name = instrument.name || `#${index + 1}`;
    parts.push(name);
    if (inside.length < merged.size) partly.push(name);
  });
  const lyrics = projectStore.getLyricsTracks().filter((track) => (track.audioIds || []).some((id) => merged.has(Number(id)))).length;
  return { parts, partly, lyrics };
}

/**
 * Puts a merged track in place of the tracks it was made from: it takes the first one's place, the others leave,
 * and every reference follows (projectStore.remapAudioIds). Sync, so it can be tested without Web Audio.
 *
 * @param {{ indexes: number[], name: string, file: File }} params
 * @returns {boolean} false when fewer than two of the tracks are still in the project
 */
export function applyMergedTrack({ indexes, name, file }) {
  const merged = trackIndexes(indexes);
  if (merged.length < 2 || !(file instanceof Blob)) return false;
  const target = merged[0];
  const gone = merged.slice(1);
  const mergedSet = new Set(merged);

  projectStore._audios[target] = { file, description: String(name || "").trim() || defaultMergedName(merged.map((i) => projectStore._audios[i]?.description), mergedPartTypes(merged)) };
  for (const index of [...gone].reverse()) projectStore._audios.splice(index, 1);

  projectStore.remapAudioIds(
    (old) => (mergedSet.has(old) ? [target] : [old - gone.filter((index) => index < old).length]),
    merged
  );
  projectStore.clearVolumes();
  projectStore.audioRevision++;
  return true;
}

/**
 * Merges audio tracks into one (both editions: Web Audio, no stem engine). The sum is a 48 kHz WAV (the game's mixer
 * rate); the save encodes it to Ogg Vorbis like every track, so the sound goes through one lossy encode only.
 *
 * @param {{ indexes: number[], name: string }} params
 * @returns {Promise<boolean>} whether the project changed (false when a track left the project while mixing)
 */
export async function mergeAudioTracks({ indexes, name }) {
  const merged = trackIndexes(indexes);
  const files = merged.map((index) => projectStore.getAudios()[index]?.file);
  if (merged.length < 2 || files.some((file) => !(file instanceof Blob))) return false;

  const { mixAudioFilesToWav } = await import("@/utils/previewAudio");
  const wav = await mixAudioFilesToWav(files, { sampleRate: 48000 });

  // The project may have changed while decoding (a track deleted, another song opened): merge only the same files.
  const now = files.map((file) => projectStore.getAudios().findIndex((audio) => audio.file === file));
  if (now.some((index) => index < 0)) return false;
  const file = new File([wav], `merged_${fileSafe(name)}.wav`, { type: "audio/wav" });
  return applyMergedTrack({ indexes: now, name, file });
}

/**
 * Names for the tracks of a split by notes: the sidecar's names (the parts', "Lead & Rhythm" for a shared one), the
 * remainder "<track> other" ("Other" stays "Other"); a name another track already has gets a number.
 */
function splitTrackNames(names, sourceIndex) {
  const taken = new Set(projectStore.getAudios().filter((_, i) => i !== sourceIndex).map((audio) => String(audio.description || "").toLowerCase()));
  return names.map((raw) => {
    const base = String(raw || "").trim() || "Track";
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    taken.add(name.toLowerCase());
    return name;
  });
}

/** "Guitar" -> "Guitar other"; the Other stem's remainder is still "Other". */
export function remainderTrackName(sourceName) {
  const name = String(sourceName || "").trim();
  if (!name || /^other$/i.test(name)) return "Other";
  return `${name} other`;
}

/**
 * Replaces a track with the tracks a split by notes made of it (`stems:split-parts`, demucs_sidecar/guitar_parts.py):
 * one per picked part (a shared one where parts play the same), maybe a remainder. They take the track's place.
 *
 * - A picked part keeps its other tracks and gets its own new ones (`partTracks`), also when it did not play over
 *   the split track before (its sound is in the new tracks).
 * - A part left out that played over the split track plays over every new track (its sound is somewhere in them).
 * - Lyrics follow the same rule as a part left out; a light cue that followed the track follows the first new one.
 *
 * The track is found by identity (`sourceFile`): when it left the project meanwhile, nothing changes.
 *
 * @param {object} params
 * @param {File} params.sourceFile the split track's file
 * @param {{ name: string, data: Uint8Array|Blob }[]} params.tracks the sidecar's tracks, in order
 * @param {Uint8Array|Blob|null} [params.remainder] the sound no part's notes explain, as a track of its own
 * @param {object[]} params.partInstruments the picked parts (projectStore instruments), same order as `partTracks`
 * @param {number[][]} params.partTracks per picked part: indices into `tracks`
 * @param {string} params.songKey file name prefix
 * @returns {boolean} whether the split was applied
 */
export function applyPartSplit({ sourceFile, tracks, remainder = null, partInstruments, partTracks, songKey }) {
  const source = projectStore.getAudios().findIndex((audio) => audio.file === sourceFile);
  if (source < 0 || !Array.isArray(tracks) || !tracks.length) return false;

  const sourceName = projectStore.getAudios()[source].description || "";
  const names = splitTrackNames(tracks.map((track) => track.name).concat(remainder ? [remainderTrackName(sourceName)] : []), source);
  const datas = tracks.map((track) => track.data).concat(remainder ? [remainder] : []);
  const added = datas.map((data, k) => ({
    file: new File([data], `${songKey || "song"}_${fileSafe(names[k])}.mp3`, { type: "audio/mpeg" }),
    description: names[k],
  }));
  const count = added.length;
  const newIndexes = added.map((_, k) => source + k);
  const wasActive = projectStore.getActiveAudioId() === source;

  projectStore._audios.splice(source, 1, ...added);
  projectStore.remapAudioIds((old) => (old < source ? [old] : old === source ? newIndexes : [old + count - 1]), [source]);

  const instruments = projectStore.getInstruments();
  (partInstruments || []).forEach((given, p) => {
    // A part deleted while the split ran gets no tracks (and does not hand them to another). The store's own
    // (reactive) object is changed, also when `given` is its raw object: the lanes must follow.
    const at = given ? instruments.indexOf(given) : -1;
    if (at < 0) return;
    const instrument = instruments[at];
    const own = (partTracks?.[p] || []).filter((k) => Number.isInteger(k) && k >= 0 && k < tracks.length).map((k) => source + k);
    if (!own.length) return;
    const others = (instrument.audioIds || []).filter((id) => !newIndexes.includes(id));
    instrument.audioIds = [...new Set([...others, ...own])].sort((a, b) => a - b);
    instrument.loudnessCurveSource = [];
  });

  if (wasActive) {
    // Show the new track of the part being edited, else the first new one.
    const active = projectStore.getInstrumentByIndex(projectStore.getActiveInstrumentId());
    const mine = (active?.audioIds || []).find((id) => newIndexes.includes(id));
    projectStore.setActiveAudioId(mine ?? source);
  }
  projectStore.clearVolumes();
  projectStore.audioRevision++;
  return true;
}
