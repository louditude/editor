// Drum parts: kit hits in notes.json (src/services/drums/drumHits.js + ScoreDataExtractor), drum sheet
// matching (sheetLayout.js), drum staff (sheetRender.js). Game T-217.
// Run: node --import ./tests/alias-register.mjs tests/drum-hits.js
import assert from "node:assert/strict";
import * as at from "@coderline/alphatab";
import { ScoreDataExtractor } from "../src/services/ScoreDataExtractor.js";
import { assignTomLanes, drumVelocity, resolveDrumHit } from "../src/services/drums/drumHits.js";
import { attachSheetLayout } from "../src/services/sheet/sheetLayout.js";
import { applySheetStaffDisplay } from "../src/services/sheet/sheetRender.js";
import { resolveStemAudioIndexForInstrument, STEM_DRUMS } from "../src/constants/stemAudio.js";
import { DIFFICULTY_DIMENSIONS, estimateDifficulty, suggestDifficultyLevel } from "../src/services/difficulty/DifficultyEstimator.js";

const D = at.model.Duration;

/**
 * A one-track percussion score built on the model (as the Songsterr converter does).
 * bars: [[{ ids: [gp articulation ids], duration, grace?, ghost?, accent?, dynamics? }]]
 */
function drumScore(bars) {
  const score = new at.model.Score();
  bars.forEach(() => score.addMasterBar(new at.model.MasterBar()));
  const track = new at.model.Track();
  track.playbackInfo.primaryChannel = 9;
  track.playbackInfo.secondaryChannel = 9;
  const staff = new at.model.Staff();
  staff.isPercussion = true;
  track.addStaff(staff);
  for (const beats of bars) {
    const bar = new at.model.Bar();
    const voice = new at.model.Voice();
    for (const spec of beats) {
      const beat = new at.model.Beat();
      beat.duration = spec.duration;
      if (spec.grace) beat.graceType = spec.grace;
      if (spec.dynamics !== undefined) beat.dynamics = spec.dynamics;
      for (const id of spec.ids) {
        const note = new at.model.Note();
        note.percussionArticulation = id;
        if (spec.tie) note.isTieDestination = true;
        if (spec.ghost) note.isGhost = true;
        if (spec.accent) note.accentuated = spec.accent;
        beat.addNote(note);
      }
      voice.addBeat(beat);
    }
    bar.addVoice(voice);
    staff.addBar(bar);
  }
  score.addTrack(track);
  const settings = new at.Settings();
  score.finish(settings);
  const generator = new at.midi.MidiFileGenerator(score, settings, new at.midi.AlphaSynthMidiFileHandler(new at.midi.MidiFile()));
  generator.generate();
  return { score, track, tickCache: generator.tickLookup };
}

const F = at.model.DynamicValue.F;
const { score, track, tickCache } = drumScore([
  [
    { ids: [36, 49], duration: D.Eighth },
    { ids: [42], duration: D.Eighth },
    { ids: [38], duration: D.ThirtySecond, grace: at.model.GraceType.BeforeBeat },
    { ids: [38], duration: D.Eighth },
    { ids: [46], duration: D.Eighth },
    { ids: [36, 92], duration: D.Eighth },
    { ids: [91], duration: D.Eighth },
    { ids: [48], duration: D.Sixteenth },
    { ids: [45], duration: D.Sixteenth },
    { ids: [41], duration: D.Eighth },
  ],
  [
    { ids: [38], duration: D.ThirtySecond, grace: at.model.GraceType.OnBeat },
    { ids: [38], duration: D.Quarter },
    { ids: [56], duration: D.Quarter },
    { ids: [36], duration: D.Quarter, ghost: true },
    { ids: [53], duration: D.Quarter, accent: 2, dynamics: F },
  ],
  [
    { ids: [49], duration: D.Half },
    { ids: [49], duration: D.Half, tie: true },
  ],
]);

const extractor = new ScoreDataExtractor();
const groups = extractor.extractNotes(track, score, tickCache, [], null);
const describe = (group) => group.g.map((n) => [n.piece, n.hihat || "", n.art || "", n.midi].join(":")).sort().join(" + ");

const beatSeconds = extractor.ticksToSeconds(960, tickCache); // one quarter at the default tempo
const eighth = beatSeconds / 2;
const barSeconds = beatSeconds * 4;
const near = (value, expected, label) => assert.ok(Math.abs(value - expected) < 0.002, `${label}: ${value} != ${expected}`);

assert.deepEqual(groups.map(describe), [
  "crash:::49 + kick:::36",
  "hihat:closed::42",
  "snare:::38",
  "hihat:open::46",
  "hihat:half::46 + kick:::36",
  "snare::rimshot:38",
  "tom1:::48",
  "tom2:::45",
  "tom3:::41",
  "snare:::38",
  // cowbell (56) is not a kit piece: no group
  "kick:::36",
  "ride::bell:53",
  "crash:::49",
  // the tied crash is no new hit
], "hits, variants, tom lanes; grace notes, the cowbell and a tied note are no hits");

// Times: the before-beat flam stays on its beat; the on-beat flam is moved back to where its grace stood.
near(groups[2].time, 2 * eighth, "before-beat flam on the grid");
near(groups[9].time, barSeconds, "on-beat flam at the bar start");
assert.equal(groups[2].g[0].flam, true, "flam marked");
assert.equal(groups[9].g[0].flam, true, "on-beat flam marked");
assert.equal(groups.filter((g) => g.g.some((n) => n.flam)).length, 2, "only the flams");

// Velocity: forte default 95, ghost one step softer, heavy accent two steps louder (clamped).
assert.equal(groups[0].g[0].velocity, 95);
assert.equal(groups[10].g[0].velocity, 79);
assert.equal(groups[10].g[0].ghost, true);
assert.equal(groups[11].g[0].velocity, 127);
assert.equal(groups[11].g[0].accent, true);

// Repeated drum groups are never hidden; string / fret are -1 like piano notes.
assert.equal(groups.some((g) => g.hidden), false);
assert.ok(groups.every((g) => g.g.every((n) => n.string === -1 && n.fret === -1)));

// ---- resolveDrumHit: a track's own articulation list (Guitar Pro 7) by id, then by output key ----
{
  const custom = new at.model.InstrumentArticulation("Snare", 3, 38);
  custom.id = 91;
  const plain = new at.model.InstrumentArticulation("Hi-Hat", -1, 42);
  plain.id = 4242;
  const fakeTrack = { percussionArticulations: [custom, plain] };
  const noteWith = (index) => ({ percussionArticulation: index, beat: { voice: { bar: { staff: { track: fakeTrack } } } } });
  assert.deepEqual(resolveDrumHit(noteWith(0)), { midi: 38, piece: "snare", art: "rimshot" });
  assert.deepEqual(resolveDrumHit(noteWith(1)), { midi: 42, piece: "hihat", hihat: "closed" });
  assert.deepEqual(resolveDrumHit(noteWith(96)), { midi: 52, piece: "crash", art: "choke" }, "china choke -> crash");
  assert.equal(resolveDrumHit(noteWith(54)), null, "tambourine is no kit piece");
  assert.equal(resolveDrumHit({ percussionArticulation: -1 }), null);
}

// ---- assignTomLanes: collisions spread by pitch ----
{
  const part = (keys) => keys.map((midi) => ({ g: [{ piece: "tom", midi }] }));
  const lanes = (keys) => assignTomLanes(part(keys)).map((g) => g.g[0].piece);
  assert.deepEqual(lanes([48, 43]), ["tom1", "tom3"], "rack + floor keep their lanes");
  assert.deepEqual(lanes([47, 45]), ["tom1", "tom3"], "two rack toms share a lane -> spread");
  assert.deepEqual(lanes([50, 48, 45]), ["tom1", "tom2", "tom3"], "three toms, two high -> one each");
  assert.deepEqual(lanes([50, 48, 47, 45, 43]), ["tom1", "tom2", "tom2", "tom2", "tom3"], "five toms");
}

// ---- drumVelocity: extended dynamics ----
assert.equal(drumVelocity({ dynamics: at.model.DynamicValue.PPP }, {}), 15);
assert.equal(drumVelocity({ dynamics: at.model.DynamicValue.FFFF }, {}), 127);
assert.equal(drumVelocity({ dynamics: at.model.DynamicValue.SF }, {}), 95, "accent dynamics -> forte");

// ---- sheet: matched by pitch (= the hit's GM key), percussion clef, no tablature ----
{
  const layout = {
    beats: [
      { time: 0, row: 0, x: 10, top: 0, height: 40, boxLeft: 5, boxWidth: 10, notes: [
        { string: -1, fret: -1, pitch: 49, left: 1, top: 1, width: 5, height: 5 },
        { string: -1, fret: -1, pitch: 36, left: 1, top: 30, width: 5, height: 5 },
      ] },
    ],
  };
  const copy = JSON.parse(JSON.stringify(groups.slice(0, 1)));
  const stats = attachSheetLayout(copy, layout, 4);
  assert.equal(stats.matchedNotes, 2);
  const kick = copy[0].g.find((n) => n.piece === "kick");
  assert.equal(kick.top, 30, "kick head found by its key");

  applySheetStaffDisplay(track, 4);
  assert.equal(track.staves[0].showTablature, false);
  assert.equal(track.staves[0].showStandardNotation, true);
  assert.ok(track.staves[0].bars.every((bar) => bar.clef === at.model.Clef.Neutral));
}

// ---- drum parts play the drum stem; the drums difficulty model rates them ----
assert.equal(resolveStemAudioIndexForInstrument({ arrangement: null, instrumentType: 4, trackName: "Kit" }), STEM_DRUMS);
{
  // A slow beat (kick / snare / hi-hat 8ths at 80 BPM) vs the same bar as 16th notes with double kick at 160 BPM.
  const beat = (bpm, sixteenth) => {
    const step = 60 / bpm / (sixteenth ? 4 : 2);
    const notes = [];
    const beats = [];
    for (let bar = 0; bar < 16; bar++) {
      for (let b = 0; b < 4; b++) beats.push({ time: (bar * 4 + b) * 60 / bpm, downbeat: b === 0 });
      for (let i = 0; i < (sixteenth ? 16 : 8); i++) {
        const time = bar * 4 * 60 / bpm + i * step;
        const g = [{ piece: "hihat", hihat: "closed", midi: 42, time, velocity: 95 }];
        if (sixteenth ? i % 2 === 0 : i % 4 === 0) g.push({ piece: "kick", midi: 36, time, velocity: 95 });
        if (i % (sixteenth ? 8 : 4) === (sixteenth ? 4 : 2)) g.push({ piece: "snare", midi: 38, time, velocity: 95 });
        notes.push({ time, g });
      }
    }
    return { notes, beats };
  };
  const easy = estimateDifficulty({ ...beat(80, false), kind: "drums" });
  const hard = estimateDifficulty({ ...beat(160, true), kind: "drums" });
  assert.ok(easy && hard, "rated");
  assert.ok(hard.value > easy.value, `16ths + double kick at 160 > 8ths at 80 (${hard.value} vs ${easy.value})`);
  assert.ok(easy.level <= 1, `slow 8th beat is easy (level ${easy.level})`);
  assert.ok(hard.dimensions.every((d) => DIFFICULTY_DIMENSIONS[d.id]), "every drum criterion has a name");
  assert.ok(suggestDifficultyLevel({ type: 4, notes: beat(160, true).notes, beats: beat(160, true).beats }) >= 2);
}

console.log(`drum-hits: ok (${groups.length} groups)`);
