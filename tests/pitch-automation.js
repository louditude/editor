import assert from "node:assert/strict";
import {
  buildPitchAutomation,
  resolveSlideTargetFret,
  prepareNotesForPlayback,
  fretToMidi,
} from "../src/utils/pitch-automation.js";

function approx(actual, expected, epsilon = 0.001) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${expected}, got ${actual}`);
}

// Plain note
{
  const note = { midi: 60, duration: 1 };
  const frames = buildPitchAutomation(note, []);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].midi, 60);
}

// Slide-out with explicit target
{
  const note = {
    midi: 60,
    fret: 5,
    string: 1,
    slide: true,
    slideType: "toNext",
    slidePosition: 1,
    slideTarget: 8,
  };
  const frames = buildPitchAutomation(note, []);
  assert.equal(frames[0].midi, 60);
  assert.equal(frames[frames.length - 1].midi, 63);
}

// Mis-tagged legato slide-out (slideOutType + slidePosition 0)
{
  const origin = {
    midi: 60,
    fret: 5,
    string: 4,
    duration: 0.08,
    time: 1,
    slide: true,
    slideType: "toNext",
    slidePosition: 0,
    slideTarget: 9,
    slideOutType: 2,
  };
  const landing = {
    midi: 64,
    fret: 9,
    string: 4,
    duration: 0.24,
    time: 1.08,
  };
  const notes = [origin, landing];
  prepareNotesForPlayback(notes);
  assert.equal(origin._slideGlideOnLanding, true);
  assert.equal(landing._slideInFromFret, 5);

  const originFrames = buildPitchAutomation(origin, notes);
  assert.equal(originFrames[0].midi, 60);
  assert.equal(originFrames[originFrames.length - 1].midi, 60);

  const landingFrames = buildPitchAutomation(landing, notes);
  assert.equal(landingFrames[0].midi, 60);
  assert.equal(landingFrames[landingFrames.length - 1].midi, 64);
}

// Slide-in from above (unpitchDown)
{
  const note = {
    midi: 60,
    fret: 5,
    string: 1,
    slide: true,
    slideType: "unpitchDown",
    slidePosition: 0,
    slideTarget: 2,
    slideInType: 1,
  };
  const frames = buildPitchAutomation(note, []);
  assert.equal(frames[0].midi, fretToMidi(note, 2));
  assert.equal(frames[frames.length - 1].midi, 60);
}

// Legato slide resolved via slideId
{
  const origin = {
    midi: 60,
    fret: 5,
    string: 1,
    slide: true,
    slideType: "toNext",
    slidePosition: 1,
    slideId: 42,
  };
  const landing = {
    midi: 63,
    fret: 8,
    string: 1,
    slide: true,
    slideType: "toNext",
    slidePosition: 0,
    slideId: 42,
  };
  const notes = [origin, landing];
  prepareNotesForPlayback(notes);
  assert.equal(resolveSlideTargetFret(origin, notes), 8);
  const frames = buildPitchAutomation(origin, notes);
  assert.equal(frames[frames.length - 1].midi, 63);
}

// Bend only
{
  const note = {
    midi: 60,
    bendValues: [
      { position: 0, step: 0 },
      { position: 0.5, step: 2 },
      { position: 1, step: 0 },
    ],
  };
  const frames = buildPitchAutomation(note, []);
  const mid = frames.find((frame) => frame.position === 0.5);
  approx(mid.midi, 62);
}

// Slide + bend
{
  const note = {
    midi: 60,
    fret: 5,
    string: 1,
    slide: true,
    slideType: "toNext",
    slidePosition: 1,
    slideTarget: 8,
    bendValues: [
      { position: 0, step: 0 },
      { position: 1, step: 1 },
    ],
  };
  const frames = buildPitchAutomation(note, []);
  const end = frames.find((frame) => frame.position === 1);
  approx(end.midi, 64);
}

console.log("pitch-automation tests passed");
