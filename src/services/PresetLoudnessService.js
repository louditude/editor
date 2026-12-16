/**
 * Preset loudness at save (owner decision 2026-10-03): before the manifest is written, every preset of every
 * instrument with a stem gets `loudness`, the integrated loudness (LUFS) of the instrument's `loudnessCurveSource`
 * audio over the zones where the preset is active (src/utils/presetLoudness.js). The game levels the player's
 * instrument to that one value per preset.
 *
 * The decoded K-weighted mono of each source set is cached for the session, keyed by the audio ids and the File
 * objects themselves (a replaced stem is a new File), so repeated saves only re-run the cheap block integration,
 * which always uses the current timestamps. Sources no instrument uses any more are dropped from the cache.
 */
import { projectStore } from "@/store/project";
import { decodeKWeightedMono } from "@/utils/loudnessAnalysis";
import { computePresetLoudness, presetLoudnessSourceIds } from "@/utils/presetLoudness";
import { generateInstrumentLoudnessCurve } from "@/utils/loudnessAnalysis";
import { isLeveledInstrumentType } from "@/constants/instrumentTypes";

/** key (sorted audio ids) -> { files: Blob[], signal: Promise<Float32Array> } */
const _signalCache = new Map();

function cachedSignal(ids, files) {
  const key = ids.join(",");
  const hit = _signalCache.get(key);
  if (hit && hit.files.length === files.length && hit.files.every((file, i) => file === files[i])) {
    return hit.signal;
  }
  const signal = decodeKWeightedMono(files);
  _signalCache.set(key, { files, signal });
  signal.catch(() => {
    if (_signalCache.get(key)?.signal === signal) {
      _signalCache.delete(key); // retry on the next save
    }
  });
  return signal;
}

/**
 * Recomputes `loudness` of every preset in the project store (set, or removed when it cannot be measured).
 * Never throws: a failed decode logs a warning and leaves that instrument's presets without the field.
 */
export async function refreshPresetLoudness() {
  const audios = projectStore.getAudios() || [];
  const usedKeys = new Set();
  const instruments = projectStore.getInstruments() || [];
  for (let index = 0; index < instruments.length; index++) {
    const instrument = instruments[index];
    const presets = Array.isArray(instrument?.presets) ? instrument.presets : [];
    if (!presets.length) {
      continue;
    }
    const ids = presetLoudnessSourceIds(instrument);
    const files = ids.map((id) => audios[id]?.file);
    if (!ids.length || files.some((file) => !(file instanceof Blob))) {
      projectStore.setPresetLoudness(index, []);
      continue;
    }
    usedKeys.add(ids.join(","));
    try {
      const signal = await cachedSignal(ids, files);
      projectStore.setPresetLoudness(index, computePresetLoudness(signal, presets, { kWeighted: true }));
    } catch (error) {
      console.warn(`Preset loudness of instrument ${index} (${instrument.name}) skipped:`, error);
      projectStore.setPresetLoudness(index, []);
    }
  }
  for (const key of [..._signalCache.keys()]) {
    if (!usedKeys.has(key)) {
      _signalCache.delete(key);
    }
  }
}

const sameIds = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * Rebuilds the loudness curve of every instrument whose linked audio (`audioIds`) is not what its curve was
 * analysed on (`loudnessCurveSource`): after a stem split the curves still came from the mix. Runs in the
 * background after the stems are applied; never throws (a failed decode keeps the old curve).
 */
export async function refreshLinkedLoudnessCurves() {
  const instruments = projectStore.getInstruments() || [];
  for (const instrument of instruments) {
    const linked = [...new Set((instrument?.audioIds || []).map(Number).filter((id) => Number.isInteger(id) && id >= 0))].sort((a, b) => a - b);
    const source = [...(instrument?.loudnessCurveSource || [])].map(Number).sort((a, b) => a - b);
    // Keys and drums have no curve (the game never levels them)
    if (!isLeveledInstrumentType(instrument?.type) || !linked.length || sameIds(linked, source)) {
      continue;
    }
    try {
      const { loudnessCurve, loudnessCurveSource } = await generateInstrumentLoudnessCurve(linked, projectStore.getAudios() || []);
      // The project may have changed while decoding (another song opened, the part re-linked).
      if (loudnessCurve && projectStore.getInstruments().includes(instrument) && sameIds(linked, [...instrument.audioIds].sort((a, b) => a - b))) {
        instrument.loudnessCurve = loudnessCurve;
        instrument.loudnessCurveSource = loudnessCurveSource;
      }
    } catch (error) {
      console.warn("Loudness curve refresh failed:", error);
    }
  }
}
