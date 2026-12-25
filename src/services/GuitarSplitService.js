/** The guitar stem of a finished stem split → one track per guitar part (docs/architecture/stem-engine.md). */
import { projectStore } from "@/store/project";
import { guitarTrackBudget } from "@/constants/stemAudio";
import { errorText } from "@/i18n/errors";
import { t } from "@/i18n/t";
import { getStemBridge } from "@/platform/electronShell";
import { guitarPartsForSplit } from "@/stemEngine/guitarParts";

/**
 * The second stage of a stem split, for the song in the project store. A failure keeps one Guitar stem: the six stems
 * still apply.
 *
 * @param {string} jobId - the stem engine's job, its stems are made
 * @param {{ replaceAll?: boolean, onStart?: () => void }} [options] - replaceAll: the stems will replace every track (a
 *   split again); onStart: the engine begins now
 * @returns {Promise<"cancelled" | { guitars: object|null, failed: boolean, note: string }>} `guitars` for applyStemsToProject
 */
export async function splitGuitarStem(jobId, { replaceAll = false, onStart = () => {} } = {}) {
  const parts = guitarPartsForSplit(projectStore.getInstruments());
  // The parts themselves, not their indices: a part deleted during the split must not hand its
  // tracks to the part that took its place.
  const partInstruments = parts.map((part) => projectStore.getInstruments()[part.index]);
  // A split again replaces every track: the budget is that of a song with only its mix.
  const budget = guitarTrackBudget(replaceAll ? 1 : projectStore.getAudioCount());
  if (parts.length < 2) return { guitars: null, failed: false, note: t("stems.guitarNotes.fewParts") };
  if (budget < 2) return { guitars: null, failed: true, note: t("stems.guitarNotes.noRoom") };
  onStart();
  const result = await getStemBridge().splitGuitars(jobId, parts.map(({ name, notes }) => ({ name, notes })), budget);
  if (result.cancelled) return "cancelled";
  if (!result.ok) {
    console.warn("[stems] guitar split failed:", result.error);
    return { guitars: null, failed: true, note: t("stems.guitarNotes.failed", { error: errorText(result) }) };
  }
  // Track names are saved into the song ("Guitar other" too, StemApplyService.js): English.
  const names = result.tracks.map((track) => track.name).concat(result.guitarOther ? ["Guitar other"] : []);
  return {
    guitars: {
      tracks: result.tracks.map((track) => ({ name: track.name, data: track.bytes })),
      partTracks: result.manifest.partTracks,
      guitarParts: partInstruments.map((instrument) => projectStore.getInstruments().indexOf(instrument)),
      guitarOther: result.guitarOther,
      other: result.other,
    },
    failed: false,
    note: t("stems.guitarNotes.tracks", { names: names.join(", ") }, names.length),
  };
}
