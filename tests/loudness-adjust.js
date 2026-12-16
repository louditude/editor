// A part's loudness adjustment (src/utils/loudnessAdjust.js) + the project store saving and loading it.
// Run: npm run test:loudness-adjust
//
// Old packages have no `loudnessAdjust`: they must load and save exactly as before (no field written).
import assert from "node:assert/strict";
import {
  adjustedLufs,
  isNeutralLoudnessAdjust,
  normalizeLoudnessAdjust,
  serializeLoudnessAdjust,
} from "../src/utils/loudnessAdjust.js";
import { projectStore } from "../src/store/project.js";

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

// --- Defaults: nothing changes the game's target
for (const value of [undefined, null, {}, "x", { offsetDb: 0, manual: false }, { manualLufs: -20, manualMix: 0.3 }]) {
  assert.equal(isNeutralLoudnessAdjust(value), true, `neutral: ${JSON.stringify(value)}`);
  assert.equal(serializeLoudnessAdjust(value), null, `not written: ${JSON.stringify(value)}`);
  near(adjustedLufs(-18, value), -18, `target kept: ${JSON.stringify(value)}`);
}

// --- Normalizing: clamped, rounded, broken values take defaults
assert.deepEqual(normalizeLoudnessAdjust({ offsetDb: 40, manual: true, manualLufs: -99, manualMix: 7 }),
  { offsetDb: 12, manual: true, manualLufs: -40, manualMix: 1 });
assert.deepEqual(normalizeLoudnessAdjust({ offsetDb: "2.04", manual: "yes", manualLufs: null, manualMix: NaN }),
  { offsetDb: 2, manual: false, manualLufs: -16, manualMix: 1 });

// --- The formula: (1 - m) * (base + offset) + m * manual, m only while manual is on
near(adjustedLufs(-20, { offsetDb: 3 }), -17, "offset only");
near(adjustedLufs(-20, { offsetDb: 3, manual: true, manualLufs: -10, manualMix: 1 }), -10, "manual only");
near(adjustedLufs(-20, { offsetDb: 2, manual: true, manualLufs: -10, manualMix: 0.25 }), 0.75 * -18 + 0.25 * -10, "mix");
near(adjustedLufs(-20, { offsetDb: 2, manual: false, manualLufs: -10, manualMix: 0.25 }), -18, "mix ignored while manual is off");
assert.deepEqual(serializeLoudnessAdjust({ offsetDb: 1.5 }), { offsetDb: 1.5, manual: false, manualLufs: -16, manualMix: 1 });

// --- Store: an untouched part saves no field; an adjusted one round-trips through the manifest
function fakeZip(manifest) {
  return { files: { "manifest.json": { async: async () => JSON.stringify(manifest) } } };
}

const originalWarn = console.warn;
console.warn = () => {}; // notesN.json is missing in the fake package: expected
try {
  projectStore.clear();
  projectStore.addInstrument(1, { notes: [] }, [], [64, 59, 55, 50, 45, 40], [], 440, 0, "Lead", [], [], {});
  let saved = projectStore.getSaveObject();
  assert.equal("loudnessAdjust" in saved.instruments[0], false, "a new part writes no loudnessAdjust");

  // An old package (no field) loads neutral and saves without the field
  await projectStore.applyProjectObject(fakeZip(saved));
  assert.equal(projectStore._instruments[0].loudnessAdjust, null, "old package: no adjustment");
  saved = projectStore.getSaveObject();
  assert.equal("loudnessAdjust" in saved.instruments[0], false, "old package saves as before");

  // The Part dialog's Save
  const inst = projectStore._instruments[0];
  const adjust = { offsetDb: 2.5, manual: true, manualLufs: -14, manualMix: 0.4 };
  projectStore.updateInstrument(0, inst.name, inst.difficulty, inst.audioIds, inst.tuning, inst.hz, inst.capo, inst.presets,
    undefined, undefined, adjust);
  saved = projectStore.getSaveObject();
  assert.deepEqual(saved.instruments[0].loudnessAdjust, adjust, "written to the manifest");

  await projectStore.applyProjectObject(fakeZip(saved));
  assert.deepEqual(projectStore._instruments[0].loudnessAdjust, adjust, "read back");

  // Back to neutral: the field goes away again
  projectStore.updateInstrument(0, inst.name, inst.difficulty, inst.audioIds, inst.tuning, inst.hz, inst.capo, inst.presets,
    undefined, undefined, { offsetDb: 0, manual: false, manualLufs: -14, manualMix: 0.4 });
  assert.equal("loudnessAdjust" in projectStore.getSaveObject().instruments[0], false, "neutral again: not written");

  // Keys and drums: the game never levels them, so they save no curve and no adjustment, and an old package's are dropped
  const curve = { step: 0.5, t0: 0, lufs: [-18, -17] };
  projectStore.clear();
  projectStore.addInstrument(0, { notes: [] }, [], [], [], 440, 0, "Piano", [], [], {});
  projectStore.addInstrument(4, { notes: [] }, [], [], [], 440, 0, "Drums", [], [], {});
  projectStore.addInstrument(2, { notes: [] }, [], [43, 38, 33, 28], [], 440, 0, "Bass", [], [], {});
  projectStore._instruments.forEach((part) => {
    part.loudnessCurve = curve;
    part.loudnessCurveSource = [0];
    part.loudnessAdjust = adjust;
  });
  saved = projectStore.getSaveObject();
  for (const index of [0, 1]) {
    for (const field of ["loudnessCurve", "loudnessCurveSource", "loudnessAdjust"]) {
      assert.equal(field in saved.instruments[index], false, `${saved.instruments[index].name}: no ${field}`);
    }
  }
  assert.deepEqual(saved.instruments[2].loudnessCurve, curve, "bass keeps its curve");
  assert.deepEqual(saved.instruments[2].loudnessAdjust, adjust, "bass keeps its adjustment");
  const oldPackage = JSON.parse(JSON.stringify(saved));
  Object.assign(oldPackage.instruments[0], { loudnessCurve: curve, loudnessCurveSource: [0], loudnessAdjust: adjust });
  await projectStore.applyProjectObject(fakeZip(oldPackage));
  assert.equal(projectStore._instruments[0].loudnessCurve, null, "old keys curve dropped on load");
  assert.equal(projectStore._instruments[0].loudnessAdjust, null, "old keys adjustment dropped on load");
  assert.deepEqual(projectStore._instruments[2].loudnessCurve, curve, "bass curve loaded");

  // manifestMeta.author round-trips (Song info; the game shows it on the song list's details panel)
  projectStore.updateMeta({ author: "Somebody", version: "2" });
  saved = projectStore.getSaveObject();
  assert.equal(saved.manifestMeta.author, "Somebody", "author written");
  await projectStore.applyProjectObject(fakeZip(saved));
  assert.equal(projectStore.getMetaSnapshot().author, "Somebody", "author read back");
  assert.equal(projectStore.getMetaSnapshot().version, "2", "version read back");
  projectStore.resetMeta();
  assert.equal(projectStore.getMetaSnapshot().author, "", "a new song has no author");
} finally {
  console.warn = originalWarn;
  projectStore.clear();
}

console.log("loudness-adjust: ok");
