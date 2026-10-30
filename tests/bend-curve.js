// Bend curves of notes.json (src/services/bendCurve.js + ScoreDataExtractor, game T-159).
// Run: node tests/bend-curve.js
import assert from "node:assert/strict";
import * as at from "@coderline/alphatab";
import { cleanBendValues, mergeTieChainBend, bendValuesFromPoints } from "../src/services/bendCurve.js";
import { ScoreDataExtractor } from "../src/services/ScoreDataExtractor.js";

function approxCurve(actual, expected, label) {
  assert.equal(actual.length, expected.length, `${label}: ${JSON.stringify(actual)}`);
  actual.forEach((point, i) => {
    assert.ok(Math.abs(point.position - expected[i][0]) < 0.002 && Math.abs(point.step - expected[i][1]) < 1e-6,
      `${label}: point ${i} ${JSON.stringify(point)} != ${JSON.stringify(expected[i])}`);
  });
}

/** Number of rising moves (a move up after the curve was flat or falling). */
function rises(curve) {
  let count = 0;
  let rising = false;
  let previous = 0;
  for (const point of curve) {
    const up = point.step > previous + 1e-6;
    if (up && !rising) count++;
    if (point.step !== previous) rising = up;
    previous = point.step;
  }
  return count;
}

// ---- cleanBendValues ----
approxCurve(cleanBendValues([{ position: 0, step: 0 }, { position: 0, step: 2 }, { position: 0, step: 0 }, { position: 0, step: 2 }, { position: 1, step: 0 }]),
  [[0, 0], [0, 2], [1, 0]], "same-position run keeps first and last");
approxCurve(cleanBendValues([{ position: 0, step: 0 }, { position: 0.5, step: 1 }, { position: 1, step: 2 }]),
  [[0, 0], [1, 2]], "point on the line is dropped");
approxCurve(cleanBendValues([{ position: 1, step: 0 }, { position: 1, step: 2 }, { position: 1, step: 0 }]),
  [[1, 0]], "zero-length spike vanishes");
approxCurve(bendValuesFromPoints([{ offset: 0, value: 0 }, { offset: 18, value: 4 }, { offset: 60, value: 4 }]),
  [[0, 0], [0.3, 2], [1, 2]], "offset / 60, quarter tones / 2");

// ---- mergeTieChainBend ----
// Auto Pilot (RocksmithToTab GP5): pick, tied quarter "bend + release", tied note "release from full" -> one rise
{
  const curve = mergeTieChainBend([
    { duration: 0.25, hasBend: false, vibrato: false, values: [] },
    { duration: 1, hasBend: true, vibrato: false, values: bendValuesFromPoints([{ offset: 0, value: 0 }, { offset: 0, value: 4 }, { offset: 40, value: 0 }]) },
    { duration: 0.5, hasBend: true, vibrato: false, values: bendValuesFromPoints([{ offset: 0, value: 4 }, { offset: 39, value: 0 }, { offset: 60, value: 0 }]) },
  ]);
  assert.equal(rises(curve), 1, `continued release does not bend again: ${JSON.stringify(curve)}`);
  approxCurve(curve, [[0.1429, 0], [0.1429, 2], [0.5238, 0], [1, 0]], "auto pilot chain");
}
// The same bend restated on every tied note (Evil Twin) -> bend once, then hold
{
  const values = bendValuesFromPoints([{ offset: 0, value: 0 }, { offset: 17, value: 4 }, { offset: 60, value: 4 }]);
  const curve = mergeTieChainBend([
    { duration: 1, hasBend: true, vibrato: false, values },
    { duration: 1, hasBend: true, vibrato: false, values },
  ]);
  approxCurve(curve, [[0, 0], [0.1417, 2], [1, 2]], "restated bend holds");
}
// A bend before an unbent tied note spans it (alphaTab extendBendArrowsOnTiedNotes)
{
  const curve = mergeTieChainBend([
    { duration: 1, hasBend: true, vibrato: false, values: bendValuesFromPoints([{ offset: 0, value: 0 }, { offset: 30, value: 4 }, { offset: 60, value: 0 }]) },
    { duration: 1, hasBend: false, vibrato: false, values: [] },
  ]);
  approxCurve(curve, [[0, 0], [0.5, 2], [1, 0]], "bend spans the unbent tied note");
}
// ... but not a tied note with vibrato
{
  const curve = mergeTieChainBend([
    { duration: 1, hasBend: true, vibrato: false, values: bendValuesFromPoints([{ offset: 0, value: 0 }, { offset: 60, value: 4 }]) },
    { duration: 1, hasBend: false, vibrato: true, values: [] },
  ]);
  approxCurve(curve, [[0, 0], [0.5, 2]], "vibrato stops the span, the last step holds");
}
// A bend on a tied note after an unbent one is a new bend from the current pitch
{
  const curve = mergeTieChainBend([
    { duration: 1, hasBend: false, vibrato: false, values: [] },
    { duration: 1, hasBend: true, vibrato: false, values: bendValuesFromPoints([{ offset: 0, value: 4 }, { offset: 30, value: 0 }]) },
  ]);
  approxCurve(curve, [[0.5, 0], [0.5, 2], [0.75, 0]], "jump at the tie is kept");
}
assert.deepEqual(mergeTieChainBend([{ duration: 1, hasBend: true, vibrato: false, values: [{ position: 0, step: 0 }] }]), [],
  "flat chain is no bend");

// ---- ScoreDataExtractor end to end (alphaTex -> alphaTab -> notes) ----
function extract(tex) {
  const importer = new at.importer.AlphaTexImporter();
  const settings = new at.Settings();
  importer.initFromString(tex, settings);
  const score = importer.readScore();
  const midiFile = new at.midi.MidiFile();
  const generator = new at.midi.MidiFileGenerator(score, settings, new at.midi.AlphaSynthMidiFileHandler(midiFile));
  generator.generate();
  const extractor = new ScoreDataExtractor();
  const track = score.tracks[0];
  return extractor.extractNotes(track, score, generator.tickLookup, extractor.extractTuning(track), null)
    .flatMap((group) => group.g || []);
}
const HEADER = '\\track "Guitar"\n\\staff {tabs}\n\\tuning (E4 B3 G3 D3 A2 E2)\n';
{
  // Full at 30 % then hold: alphaTab's typed "Bend" keeps only (0, 0) -> (60, 4); the raw points must survive
  const [note] = extract(`${HEADER}:4 12.2{be (0 0 18 4 60 4)} |`);
  approxCurve(note.bendValues, [[0, 0], [0.3, 2], [1, 2]], "raw points survive alphaTab");
  assert.equal(note.maxBend, 2);
}
{
  // Auto Pilot shape through alphaTab: one merged note, one rise
  const notes = extract(`${HEADER}:16 12.2 :4 -.2{be (0 0 0 4 40 0)} :8 -.2{be (0 4 39 0 60 0)} |`);
  assert.equal(notes.length, 1, "tied chain is one note");
  assert.equal(rises(notes[0].bendValues), 1, `one rise: ${JSON.stringify(notes[0].bendValues)}`);
}
{
  // Bend on a tied origin whose tied note has no bend: spans both
  const notes = extract(`${HEADER}:4 12.2{be (0 0 30 4 60 0)} -.2 |`);
  assert.equal(notes.length, 1);
  approxCurve(notes[0].bendValues, [[0, 0], [0.5, 2], [1, 0]], "extractor spans unbent tied note");
}
{
  // No bend left after cleaning (a spike at the very end) -> no bend fields
  const [note] = extract(`${HEADER}:4 12.2{be (60 0 60 4 60 0)} |`);
  assert.equal(note.bendValues, undefined);
  assert.equal(note.bend, 0);
}

console.log("bend-curve: ok");
