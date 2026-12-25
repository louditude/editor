/**
 * The songs of a batch into stems (docs/flows/batch-import.md § Stems), without the windows of StemSplit.vue. A song is
 * opened from its own file, so what the player changed in it since it was imported stays. It goes through the one
 * project the editor has: nothing may be open while this runs.
 */
import { buildProjectZipFromStore, editorService } from "@/EditorService";
import { resultError } from "@/i18n/errors";
import { t } from "@/i18n/t";
import { getStemBridge } from "@/platform/electronShell";
import { splitGuitarStem } from "@/services/GuitarSplitService";
import { refreshLinkedLoudnessCurves } from "@/services/PresetLoudnessService";
import { applyStemsToProject } from "@/services/StemApplyService";
import { STEM_MODEL_BEST, STEM_MODEL_FAST } from "@/stemEngine/choice";
import { projectStore } from "@/store/project";
import { setEncodedStem } from "@/utils/stemEncoding";

const answered = (result) => {
  if (result.cancelled) throw new DOMException("Cancelled", "AbortError");
  if (!result.ok) throw resultError(result, "The stem engine failed");
  return result;
};

/**
 * @param {{ model: string, guitars: boolean, moves: Record<string, string> }} options - the player's choice for all songs
 * @returns {(song: Blob, run: { name: string, signal: AbortSignal, onProgress: (text: string, share: number) => void,
 *   onEstimate: (seconds: number) => void }) => Promise<{ blob: Blob, note: string } | null>} null = nothing to split: the
 *   song has more than the one recording already
 */
export function createSongSplitter({ model: wanted, guitars: splitGuitars, moves }) {
  const bridge = getStemBridge();
  /** Set by the first song: the best model does not run on every computer, and the time per song is not known before. */
  let model = wanted === STEM_MODEL_FAST ? STEM_MODEL_FAST : null;

  async function chooseModel(jobId, { onProgress, onEstimate }) {
    onProgress(t("stems.titleProbing"), 0);
    const { probe } = answered(await bridge.probe(jobId));
    model = probe.models?.[STEM_MODEL_BEST] ? STEM_MODEL_BEST : STEM_MODEL_FAST;
    onEstimate(probe.models[model]?.estimateSeconds);
  }

  /** The engine's ffmpeg writes all tracks at once; the page needs longer for them than the engine for the split. */
  async function encodeTracks(jobId) {
    const files = projectStore.getAudios().map((audio) => audio.file);
    const bytes = await Promise.all(files.map(async (file) => new Uint8Array(await file.arrayBuffer())));
    const result = await bridge.encode(jobId, bytes);
    if (result.cancelled) throw new DOMException("Cancelled", "AbortError");
    if (result.ok) files.forEach((file, i) => setEncodedStem(file, new Blob([result.tracks[i]], { type: "audio/ogg" })));
    else console.warn("[batch] the page encodes the stems itself:", result.error);
  }

  return async function splitSong(song, { name, signal, onProgress, onEstimate }) {
    let jobId = null;
    let stage = "stems";
    const cancel = () => jobId && bridge.cancel(jobId);
    const unsubscribe = bridge.onJobEvent((event) => {
      if (event.jobId !== jobId || event.event !== "progress" || !event.total) return;
      const share = event.done / event.total;
      const percent = Math.round(share * 100);
      if (stage === "guitars") onProgress(t("stems.splittingGuitars", { percent }), 1);
      else onProgress(t("importers.batch.splitting", { percent }), share);
    });
    signal.addEventListener("abort", cancel);
    try {
      const loaded = await editorService.loadProject(song);
      if (!loaded.ok) throw new Error(loaded.error);
      const [mix, ...others] = projectStore.getAudios();
      if (!mix?.file || others.length) return null;
      ({ jobId } = answered(await bridge.openJob(await mix.file.arrayBuffer(), "ogg")));
      signal.throwIfAborted();
      if (!model) await chooseModel(jobId, { onProgress, onEstimate });
      onProgress(t("importers.batch.splitting", { percent: 0 }), 0);
      const { stems } = answered(await bridge.separate(jobId, model, { ...moves }));
      let guitars = null;
      let note = "";
      if (splitGuitars && !moves.guitar) {
        const outcome = await splitGuitarStem(jobId, { onStart: () => { stage = "guitars"; } });
        if (outcome === "cancelled") throw new DOMException("Cancelled", "AbortError");
        guitars = outcome.guitars;
        if (outcome.failed) note = outcome.note;
      }
      onProgress(t("importers.batch.saving"), 1);
      applyStemsToProject({ stems, mixFile: mix.file, songKey: name.replace(/\.sngzip$/i, "").replace(/[^\w-]+/g, "_"), guitars, stemMoves: moves });
      projectStore.setSongKind("split");
      // Each part's loudness curve came from the mix; rebuild it from the part's own stems.
      const curves = refreshLinkedLoudnessCurves();
      try {
        await encodeTracks(jobId);
      } finally {
        await curves;
      }
      const { blob } = await buildProjectZipFromStore();
      return { blob, note };
    } finally {
      signal.removeEventListener("abort", cancel);
      unsubscribe();
      if (jobId) await bridge.closeJob(jobId);
      editorService.clear();
    }
  };
}
