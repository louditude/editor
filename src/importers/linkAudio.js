/**
 * The sound of a YouTube video for an importer (game ADR 0145), in the desktop app. The importer gives a link and gets
 * a recording or "the player said no"; asking, installing, the login setting and errors are the editor's business
 * (LinkAudioDialog.vue, electron/link-audio.cjs).
 */
import { reactive } from "vue";
import { getLinkAudioBridge } from "@/platform/electronShell";
import { cleanText, importerError } from "./packageFormat";
import { videoIdOf } from "./videoLink";

/** The question on screen: LinkAudioDialog.vue shows it, null = none. */
export const linkAudio = reactive({ request: null });

/**
 * Asks the player and downloads.
 *
 * @param {{ link: unknown, importer: string, signal: AbortSignal }} params - `importer`: its name; `signal`: the import was cancelled
 * @returns {Promise<Blob|null>} an MP3, null when the player does not want it. Throws a coded error.
 */
export function audioFromLink({ link, importer, signal }) {
  if (!getLinkAudioBridge()) throw importerError("fullOnly", `${importer} works only in the full version`, { name: importer });
  const videoId = videoIdOf(link);
  if (!videoId) {
    const shown = cleanText(link ?? "").slice(0, 100);
    throw importerError("badLink", `Not a link to a YouTube video: ${shown}`, { link: shown });
  }
  linkAudio.request?.answer(null);
  return new Promise((resolve) => {
    const answer = (mp3) => {
      signal.removeEventListener("abort", onAbort);
      if (linkAudio.request?.answer === answer) linkAudio.request = null;
      resolve(mp3 ? new Blob([mp3], { type: "audio/mpeg" }) : null);
    };
    const onAbort = () => answer(null);
    signal.addEventListener("abort", onAbort);
    linkAudio.request = { importer, videoId, answer };
  });
}
