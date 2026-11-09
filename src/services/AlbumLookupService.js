/**
 * Album, year and cover for a song, looked up from the page (both editions): New song
 * (NewSong.vue) and Song info → Find cover (EditProject.vue). The decision itself is
 * src/songsterr/album-lookup.js, shared with the Songsterr import.
 */
import { lookupAlbum, downloadCover } from "@/songsterr/album-lookup";
import { COVER_SIZE } from "@/constants/project";
import { extractAndAssignColors } from "@/utils/colorExtractor";
import { projectStore } from "@/store/project";

/** A slow service must not keep the user waiting: the lookup is optional. */
const LOOKUP_TIMEOUT_MS = 20000;

/**
 * Service artwork (usually JPEG) -> COVER_SIZE PNG data URL, stretched (no crop) and
 * without smoothing, like every cover the editor stores. The editor saves it as cover.png.
 *
 * @param {Uint8Array} bytes
 * @param {string} mime
 */
export async function coverToPngDataUrl(bytes, mime) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mime || "image/jpeg" }));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = COVER_SIZE;
    canvas.height = COVER_SIZE;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bitmap, 0, 0, COVER_SIZE, COVER_SIZE);
    return canvas.toDataURL("image/png");
  } finally {
    bitmap.close?.();
  }
}

/**
 * @param {{ artist: string, title: string, signal?: AbortSignal }} params
 * @returns {Promise<{ album: string, year: string, cover: string|null } | null>} null when nothing was found
 *   (or the services did not answer); `cover` is a COVER_SIZE PNG data URL.
 */
export async function findAlbumAndCover({ artist, title, signal }) {
  const signals = [AbortSignal.timeout(LOOKUP_TIMEOUT_MS)];
  if (signal) signals.push(signal);
  const lookupSignal = AbortSignal.any(signals);
  const found = await lookupAlbum({ artist, title, signal: lookupSignal });
  if (!found.album) return null;
  let cover = null;
  if (found.cover) {
    try {
      const image = await downloadCover(found.cover, { signal: lookupSignal });
      if (image) cover = await coverToPngDataUrl(image.bytes, image.mime);
    } catch (error) {
      if (signal?.aborted) throw error;
      console.warn("[album-lookup] cover download failed:", error);
    }
  }
  return { album: String(found.album), year: found.year ? String(found.year) : "", cover };
}

/** The stage lights take their colours from the cover, as after a PSARC or Songsterr import. */
export async function applyCoverColorsToLights(coverDataUrl) {
  const colors = await extractAndAssignColors(coverDataUrl);
  const lights = projectStore.getMetaSnapshot().lights;
  projectStore.updateMeta({
    lights: {
      primary: { ...lights.primary, color: colors.primary },
      secondary: { ...lights.secondary, color: colors.secondary },
      accent: { ...lights.accent, color: colors.accent },
    },
  });
}
