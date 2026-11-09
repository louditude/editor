import { projectStore } from "@/store/project";
import { generatePreviewMp3, mixAudioFilesToWav, suggestPreviewStartSeconds } from "@/utils/previewAudio";

/**
 * The song list's preview (preview.mp3, 30 s) cut from the song: at the first chorus of the parts' section
 * markers, else a third into the song. Several tracks (stems) are mixed first.
 *
 * @param {Blob[]} files the song's audio tracks
 * @param {number} durationSeconds the song's length (the start when no chorus is marked)
 * @returns {Promise<{ file: File, start: number, fromChorus: boolean }>}
 */
export async function makeAutoPreview(files, durationSeconds) {
  const sources = (files || []).filter((file) => file instanceof Blob);
  if (!sources.length) throw new Error("No audio to cut a preview from.");
  const source = sources.length === 1 ? sources[0] : await mixAudioFilesToWav(sources);
  const chorus = suggestPreviewStartSeconds(projectStore.getInstruments());
  const start = chorus ?? Math.max(0, (Number(durationSeconds) || 0) / 3);
  const blob = await generatePreviewMp3(source, start);
  return { file: new File([blob], "preview.mp3", { type: "audio/mpeg" }), start, fromChorus: chorus !== null };
}

/**
 * At save, a song without a preview gets one, as the Songsterr import does (owner 2026-11-09, game ADR 0084):
 * the song list plays nothing without it. Kept in the project, so the next save reuses it. Never fails the save.
 *
 * @returns {Promise<boolean>} whether a preview was made
 */
export async function ensurePreview() {
  if (projectStore.getPreviewAudio() instanceof Blob) return false;
  try {
    const files = projectStore.getAudios().map((audio) => audio?.file);
    const { file, start, fromChorus } = await makeAutoPreview(files, projectStore.getMetaSnapshot().seconds);
    projectStore.setPreviewAudio(file);
    console.log("[save] preview made", { start, fromChorus });
    return true;
  } catch (error) {
    console.warn("[save] preview skipped:", error);
    return false;
  }
}
