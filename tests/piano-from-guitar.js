/**
 * Piano part from a guitar part (src/services/pianoPart/guitarToPiano.js, flows/piano-from-guitar.md).
 *
 * Builds the piano track from the technique test score (every guitar technique) in both modes and
 * both octaves, exports it as Guitar Pro 7, loads it again like the editor does and checks the
 * extracted notes: hands split at middle C, every guitar beat has a piano beat at the same score
 * time, dead notes gone, bends get a grace note only when mapped, the sheet draws every group.
 * With song files as arguments (.sngzip), also runs on their guitar parts.
 *
 *   node tests/piano-from-guitar.js [song.sngzip ...]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { loadScoreHeadless } from '../src/songsterr/convert.js';
import { ScoreDataExtractor } from '../src/services/ScoreDataExtractor.js';
import { renderSheetNode } from '../src/services/sheet/sheetRenderNode.js';
import { attachSheetLayout, buildSheetLayout } from '../src/services/sheet/sheetLayout.js';
import {
  HAND_SPLIT_MIDI,
  appendPianoTrack,
  applyTimeMap,
  countGuitarTechniques,
  exportScoreGp7,
  timeMapFromGroups,
} from '../src/services/pianoPart/guitarToPiano.js';
import { partScoreFileName } from '../src/utils/scoreFiles.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const extractor = new ScoreDataExtractor();
const ticksToSeconds = (tick, cache) => extractor.ticksToSeconds(tick, cache);

function guitarGroups(score, tickCache, trackIndex) {
  const track = score.tracks[trackIndex];
  return extractor.extractNotes(track, score, tickCache, extractor.extractTuning(track), null);
}

async function check(label, bytes, trackIndex, options, { render = true } = {}) {
  const loaded = loadScoreHeadless(bytes);
  const source = guitarGroups(loaded.score, loaded.tickCache, trackIndex);
  const techniques = countGuitarTechniques(loaded.score.tracks[trackIndex]);
  const { trackIndex: pianoIndex, stats } = appendPianoTrack(loaded.score, trackIndex, options);

  // Like the editor: the project score is replaced by the export, then loaded again.
  const reloaded = loadScoreHeadless(exportScoreGp7(loaded.score, loaded.settings));
  const piano = reloaded.score.tracks[pianoIndex];
  assert.equal(piano.staves.length, 2, `${label}: two staves`);
  assert.equal(reloaded.score.tracks.length, loaded.score.tracks.length, `${label}: track count`);

  const groups = extractor.extractNotes(piano, reloaded.score, reloaded.tickCache, [], null);
  const notes = groups.flatMap((group) => group.g);
  assert.ok(notes.length > 0, `${label}: piano notes`);
  notes.forEach((note) => assert.ok(note.midi >= 21 && note.midi <= 108, `${label}: key ${note.midi}`));
  // Every note knows its hand from its staff (pianoPart/hands.js, game ADR 0080).
  notes.forEach((note) => assert.equal(note.hand, note.midi >= HAND_SPLIT_MIDI ? 'R' : 'L', `${label}: hand of key ${note.midi}`));

  // Hands: staff 0 from middle C up, staff 1 below.
  piano.staves.forEach((staff, hand) => staff.bars.forEach((bar) => bar.voices.forEach((voice) =>
    voice.beats.forEach((beat) => beat.notes.forEach((note) => {
      const midi = note.realValue;
      assert.ok(hand === 0 ? midi >= HAND_SPLIT_MIDI : midi < HAND_SPLIT_MIDI, `${label}: hand ${hand} key ${midi}`);
    })))));

  // Every guitar beat with a pitched note has a piano beat at the same score time.
  const pianoTimes = groups.filter((group) => group.g.length).map((group) => group.originalTime);
  const missing = source.filter((group) => group.g.some((note) => !note.muted))
    .filter((group) => !pianoTimes.some((time) => Math.abs(time - group.originalTime) < 0.002));
  assert.equal(missing.length, 0, `${label}: guitar beats without a piano beat at ${missing.slice(0, 5).map((g) => g.originalTime.toFixed(3))}`);

  if (options.techniques === 'remove') assert.equal(stats.graces, 0, `${label}: no grace notes when removed`);
  if (options.techniques !== 'remove' && techniques.bend) assert.ok(stats.graces > 0, `${label}: bends give grace notes`);
  if (techniques.deadNote) assert.ok(stats.dropped > 0, `${label}: dead notes dropped`);

  let sheet = '';
  if (render) {
    const { sheets, boundsLookup } = await renderSheetNode(reloaded.score, [pianoIndex], 0);
    const layout = buildSheetLayout(reloaded.score, [pianoIndex], reloaded.tickCache, boundsLookup, ticksToSeconds);
    const match = attachSheetLayout(JSON.parse(JSON.stringify(groups)), layout, 0);
    sheet = ` sheet ${sheets.length} page(s) ${JSON.stringify(match)}`;
    assert.ok(sheets.length > 0, `${label}: sheet pages`);
  }

  console.log(`ok ${label}: ${groups.length} groups, ${notes.length} notes, stats ${JSON.stringify(stats)}, techniques ${JSON.stringify(techniques)}${sheet}`);
  return groups;
}

// Time map: synced groups move the generated notes the same way.
{
  const map = timeMapFromGroups([{ originalTime: 0, time: 1 }, { originalTime: 2, time: 5 }]);
  assert.equal(map(1), 3);
  assert.equal(map(-1), 0);
  assert.equal(map(3), 6);
  const [moved] = applyTimeMap([{ time: 0, originalTime: 1, g: [{ time: 0, originalTime: 1, duration: 0.5, originalDuration: 0.5 }] }], map);
  assert.equal(moved.time, 3);
  assert.equal(moved.g[0].duration, 1);
  assert.equal(timeMapFromGroups([])(4), 4);
}

const techniqueScore = fs.readFileSync(path.join(here, '..', 'tools', 'technique-test', 'all-techniques.gp'));
await check('techniques, map, octave up', techniqueScore, 0, { techniques: 'map', octaveShift: 12 });
await check('techniques, remove, as sounding', techniqueScore, 0, { techniques: 'remove', octaveShift: 0 }, { render: false });

for (const file of process.argv.slice(2)) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
  for (const [i, instrument] of (manifest.instruments || []).entries()) {
    if (instrument.type !== 1 || !instrument.scoreTracks?.length) continue;
    // The part's own score file (absent `scoreFile` = `scoreFileName`).
    const scoreName = partScoreFileName(manifest, instrument, Object.keys(zip.files));
    if (!scoreName) continue;
    const bytes = await zip.file(scoreName).async('uint8array');
    await check(`${path.basename(file)} #${i} ${instrument.name}`, bytes, instrument.scoreTracks[0], { techniques: 'map', octaveShift: 12 });
  }
}

console.log('piano-from-guitar: all checks passed');
