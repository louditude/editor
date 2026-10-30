// Loudness curve analysis for instrument stems (browser / Web Audio).
//
// Produces a smoothed short-term loudness contour (LUFS over time) for one or more
// audio tracks. The game samples this curve by playback time and drives the player's
// instrument loudness toward it. See CONVERTER_TARGET_LOUDNESS.md /
// LOUDNESS_CALIBRATION_PROPOSAL.md in the UE project.
//
// - Multiple blobs are summed (mixed) before measuring => combined loudness.
// - Curve is a section-level contour (3 s window), NOT per-note.
// - Silent regions are filled (held / interpolated from neighbors) so the target never drops to
//   -inf — the player may still be playing during the original's rests. `held[]` flags those windows.
// - Optional `shiftToLufs` shifts the whole curve so its gated mean sits at a canonical
//   level (used for the no-stem fallback: analyze the mix, shift to an instrument level).

import { LOUDNESS_SAMPLE_RATE, applyKWeighting } from "@/utils/presetLoudness";
import { t } from "@/i18n/t";

const TARGET_SR = LOUDNESS_SAMPLE_RATE;

let _decodeCtx = null;
function getDecodeContext() {
  if (!_decodeCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    _decodeCtx = new Ctx();
  }
  return _decodeCtx;
}

async function decodeBlob(blob) {
  const arrayBuffer = await blob.arrayBuffer();
  const ctx = getDecodeContext();
  return await ctx.decodeAudioData(arrayBuffer);
}

// Render an AudioBuffer down to mono @ TARGET_SR (linear; resample + downmix).
async function toMono48k(audioBuffer) {
  const length = Math.max(1, Math.ceil(audioBuffer.duration * TARGET_SR));
  const off = new OfflineAudioContext(1, length, TARGET_SR);
  const src = off.createBufferSource();
  src.buffer = audioBuffer;
  src.connect(off.destination); // stereo -> mono downmix by the 1-channel destination
  src.start();
  const rendered = await off.startRendering();
  return rendered.getChannelData(0);
}

// Energy-domain mean of valid LUFS values.
function gatedMeanLufs(lufs) {
  let sum = 0, n = 0;
  for (const L of lufs) {
    if (L == null) continue;
    sum += Math.pow(10, (L + 0.691) / 10);
    n++;
  }
  if (!n) return null;
  return -0.691 + 10 * Math.log10(sum / n);
}

// p-th percentile of valid values (p in 0..100).
function percentile(values, p) {
  const arr = values.filter((v) => v != null).slice().sort((a, b) => a - b);
  if (!arr.length) return null;
  const idx = Math.min(arr.length - 1, Math.max(0, Math.round((p / 100) * (arr.length - 1))));
  return arr[idx];
}

function smoothCurve(lufs, stepSec, smoothSec) {
  const half = Math.max(0, Math.round((smoothSec / stepSec) / 2));
  if (half === 0) return lufs;
  const out = new Array(lufs.length).fill(null);
  for (let i = 0; i < lufs.length; i++) {
    if (lufs[i] == null) { out[i] = null; continue; }
    let sum = 0, n = 0;
    for (let j = i - half; j <= i + half; j++) {
      if (j < 0 || j >= lufs.length) continue;
      const v = lufs[j];
      if (v == null) continue;
      sum += v; n++;
    }
    out[i] = n ? sum / n : lufs[i];
  }
  return out;
}

// Fill null (silent) windows so the curve is continuous: hold at the ends, linearly interpolate
// interior gaps between the bracketing valid points ("stretch the nearest loud point across").
function fillGaps(lufs) {
  const n = lufs.length;
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (lufs[i] != null) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) {
    return lufs.slice(); // all silent (degenerate) — leave as-is
  }
  const out = lufs.slice();
  for (let i = 0; i < first; i++) out[i] = lufs[first];        // back-fill leading silence
  for (let i = last + 1; i < n; i++) out[i] = lufs[last];      // forward-fill trailing silence
  let i = first;
  while (i <= last) {
    if (out[i] != null) { i++; continue; }
    const prevIdx = i - 1;
    let nextIdx = i;
    while (nextIdx <= last && out[nextIdx] == null) nextIdx++;
    const a = out[prevIdx];
    const b = out[nextIdx];
    const span = nextIdx - prevIdx;
    for (let j = i; j < nextIdx; j++) {
      out[j] = a + (b - a) * ((j - prevIdx) / span);
    }
    i = nextIdx + 1;
  }
  return out;
}

/**
 * Decodes one or more audio files, renders each to mono 48 kHz (0.5 * (L + R)), sums them and K-weights the sum.
 * The signal of both the loudness curve and the preset loudness (src/utils/presetLoudness.js).
 * @param {Blob|Array<Blob>} blobs
 * @returns {Promise<Float32Array>}
 */
export async function decodeKWeightedMono(blobs) {
  const list = (Array.isArray(blobs) ? blobs : [blobs]).filter((b) => b instanceof Blob);
  if (!list.length) {
    throw new Error(t("media.errors.noAudioForLoudness"));
  }
  const monos = [];
  for (const blob of list) {
    const decoded = await decodeBlob(blob);
    monos.push(await toMono48k(decoded));
  }
  const maxLen = monos.reduce((m, a) => Math.max(m, a.length), 0);
  if (maxLen <= 0) {
    throw new Error(t("media.errors.decodedAudioEmpty"));
  }
  const mix = new Float32Array(maxLen);
  for (const m of monos) {
    for (let i = 0; i < m.length; i++) mix[i] += m[i];
  }
  return applyKWeighting(mix);
}

/**
 * @param {Array<Blob>} blobs  one or more audio files (summed before measuring)
 * @param {object} options { stepSec, windowSec, silenceFloorDb, smoothSec, shiftToLufs }
 * @returns {Promise<{ step:number, t0:number, durationSec:number, lufs:Array<number|null> }>}
 */
export async function analyzeLoudnessCurve(blobs, options = {}) {
  const {
    stepSec = 0.5,
    windowSec = 3.0,
    silenceFloorDb = -60,
    smoothSec = 1.5,
    shiftToLufs = null,
    maxDropDb = 10,
  } = options;

  const mix = await decodeKWeightedMono(blobs);
  const maxLen = mix.length;

  // Short-term loudness contour (windowSec window, stepSec hop).
  const winLen = Math.max(1, Math.round(windowSec * TARGET_SR));
  const hopLen = Math.max(1, Math.round(stepSec * TARGET_SR));
  const lufs = [];
  for (let start = 0; start < maxLen; start += hopLen) {
    const end = Math.min(maxLen, start + winLen);
    const n = end - start;
    let ms = 0;
    for (let i = start; i < end; i++) ms += mix[i] * mix[i];
    ms = n > 0 ? ms / n : 0;
    const L = -0.691 + 10 * Math.log10(Math.max(ms, 1e-12));
    lufs.push(L < silenceFloorDb ? null : L);
  }

  // Flag originally-silent windows, then fill so the curve is continuous (no -inf drops).
  const held = lufs.map((v) => v == null);
  let curve = fillGaps(lufs);

  // Floor the curve relative to its own loud level so it never plunges toward silence — the player
  // must stay audible during the original's quiet/rest moments. Limits the target's dynamic range.
  const loudRef = percentile(curve, 90);
  if (loudRef != null) {
    const floor = loudRef - maxDropDb;
    curve = curve.map((v) => (v == null ? null : Math.max(v, floor)));
  }

  curve = smoothCurve(curve, stepSec, smoothSec);

  if (shiftToLufs != null) {
    const mean = gatedMeanLufs(lufs); // anchor the shift to the real (non-held) content
    if (mean != null && Number.isFinite(mean)) {
      const delta = shiftToLufs - mean;
      curve = curve.map((v) => (v == null ? null : v + delta));
    }
  }

  return {
    step: stepSec,
    t0: 0,
    durationSec: maxLen / TARGET_SR,
    lufs: curve.map((v) => (v == null ? null : Math.round(v * 100) / 100)),
    held,
  };
}

export const FALLBACK_TARGET_LUFS = -14;

/** Audio track ids used for loudness analysis (explicit refs or first track fallback). */
export function resolveAnalysisAudioIds(audioIds, audios) {
  const normalized = Array.isArray(audioIds)
    ? audioIds.filter((id) => Number.isInteger(id) && id >= 0)
    : [];
  if (normalized.length) {
    return normalized;
  }
  return Array.isArray(audios) && audios.length ? [0] : [];
}

/**
 * @param {number[]} audioIds  instrument audio references (may be empty)
 * @param {Array<{ file?: Blob }>} audios  project audio tracks
 * @returns {Promise<{ loudnessCurve: object|null, loudnessCurveSource: number[] }>}
 */
export async function generateInstrumentLoudnessCurve(audioIds, audios) {
  const analysisIds = resolveAnalysisAudioIds(audioIds, audios);
  const blobs = analysisIds
    .map((id) => audios[id]?.file)
    .filter((file) => file instanceof Blob);
  if (!blobs.length) {
    return { loudnessCurve: null, loudnessCurveSource: [] };
  }
  const fallback =
    !(Array.isArray(audioIds) && audioIds.length) &&
    audios.some((a) => a?.file instanceof Blob);
  const loudnessCurve = await analyzeLoudnessCurve(blobs, {
    shiftToLufs: fallback ? FALLBACK_TARGET_LUFS : null,
  });
  return {
    loudnessCurve,
    loudnessCurveSource: analysisIds,
  };
}
