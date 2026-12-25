/**
 * Trim the song's end (owner 2026-11-13): every audio track is cut at the new end, every part's notes, the lyrics,
 * preset changes, light cues, bars and sync points stop there, and the song length (`manifestMeta.seconds`) becomes
 * it. The song data side is src/utils/songTrim.js. See docs/flows/trim-end.md.
 *
 * Both editions: Web Audio, no stem engine. A cut track is a 48 kHz WAV (the game's mixer rate), which the save
 * encodes to Ogg Vorbis like every track (one more lossy encode for a track that was Ogg already, as with Merge
 * tracks).
 */
import { projectStore } from "@/store/project";
import { audioFileSeconds } from "@/services/SongLengthService";
import { encodeWav } from "@/utils/encodeWav";
import { roundSongSeconds } from "@/utils/songLength";
import { trimPreview, trimSongData } from "@/utils/songTrim";

const SAMPLE_RATE = 48000;
/** Every cut ends with at least this fade, so the last sample does not click. */
export const MIN_FADE_SECONDS = 0.01;
/** The shortest song a trim may leave. */
export const MIN_SONG_SECONDS = 1;

/** The song data a trim works on, as songTrim.js takes it. */
function songData() {
  return {
    instruments: projectStore.getInstruments(),
    beats: projectStore.getBeats(),
    beatsOriginal: projectStore.getBeatsOriginal(),
    syncPoints: projectStore.getMultiSyncPoints(),
    lyrics: projectStore.getLyrics(),
    lights: projectStore._manifestMeta?.lights,
  };
}

/** What a trim at `end` would remove (the dialog's summary). */
export function previewTrim(end) {
  return trimPreview(songData(), end);
}

/**
 * Cuts one audio file at `end` with a linear fade over the last `fadeSeconds`.
 * @returns {Promise<Blob|null>} a stereo 48 kHz WAV, or null when the file ends before `end` (left as it is)
 */
export async function cutAudioFile(file, end, fadeSeconds = 0) {
  if (!(file instanceof Blob)) return null;
  if ((await audioFileSeconds(file)) <= end) return null;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) throw new Error("Web Audio API is not available.");
  const context = new AudioContextClass({ sampleRate: SAMPLE_RATE });
  try {
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    const frames = Math.min(decoded.length, Math.round(end * decoded.sampleRate));
    if (frames >= decoded.length) return null;
    const left = decoded.getChannelData(0).slice(0, frames);
    const right = (decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : decoded.getChannelData(0)).slice(0, frames);
    const fadeFrames = Math.min(frames, Math.round(Math.max(MIN_FADE_SECONDS, Number(fadeSeconds) || 0) * decoded.sampleRate));
    for (let i = 0; i < fadeFrames; i++) {
      const gain = i / fadeFrames; // 0 at the last sample
      left[frames - 1 - i] *= gain;
      right[frames - 1 - i] *= gain;
    }
    return encodeWav(left, right, decoded.sampleRate);
  } finally {
    await context.close().catch(() => {});
  }
}

function trimmedName(file, index) {
  const base = String(file?.name || `audio${index}`).replace(/\.[^.]+$/, "");
  return `${base.replace(/_trimmed$/, "")}_trimmed.wav`;
}

/**
 * Trims the open song at `end` seconds.
 *
 * @param {{ end: number, fadeSeconds?: number }} params
 * @returns {Promise<{ ok: boolean, reason?: "changed", removed?: object, tracks?: number }>}
 *   `tracks` = audio tracks that were cut; `reason: "changed"` when the tracks changed while they were cut
 */
export async function trimSongEnd({ end, fadeSeconds = 0 }) {
  const audios = projectStore.getAudios();
  const files = audios.map((audio) => audio?.file);
  const splitSource = projectStore.getSplitSource();

  // Cut everything first: a failed decode leaves the song as it was.
  const cut = [];
  for (const file of files) {
    cut.push(await cutAudioFile(file, end, fadeSeconds));
  }
  // The mix a stem split replaced ("Split again" splits it once more): cut too, or the stems would grow back.
  const cutSplitSource = splitSource?.file ? await cutAudioFile(splitSource.file, end, fadeSeconds) : null;

  const now = projectStore.getAudios().map((audio) => audio?.file);
  if (now.length !== files.length || now.some((file, i) => file !== files[i])) {
    return { ok: false, reason: "changed" };
  }

  let tracks = 0;
  cut.forEach((blob, index) => {
    if (!blob) return;
    projectStore._audios[index] = {
      ...projectStore._audios[index],
      file: new File([blob], trimmedName(files[index], index), { type: "audio/wav" }),
    };
    tracks++;
  });
  if (cutSplitSource) {
    projectStore.setSplitSource({ ...splitSource, file: new File([cutSplitSource], trimmedName(splitSource.file, 0), { type: "audio/wav" }) });
  }

  const song = songData();
  const { removed } = trimSongData(song, end);
  projectStore.setBeats(song.beats);
  projectStore.setBeatsOriginal(song.beatsOriginal);
  projectStore.setMultiSyncPoints(song.syncPoints);
  projectStore.clearSyncUndo();
  projectStore.setLyrics(song.lyrics);
  projectStore.updateMeta({ lights: song.lights });

  // The song now ends at the longest track: the cut ones end at `end`; a song whose every track was shorter keeps
  // its length (the dialog does not offer a trim past the end).
  if (tracks) {
    projectStore.setDuration(roundSongSeconds(end));
  }
  projectStore.clearVolumes();
  projectStore.audioRevision++;
  return { ok: true, removed, tracks };
}
