// Preset loudness (src/utils/presetLoudness.js) on synthetic signals + the project store keeping the field.
// Run: node --import ./tests/alias-register.mjs tests/preset-loudness.js
//
// Reference: BS.1770-4 reads a 997 Hz sine of 0 dBFS peak in one channel as -3.01 LUFS. The preset loudness
// measures the mono signal as one channel (weight 1), so a 997 Hz sine of peak A reads -3.01 + 20*log10(A).
import assert from "node:assert/strict";
import {
  LOUDNESS_SAMPLE_RATE as SR,
  applyKWeighting,
  buildPresetZones,
  computePresetLoudness,
  computePresetZoneLoudness,
  gatedLoudness,
  presetLoudnessSourceIds,
} from "../src/utils/presetLoudness.js";
import { projectStore } from "../src/store/project.js";

const sineLufs = (peak) => -3.01 + 20 * Math.log10(peak);

/** Concatenated 997 Hz sine sections: [[seconds, peak], ...] (one continuous phase). */
function sections(list) {
  const total = list.reduce((sum, [seconds]) => sum + Math.round(seconds * SR), 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const [seconds, peak] of list) {
    const n = Math.round(seconds * SR);
    for (let i = 0; i < n; i++) {
      out[offset + i] = peak * Math.sin((2 * Math.PI * 997 * (offset + i)) / SR);
    }
    offset += n;
  }
  return out;
}

function near(actual, expected, tolerance, label) {
  assert.ok(actual !== null && Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected} ± ${tolerance}`);
}

// ---- silence after a sound: no slower than the sound (a stem is silent for minutes), and the levels stay ----
{
  const timed = (samples) => {
    const start = performance.now();
    applyKWeighting(samples);
    return performance.now() - start;
  };
  const spent = { sound: Infinity, silence: Infinity };
  for (let i = 0; i < 3; i++) {
    spent.sound = Math.min(spent.sound, timed(sections([[60, 0.3]])));
    spent.silence = Math.min(spent.silence, timed(sections([[2, 0.3], [58, 0]])));
  }
  assert.ok(spent.silence < spent.sound * 8, `silence took ${spent.silence.toFixed(0)} ms, sound ${spent.sound.toFixed(0)} ms`);
}

// ---- K-weighting reference level ----
{
  const [full] = computePresetLoudness(sections([[10, 1]]), [{ timestamps: [0] }]);
  near(full, -3.01, 0.02, "0 dBFS 997 Hz sine = -3.01 LUFS");
  const [minus20] = computePresetLoudness(sections([[10, 0.1]]), [{ timestamps: [0] }]);
  near(minus20, sineLufs(0.1), 0.02, "-20 dBFS 997 Hz sine = -23.01 LUFS");
  assert.equal(minus20, Math.round(minus20 * 100) / 100, "rounded to 0.01");
}

// ---- zones: start at the preset's timestamps, end at the next timestamp of any preset or at the end ----
{
  const zones = buildPresetZones([{ timestamps: [6, 0] }, { timestamps: [3, 3] }, { timestamps: [] }], 10);
  assert.deepEqual(zones, [
    [{ start: 0, end: 3 }, { start: 6, end: 10 }],
    [{ start: 3, end: 6 }],
    [],
  ]);
  assert.deepEqual(buildPresetZones([{ timestamps: [12] }], 10), [[{ start: 12, end: 10 }]], "zone after the end");
}

// ---- two presets, pooled zones ----
{
  const signal = sections([[3, 0.1], [3, 0.01], [4, 0.1]]);
  const presets = [{ timestamps: [0, 6] }, { timestamps: [3] }];
  const [a, b] = computePresetLoudness(signal, presets);
  near(a, sineLufs(0.1), 0.05, "preset A over 0-3 s and 6-10 s");
  near(b, sineLufs(0.01), 0.05, "preset B over 3-6 s");
  const zoneValues = computePresetZoneLoudness(applyKWeighting(Float32Array.from(signal)), presets);
  assert.equal(zoneValues[0].length, 2, "two zones of A");
  near(zoneValues[0][1].loudness, sineLufs(0.1), 0.05, "zone 6-10 s");
  // already K-weighted input gives the same numbers
  const weighted = applyKWeighting(Float32Array.from(signal));
  assert.deepEqual(computePresetLoudness(weighted, presets, { kWeighted: true }), [a, b]);
}

// ---- gating ----
{
  // absolute gate: a silent zone has no block above -70 LUFS
  // (silence BEFORE the tone: the K-weighting filter rings for a while after a tone stops)
  const signal = sections([[4, 0], [4, 0.1]]);
  const [silent, tone] = computePresetLoudness(signal, [{ timestamps: [0] }, { timestamps: [4] }]);
  assert.equal(silent, null, "silent zone -> null");
  near(tone, sineLufs(0.1), 0.05, "tone after silence");
  // relative gate: -63 LUFS passages (above -70, > 10 LU below the mean) are dropped
  const quiet = sections([[5, 0.1], [5, 0.001]]);
  const [gated] = computePresetLoudness(quiet, [{ timestamps: [0] }]);
  assert.ok(gated > sineLufs(0.1) - 0.4 && gated <= sineLufs(0.1) + 0.01, `relative gate keeps the loud half: ${gated}`);
  assert.equal(gatedLoudness([]), null);
  assert.equal(gatedLoudness([0, 1e-9]), null, "all blocks below -70 LUFS");
}

// ---- zones shorter than one 400 ms block contribute nothing ----
{
  const signal = sections([[5, 0.1]]);
  const values = computePresetLoudness(signal, [{ timestamps: [0, 2.3] }, { timestamps: [2] }]);
  near(values[0], sineLufs(0.1), 0.05, "long zones");
  assert.equal(values[1], null, "0.3 s zone -> null");
  assert.deepEqual(computePresetLoudness(signal, [{ timestamps: [] }]), [null], "no timestamps -> null");
}

// ---- source ids: the curve source, only with a linked stem ----
assert.deepEqual(presetLoudnessSourceIds({ audioIds: [3, 1, 3], loudnessCurveSource: [0] }), [1, 3], "linked audio, not the stale curve source");
assert.deepEqual(presetLoudnessSourceIds({ audioIds: [], loudnessCurveSource: [0] }), [], "mix fallback curve");
assert.deepEqual(presetLoudnessSourceIds({ audioIds: [3], loudnessCurveSource: [] }), [3], "linked, curve never generated");
assert.deepEqual(presetLoudnessSourceIds({ audioId: 2, loudnessCurveSource: [2] }), [2], "legacy audioId");

// ---- project store keeps `loudness` through save / load normalization ----
{
  projectStore.clear();
  const presets = [{ name: "Clean", code: "", timestamps: [0], loudness: -24.24 }, { name: "Drive", code: "", timestamps: [70], loudness: "x" }];
  projectStore.addInstrument(1, { notes: [] }, [], [64, 59, 55, 50, 45, 40], [], 440, 0, "Lead", presets, [3], {});
  let saved = projectStore.getSaveObject().instruments[0].presets;
  assert.equal(saved[0].loudness, -24.24, "kept by addInstrument / getSaveObject");
  assert.ok(!("loudness" in saved[1]), "non-number dropped");
  projectStore.setPresetLoudness(0, [null, -20.8]);
  saved = projectStore.getSaveObject().instruments[0].presets;
  assert.ok(!("loudness" in saved[0]), "null removes the field");
  assert.equal(saved[1].loudness, -20.8);
  projectStore.clear();
}

console.log("preset-loudness: all checks passed");
