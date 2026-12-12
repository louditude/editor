import { projectStore } from "@/store/project";
import { STEM_AUDIO_ROLE_ORDER, STEM_ENGINE_NAMES, STEM_VOCALS, resolveStemAudioIndexForInstrument } from "@/constants/stemAudio";
import { INSTRUMENT_TYPE } from "@/constants/instrumentTypes";
import { moveFragmentChannels } from "@/utils/fragmentMove";
import { t } from "@/i18n/t";

/**
 * Merging audio tracks, splitting one track (by the parts' notes or into stems) and moving a fragment's sound from one
 * track to another (owner 2026-11-12: a split that went wrong is merged back, a track that holds two instruments is
 * split by their notes; 2026-12-06: any track into stems, merge into a picked track, move a fragment by hand).
 * docs/architecture/stem-engine.md § Merge tracks, § Split by notes, § Split a track into stems, § Move a fragment.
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
 * Puts a merged track in place of the tracks it was made from: it takes the first one's place (or that of `into`, a
 * merge into a picked track), the others leave, and every reference follows (projectStore.remapAudioIds). Sync, so it
 * can be tested without Web Audio.
 *
 * @param {{ indexes: number[], name: string, file: File, into?: number }} params
 * @returns {boolean} false when fewer than two of the tracks are still in the project
 */
export function applyMergedTrack({ indexes, name, file, into }) {
  const merged = trackIndexes(indexes);
  if (merged.length < 2 || !(file instanceof Blob)) return false;
  const keep = merged.includes(Number(into)) ? Number(into) : merged[0];
  const gone = merged.filter((index) => index !== keep);
  // Where the kept track ends up once the tracks before it have left.
  const target = keep - gone.filter((index) => index < keep).length;
  const mergedSet = new Set(merged);

  projectStore._audios[keep] = { file, description: String(name || "").trim() || defaultMergedName(merged.map((i) => projectStore._audios[i]?.description), mergedPartTypes(merged)) };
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
 * "Merge into" of the audio track dialog (owner 2026-12-06): the track's sound is added to the picked track, which
 * keeps its place and name; the track leaves and its parts, lyrics and light cues follow the picked one.
 *
 * @param {{ from: number, into: number }} params track indices
 * @returns {Promise<boolean>} whether the project changed
 */
export async function mergeIntoTrack({ from, into }) {
  const audios = projectStore.getAudios();
  const source = audios[from]?.file;
  const target = audios[into]?.file;
  if (from === into || !(source instanceof Blob) || !(target instanceof Blob)) return false;
  const name = audios[into].description || "";

  const { mixAudioFilesToWav } = await import("@/utils/previewAudio");
  const wav = await mixAudioFilesToWav([target, source], { sampleRate: 48000 });

  const now = [source, target].map((file) => projectStore.getAudios().findIndex((audio) => audio.file === file));
  if (now.some((index) => index < 0)) return false;
  const file = new File([wav], `merged_${fileSafe(name || "track")}.wav`, { type: "audio/wav" });
  if (!applyMergedTrack({ indexes: now, name, file, into: now[1] })) return false;
  // The picked track keeps its name as it was, also an empty one (the lanes show "Audio N" for it).
  projectStore.getAudios()[now[1] - (now[0] < now[1] ? 1 : 0)].description = name;
  return true;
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

/** "guitar" -> "Guitar". */
function stemRole(name) {
  return STEM_AUDIO_ROLE_ORDER[STEM_ENGINE_NAMES.indexOf(name)];
}

/**
 * Replaces one track of a song that has other tracks with the stems the stem model made of it (owner 2026-12-06: any
 * audio track can be split into stems; the song's single full mix still goes through StemApplyService). The stems take
 * the track's place, in STEM_AUDIO_ROLE_ORDER, without the moved ones (`stemMoves`, src/stemEngine/stemMoves.js); a
 * name another track already has gets a number ("Other 2").
 *
 * - A part that played over the split track plays over its own stem instead (resolveStemAudioIndexForInstrument; a
 *   moved stem's parts over the stem that took its sound) and keeps its other tracks.
 * - Lyrics over the split track: the Vocals stem (or where its sound went). A light cue: the first stem.
 * - Parts that did not play over the track do not change.
 *
 * The track is found by identity (`sourceFile`): when it left the project meanwhile, nothing changes.
 *
 * @param {{ sourceFile: File, stems: Record<string, Uint8Array|Blob>, stemMoves?: Record<string, string>, songKey?: string }} params
 * @returns {string[]|null} the new tracks' names, null when the track is gone
 */
export function applyTrackStems({ sourceFile, stems, stemMoves = {}, songKey }) {
  const missing = STEM_ENGINE_NAMES.filter((name) => !stems?.[name] && !stemMoves[name]);
  if (missing.length) {
    throw new Error(t("stems.errors.missingStems", { stems: missing.join(", ") }, missing.length));
  }
  const source = projectStore.getAudios().findIndex((audio) => audio.file === sourceFile);
  if (source < 0) return null;

  const roles = STEM_AUDIO_ROLE_ORDER.filter((role, i) => !stemMoves[STEM_ENGINE_NAMES[i]]);
  const names = splitTrackNames(roles, source);
  const added = roles.map((role, k) => ({
    file: new File([stems[role.toLowerCase()]], `${songKey || "song"}_${fileSafe(names[k])}.mp3`, { type: "audio/mpeg" }),
    description: names[k],
  }));
  const count = added.length;
  const newIndexes = added.map((_, k) => source + k);
  /** role -> its new track (a moved stem: the track that took its sound) */
  const roleTrack = Object.fromEntries(roles.map((role, k) => [role, source + k]));
  for (const [from, to] of Object.entries(stemMoves)) roleTrack[stemRole(from)] = roleTrack[stemRole(to)];
  const wasActive = projectStore.getActiveAudioId() === source;

  projectStore._audios.splice(source, 1, ...added);
  projectStore.remapAudioIds((old) => (old < source ? [old] : old === source ? newIndexes : [old + count - 1]), [source]);

  const own = (ids, track) => [...new Set([...(ids || []).filter((id) => !newIndexes.includes(id)), track])].sort((a, b) => a - b);
  projectStore.getInstruments().forEach((instrument) => {
    if (!(instrument.audioIds || []).some((id) => newIndexes.includes(id))) return;
    const role = STEM_AUDIO_ROLE_ORDER[resolveStemAudioIndexForInstrument({ instrumentType: instrument.type, trackName: instrument.name })];
    instrument.audioIds = own(instrument.audioIds, roleTrack[role]);
  });
  projectStore.getLyricsTracks().forEach((track) => {
    if ((track.audioIds || []).some((id) => newIndexes.includes(id))) {
      track.audioIds = own(track.audioIds, roleTrack[STEM_AUDIO_ROLE_ORDER[STEM_VOCALS]]);
    }
  });

  if (wasActive) {
    // Show the stem of the part being edited, else the first one.
    const active = projectStore.getInstrumentByIndex(projectStore.getActiveInstrumentId());
    const mine = (active?.audioIds || []).find((id) => newIndexes.includes(id));
    projectStore.setActiveAudioId(mine ?? source);
  }
  projectStore.clearVolumes();
  projectStore.audioRevision++;
  return names;
}

/**
 * Swaps track files and remembers it for Ctrl+Z (undoAudioEdit). Parts over a changed track measure their loudness
 * curve again (refreshLinkedLoudnessCurves after this).
 *
 * @param {{ index: number, file: File }[]} changes
 */
function replaceTrackFiles(changes) {
  const undo = { changes: [] };
  const touched = new Set();
  changes.forEach(({ index, file }) => {
    const audio = projectStore.getAudios()[index];
    undo.changes.push({ before: audio.file, after: file });
    audio.file = file;
    touched.add(index);
  });
  projectStore.getInstruments().forEach((instrument) => {
    if ((instrument.audioIds || []).some((id) => touched.has(Number(id)))) instrument.loudnessCurveSource = [];
  });
  projectStore.clearVolumes();
  projectStore.audioRevision++;
  return undo;
}

/**
 * Moves the sound of [start, end] (seconds) from one track into another (owner 2026-12-06; both editions: Web Audio).
 * Both tracks are decoded at 48 kHz (the game's mixer rate), changed (src/utils/fragmentMove.js: 20 ms ramps at the
 * edges, the two still add up to the same sound) and kept as WAV; the save encodes them to Ogg like every track.
 * Ctrl+Z undoes it (undoAudioEdit) until the song is closed.
 *
 * @param {{ from: number, to: number, start: number, end: number }} params
 * @returns {Promise<boolean>} false when a track left the project (or its file changed) while decoding
 */
export async function moveAudioFragment({ from, to, start, end }) {
  const audios = projectStore.getAudios();
  const files = [audios[from]?.file, audios[to]?.file];
  if (from === to || files.some((file) => !(file instanceof Blob)) || !(end > start)) return false;

  const { decodeFilesToStereo, encodeWav } = await import("@/utils/previewAudio");
  const { sampleRate, tracks } = await decodeFilesToStereo(files, { sampleRate: 48000 });
  const moved = moveFragmentChannels(tracks[0], tracks[1], sampleRate, Math.max(0, start), end);
  const named = (file, channels) => {
    const index = projectStore.getAudios().findIndex((audio) => audio.file === file);
    const name = fileSafe(projectStore.getAudios()[index]?.description || "track");
    return new File([encodeWav(channels.left, channels.right, sampleRate)], `${name}.wav`, { type: "audio/wav" });
  };
  return applyMovedFragment({ before: files, after: [named(files[0], moved.source), named(files[1], moved.target)] });
}

/**
 * Puts the files a fragment move made in place of the two tracks' files and remembers it for Ctrl+Z. Sync, so it can
 * be tested without Web Audio.
 *
 * @param {{ before: File[], after: File[] }} params the source's and the target's file, before and after the move
 * @returns {boolean} false when a track left the project (or its file changed) meanwhile
 */
export function applyMovedFragment({ before, after }) {
  const at = before.map((file) => projectStore.getAudios().findIndex((audio) => audio.file === file));
  if (at.length !== 2 || at.some((index) => index < 0) || at[0] === at[1] || after.some((file) => !(file instanceof Blob))) return false;
  projectStore.pushAudioUndo(replaceTrackFiles(at.map((index, k) => ({ index, file: after[k] }))));
  return true;
}

/**
 * Ctrl+Z: puts back the files of the last fragment move. The tracks are found by their files: when one was merged,
 * split or deleted since, nothing changes and the entry is dropped.
 *
 * @returns {"none"|"undone"|"changed"}
 */
export function undoAudioEdit() {
  const entry = projectStore.popAudioUndo();
  if (!entry) return "none";
  const audios = projectStore.getAudios();
  const at = entry.changes.map(({ after }) => audios.findIndex((audio) => audio.file === after));
  if (at.some((index) => index < 0)) return "changed";
  const changes = entry.changes.map(({ before }, k) => ({ index: at[k], file: before }));
  replaceTrackFiles(changes);
  return "undone";
}
