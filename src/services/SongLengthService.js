/**
 * Song length (`manifestMeta.seconds`) measured from the project's audio (game T-259, 2026-10-28; rules in
 * src/utils/songLength.js). The game ends a song there, so nobody types it and no import's metadata sets it: it is
 * measured after an import, when Edit Project / Edit Lights open, and on every save.
 *
 * Each file is decoded once per session (cached per File object: a replaced track is a new File) at a low rate:
 * only its length is wanted.
 */
import { projectStore } from "@/store/project";
import { songSecondsFromTracks } from "@/utils/songLength";
import { t } from "@/i18n/t";

const DECODE_SAMPLE_RATE = 8000;

/** Blob -> Promise<number> (seconds) */
const _seconds = new WeakMap();
let _decodeContext = null;

function decodeContext() {
  if (!_decodeContext) {
    _decodeContext = new window.OfflineAudioContext(1, 1, DECODE_SAMPLE_RATE);
  }
  return _decodeContext;
}

/** Length of one audio file in seconds; rejects when the browser cannot decode it. */
export function audioFileSeconds(file) {
  let seconds = _seconds.get(file);
  if (!seconds) {
    seconds = file.arrayBuffer()
      .then((buffer) => decodeContext().decodeAudioData(buffer))
      .then((decoded) => decoded.duration);
    _seconds.set(file, seconds);
    seconds.catch(() => {
      if (_seconds.get(file) === seconds) {
        _seconds.delete(file); // try again next time
      }
    });
  }
  return seconds;
}

/**
 * @returns {Promise<{ seconds: number|null, tracks: Array<{ index: number, name: string, seconds: number|null, error?: string }> }>}
 *   `seconds` = the longest track, null when none could be read
 */
export async function measureSongLength() {
  const tracks = [];
  for (const [index, audio] of (projectStore.getAudios() || []).entries()) {
    if (!(audio?.file instanceof Blob)) {
      continue;
    }
    // Only shown in the save's warnings (songLengthWarnings), never saved.
    const name = audio.description || t("editTrack.fallbackName", { n: index + 1 });
    try {
      tracks.push({ index, name, seconds: await audioFileSeconds(audio.file) });
    } catch (error) {
      tracks.push({ index, name, seconds: null, error: error?.message || String(error) });
    }
  }
  return { seconds: songSecondsFromTracks(tracks), tracks };
}

/**
 * Measures the audio and writes the song length into the project. Left as it was when no track can be read or
 * the tracks changed while decoding (another song opened). Never throws.
 */
export async function refreshSongLength() {
  const files = (projectStore.getAudios() || []).map((audio) => audio?.file);
  try {
    const measured = await measureSongLength();
    const now = (projectStore.getAudios() || []).map((audio) => audio?.file);
    const unchanged = now.length === files.length && now.every((file, i) => file === files[i]);
    if (measured.seconds !== null && unchanged) {
      projectStore.setDuration(measured.seconds);
    }
    return measured;
  } catch (error) {
    console.warn("Song length not measured:", error);
    return { seconds: null, tracks: [] };
  }
}
