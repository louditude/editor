// Integrated loudness per preset (ITU-R BS.1770-4 gating) and the shared K-weighting filter.
//
// Pure module: no Web Audio, no DOM, no Vue. Used by the editor save (src/services/PresetLoudnessService.js),
// the loudness curve (src/utils/loudnessAnalysis.js) and Node scripts.
//
// The game levels the player's guitar to ONE loudness per preset per song (owner decision 2026-10-03):
// `instruments[].presets[].loudness` is the integrated loudness of the instrument's loudness source audio
// (`loudnessCurveSource`) over all zones where that preset is active.
//
// Signal: mono 48 kHz (0.5 * (L + R) downmix of each source, sources summed), K-weighted, measured as ONE
// channel with weight 1. So a 997 Hz sine of peak amplitude A reads -3.01 + 20*log10(A) LUFS (BS.1770's
// one-channel reference: a 0 dBFS sine in one channel = -3.01 LUFS). A dual-mono stereo stem reads 3 dB lower
// than BS.1770's stereo programme loudness of the same file; the loudness curve is measured the same way.

export const LOUDNESS_SAMPLE_RATE = 48000;

/** Block length and hop of the gated measurement (BS.1770-4: 400 ms blocks, 75 % overlap). */
export const BLOCK_SEC = 0.4;
export const HOP_SEC = 0.1;
/** Absolute gate (LUFS) and relative gate (LU below the ungated mean) of BS.1770-4. */
export const ABSOLUTE_GATE_LUFS = -70;
export const RELATIVE_GATE_LU = 10;

// ITU-R BS.1770-4 K-weighting biquads (48 kHz, a0 = 1).
const K_STAGE1 = {
  b: [1.53512485958697, -2.69169618940638, 1.19839281085285],
  a: [1.0, -1.69065929318241, 0.73248077421585],
};
const K_STAGE2 = {
  b: [1.0, -2.0, 1.0],
  a: [1.0, -1.99004745483398, 0.99007225036621],
};

/** Far below anything audible (-400 dB); see biquadInPlace. */
const SILENCE = 1e-20;

// Direct Form I biquad, in place (a[0] assumed 1). In silence the output fades into numbers so small that the
// processor needs 40 times longer for each: stems are silent for minutes, so those become 0.
function biquadInPlace(samples, b, a) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const b0 = b[0], b1 = b[1], b2 = b[2], a1 = a[1], a2 = a[2];
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    let y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    if (y0 < SILENCE && y0 > -SILENCE) y0 = 0;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
    samples[i] = y0;
  }
}

/** K-weights mono samples at 48 kHz in place (pre-filter shelf + RLB high-pass). Returns `samples`. */
export function applyKWeighting(samples) {
  biquadInPlace(samples, K_STAGE1.b, K_STAGE1.a);
  biquadInPlace(samples, K_STAGE2.b, K_STAGE2.a);
  return samples;
}

/** Loudness (LUFS) of a mean square of K-weighted samples; -Infinity for silence. */
export function meanSquareToLufs(meanSquare) {
  return meanSquare > 0 ? -0.691 + 10 * Math.log10(meanSquare) : -Infinity;
}

const roundTo01 = (value) => Math.round(value * 100) / 100;

/**
 * Audio ids the preset loudness is measured on: the instrument's own linked audio (`audioIds`, the stems it
 * mutes). Empty when there is no stem: an instrument without linked audio has a curve made from audio track 0
 * (the mix) shifted to -14 LUFS (`generateInstrumentLoudnessCurve`), which says nothing about its level.
 * `loudnessCurveSource` is not used: it goes stale when a stem split or a deleted track moves the audio.
 * @param {{ audioIds?: unknown, audioId?: unknown }} instrument  store or manifest object
 * @returns {number[]}
 */
export function presetLoudnessSourceIds(instrument) {
  if (!instrument || typeof instrument !== "object") {
    return [];
  }
  const linked = Array.isArray(instrument.audioIds)
    ? instrument.audioIds
    : Number.isInteger(Number(instrument.audioId)) && Number(instrument.audioId) >= 0
      ? [instrument.audioId]
      : [];
  const ids = [];
  linked.forEach((raw) => {
    const id = Number(raw);
    if (Number.isInteger(id) && id >= 0 && !ids.includes(id)) {
      ids.push(id);
    }
  });
  return ids.sort((a, b) => a - b);
}

/**
 * Zones where each preset is active. A zone of preset P starts at each of P's timestamps and ends at the next
 * timestamp of ANY preset that is greater than it, or at `durationSec`.
 * @param {Array<{ timestamps?: number[] }>} presets
 * @param {number} durationSec  length of the measured audio
 * @returns {Array<Array<{ start: number, end: number }>>}  one list per preset
 */
export function buildPresetZones(presets, durationSec) {
  const list = Array.isArray(presets) ? presets : [];
  const timelines = list.map((preset) => {
    const raw = Array.isArray(preset?.timestamps) ? preset.timestamps : [];
    const times = raw.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
    return times.filter((value, index) => index === 0 || value !== times[index - 1]);
  });
  const all = timelines.flat().sort((a, b) => a - b);
  return timelines.map((times) => times.map((start) => {
    const next = all.find((value) => value > start);
    return { start, end: next === undefined ? durationSec : Math.min(next, durationSec) };
  }));
}

/**
 * Mean squares of the 400 ms blocks lying fully inside [start, end), stepped from `start` in 100 ms hops.
 * @param {Float32Array|number[]} kWeighted  K-weighted mono samples at 48 kHz
 */
export function zoneBlockMeanSquares(kWeighted, start, end, sampleRate = LOUDNESS_SAMPLE_RATE) {
  const blockLen = Math.round(BLOCK_SEC * sampleRate);
  const hopLen = Math.round(HOP_SEC * sampleRate);
  const first = Math.round(start * sampleRate);
  const last = Math.min(kWeighted.length, Math.round(end * sampleRate));
  const out = [];
  for (let s = first; s + blockLen <= last; s += hopLen) {
    if (s < 0) {
      continue;
    }
    let sum = 0;
    for (let i = s; i < s + blockLen; i++) {
      sum += kWeighted[i] * kWeighted[i];
    }
    out.push(sum / blockLen);
  }
  return out;
}

/**
 * BS.1770-4 gated integration of block mean squares: drop blocks at or below -70 LUFS, then blocks at or below
 * (energy mean of the rest - 10 LU); the result is the loudness of the mean of the kept blocks, or null.
 * @param {number[]} meanSquares
 * @returns {number|null}  LUFS, not rounded
 */
export function gatedLoudness(meanSquares) {
  const absolute = meanSquares.filter((ms) => meanSquareToLufs(ms) > ABSOLUTE_GATE_LUFS);
  if (!absolute.length) {
    return null;
  }
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const relativeGate = meanSquareToLufs(mean(absolute)) - RELATIVE_GATE_LU;
  const kept = absolute.filter((ms) => meanSquareToLufs(ms) > relativeGate);
  return kept.length ? meanSquareToLufs(mean(kept)) : null;
}

/**
 * Integrated loudness of each preset over all its zones (blocks of every zone pooled, then gated).
 * @param {Float32Array} monoSamples  mono 48 kHz samples (the summed loudness sources)
 * @param {Array<{ timestamps?: number[] }>} presets
 * @param {{ kWeighted?: boolean, sampleRate?: number }} [options]  `kWeighted: true` when the samples are already
 *   K-weighted (no copy is made); otherwise a K-weighted copy is measured.
 * @returns {Array<number|null>}  LUFS rounded to 0.01 per preset; null = no block survived (omit the field)
 */
export function computePresetLoudness(monoSamples, presets, { kWeighted = false, sampleRate = LOUDNESS_SAMPLE_RATE } = {}) {
  const list = Array.isArray(presets) ? presets : [];
  if (!monoSamples || !monoSamples.length || !list.length) {
    return list.map(() => null);
  }
  const signal = kWeighted ? monoSamples : applyKWeighting(Float32Array.from(monoSamples));
  const zones = buildPresetZones(list, signal.length / sampleRate);
  return zones.map((presetZones) => {
    const blocks = [];
    presetZones.forEach(({ start, end }) => {
      for (const ms of zoneBlockMeanSquares(signal, start, end, sampleRate)) {
        blocks.push(ms);
      }
    });
    const loudness = gatedLoudness(blocks);
    return loudness === null ? null : roundTo01(loudness);
  });
}

/** Per-zone loudness of each preset (for tests and diagnostics): `[{ start, end, loudness|null }]` per preset. */
export function computePresetZoneLoudness(kWeighted, presets, sampleRate = LOUDNESS_SAMPLE_RATE) {
  return buildPresetZones(presets, kWeighted.length / sampleRate).map((presetZones) => presetZones.map(({ start, end }) => {
    const loudness = gatedLoudness(zoneBlockMeanSquares(kWeighted, start, end, sampleRate));
    return { start, end, loudness: loudness === null ? null : roundTo01(loudness) };
  }));
}
