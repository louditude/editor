/**
 * Every part keeps its score file (game T-363, docs/formats/sngzip.md § Score files).
 *
 * Without arguments: the helpers of src/utils/scoreFiles.js and the project store on made-up files — names
 * (`score2.<ext>`…), the same bytes not added twice, a replaced file in another format renamed with its parts
 * following, the save (each part's `scoreFile`, `scoreFileName` = the first kept, files no part uses dropped), the
 * load (absent `scoreFile` = `scoreFileName`, a missing file clears the part's tracks) and a round trip.
 *
 * With a song (.sngzip, a copy: it is never written) and an output path: a part from another score file
 * (tools/technique-test/all-techniques.gp, track 0) is added to the song headlessly the way Import parts adds it,
 * the song is saved to the output path and loaded again; run `node tools/sheet-render/cli.mjs <out> --dry-run`
 * on the result to see every part match its own score.
 *
 *   node --import ./tests/alias-register.mjs tests/score-files.js [song.sngzip out.sngzip]
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { projectStore } from '../src/store/project.js';
import { nextScoreFileName, partScoreFileName, primaryScoreFileName, scoreFileExtension } from '../src/utils/scoreFiles.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const quiet = (fn) => {
  const log = console.log;
  console.log = () => {};
  try {
    return fn();
  } finally {
    console.log = log;
  }
};
/** applyProjectObject, without its log of the whole store. */
async function load(pkg) {
  const log = console.log;
  console.log = () => {};
  try {
    await projectStore.applyProjectObject(pkg);
  } finally {
    console.log = log;
  }
}
const file = (text, name) => new File([text], name);

// Helpers
assert.equal(scoreFileExtension('Song.GP5'), 'gp5');
assert.equal(scoreFileExtension('noext'), 'gp');
assert.equal(nextScoreFileName(['score.gp'], 'gp'), 'score2.gp');
assert.equal(nextScoreFileName(['score.gp', 'Score2.GP', 'score3.xml'], 'gp'), 'score4.gp', 'the numbers count the files');
assert.equal(primaryScoreFileName({ scoreFileName: 'a.gp' }, ['a.gp', 'b.gp']), 'a.gp');
assert.equal(primaryScoreFileName({}, ['notes0.json', 'music.xml']), 'music.xml');
assert.equal(primaryScoreFileName({ scoreFileName: 'gone.gp' }, ['notes0.json']), null);
assert.equal(partScoreFileName({ scoreFileName: 'a.gp' }, {}, ['a.gp', 'score2.gp']), 'a.gp');
assert.equal(partScoreFileName({ scoreFileName: 'a.gp' }, { scoreFile: 'score2.gp' }, ['a.gp', 'score2.gp']), 'score2.gp');
assert.equal(partScoreFileName({ scoreFileName: 'a.gp' }, { scoreFile: 'score3.gp' }, ['a.gp']), null);

// Store: adding files
projectStore.clear();
const first = file('first score', 'Song Name.gp5');
assert.equal(await projectStore.addScoreFile(first, first.name), 'Song Name.gp5', 'the first file keeps its name');
assert.equal(await projectStore.addScoreFile(file('first score', 'copy.gp5')), 'Song Name.gp5', 'same bytes: no second file');
assert.equal(await projectStore.addScoreFile(file('second score', 'other.gp')), 'score2.gp');
assert.equal(await projectStore.addScoreFile(file('third score', 'vocals.musicxml')), 'score3.musicxml');
assert.equal(projectStore.getScoreFiles().length, 3);
assert.equal(projectStore.getScoreFileName(), 'Song Name.gp5');

projectStore.addInstrument(1, [], [], [], [], 440, 0, 'Lead', [], [], { scoreTracks: [0], scoreFile: 'Song Name.gp5' });
projectStore.addInstrument(2, [], [], [], [], 440, 0, 'Bass', [], [], { scoreTracks: [1] }); // null = the first
projectStore.addInstrument(1, [], [], [], [], 440, 0, 'Solo', [], [], { scoreTracks: [0], scoreFile: 'score2.gp' });
const [lead, bass, solo] = projectStore.getInstruments();
assert.equal(projectStore.getPartScore(bass).name, 'Song Name.gp5');
assert.equal(projectStore.getPartScore(solo).name, 'score2.gp');

// A file no part uses goes on save; the others keep their names.
assert.deepEqual(projectStore.getSavedScoreFiles().map((entry) => entry.name), ['Song Name.gp5', 'score2.gp']);
let saved = quiet(() => projectStore.getSaveObject());
assert.equal(saved.scoreFileName, 'Song Name.gp5');
assert.deepEqual(saved.instruments.map((instrument) => instrument.scoreFile), ['Song Name.gp5', 'Song Name.gp5', 'score2.gp']);

// A Guitar Pro 7 export replacing a GP5 file: renamed, its parts follow, the other file stays.
assert.equal(projectStore.replaceScoreFile('Song Name.gp5', file('first + piano', 'score.gp')), 'Song Name.gp');
assert.equal(lead.scoreFile, 'Song Name.gp');
assert.equal(projectStore.getPartScore(bass).name, 'Song Name.gp', 'a part without its own name follows the first file');
assert.equal(solo.scoreFile, 'score2.gp');
assert.equal(projectStore.replaceScoreFile('score2.gp', file('second + chords', 'score.gp')), 'score2.gp', 'same format: same name');
// The name with the new extension taken: the next free scoreN.
await projectStore.addScoreFile(file('fourth', 'x.gp5'));
assert.equal(projectStore.getScoreFiles()[3].name, 'score4.gp5');
projectStore.getScoreFiles()[3].name = 'score2.gp5';
assert.equal(projectStore.replaceScoreFile('score2.gp5', file('fourth gp7', 'score.gp')), 'score4.gp');

// An import that made no part takes its new file back; a used file stays.
projectStore.removeScoreFile('score4.gp');
projectStore.removeScoreFile('score2.gp');
assert.deepEqual(projectStore.getScoreFiles().map((entry) => entry.name), ['Song Name.gp', 'score2.gp', 'score3.musicxml']);

// Round trip through a package.
async function savePackage() {
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(quiet(() => projectStore.getSaveObject())));
  projectStore.getInstruments().forEach((instrument, index) => {
    zip.file(`notes${index}.json`, JSON.stringify({ notes: instrument.notes, notesOriginal: instrument.notesOriginal, measures: instrument.measures }));
  });
  for (const { name, file: blob } of projectStore.getSavedScoreFiles()) zip.file(name, await blob.arrayBuffer());
  return JSZip.loadAsync(await zip.generateAsync({ type: 'uint8array' }));
}
let pkg = await savePackage();
assert.deepEqual(Object.keys(pkg.files).filter((name) => /\.(gp|gp5|musicxml)$/.test(name)).sort(), ['Song Name.gp', 'score2.gp']);
await load(pkg);
assert.deepEqual(projectStore.getScoreFiles().map((entry) => entry.name), ['Song Name.gp', 'score2.gp']);
assert.deepEqual(projectStore.getInstruments().map((instrument) => projectStore.getPartScore(instrument).name), ['Song Name.gp', 'Song Name.gp', 'score2.gp']);
assert.equal(await projectStore.getScoreFile('score2.gp').text(), 'second + chords');
assert.deepEqual(projectStore.getInstruments().map((instrument) => instrument.scoreTracks), [[0], [1], [0]]);

// The first file used by no part any more: the next one is the song's first.
projectStore.deleteInstrument(0);
projectStore.deleteInstrument(0);
saved = quiet(() => projectStore.getSaveObject());
assert.equal(saved.scoreFileName, 'score2.gp');
assert.deepEqual(saved.instruments.map((instrument) => instrument.scoreFile), ['score2.gp']);
// No part at all: the first score file is kept as before.
projectStore.deleteInstrument(0);
assert.deepEqual(projectStore.getSavedScoreFiles().map((entry) => entry.name), ['Song Name.gp']);

// An older package: no `scoreFile` (= `scoreFileName`), and one naming a file the package lacks.
const old = new JSZip();
old.file('manifest.json', JSON.stringify({
  audios: [],
  scoreFileName: 'score.gp5',
  instruments: [
    { name: 'Lead', type: 1, scoreTracks: [0] },
    { name: 'Lost', type: 1, scoreTracks: [3], scoreFile: 'score9.gp' },
  ],
}));
old.file('notes0.json', '{"notes":[]}');
old.file('notes1.json', '{"notes":[]}');
old.file('score.gp5', 'old score');
pkg = await JSZip.loadAsync(await old.generateAsync({ type: 'uint8array' }));
await load(pkg);
const [oldLead, lost] = projectStore.getInstruments();
assert.equal(oldLead.scoreFile, null);
assert.equal(projectStore.getPartScore(oldLead).name, 'score.gp5');
assert.deepEqual(lost.scoreTracks, [], 'a missing score file: the part is found by its notes again');
saved = quiet(() => projectStore.getSaveObject());
assert.equal(saved.scoreFileName, 'score.gp5');
assert.equal(saved.instruments[0].scoreFile, 'score.gp5');

// Parts in a song without a score: the first file added is not their source.
projectStore.clear();
projectStore.addInstrument(1, [], [], [], [], 440, 0, 'Lead', [], [], { scoreTracks: [2] });
await projectStore.addScoreFile(file('late score', 'late.gp'));
assert.deepEqual(projectStore.getInstruments()[0].scoreTracks, []);

// setScoreFile: the song's only file (an import that starts over); null clears them all.
projectStore.setScoreFile(file('only', 'score.gp'), 'score.gp');
assert.deepEqual(projectStore.getScoreFiles().map((entry) => entry.name), ['score.gp']);
projectStore.setScoreFile(null);
assert.equal(projectStore.hasScoreFile(), false);
assert.equal(quiet(() => projectStore.getSaveObject()).scoreFileName, null);

console.log('score-files: store checks passed');

// A real song: a part from another score file, saved and loaded again.
const [songPath, outPath] = process.argv.slice(2);
if (songPath && outPath) {
  const { loadScoreHeadless } = await import('../src/songsterr/convert.js');
  const { ScoreDataExtractor } = await import('../src/services/ScoreDataExtractor.js');
  const { renderSheetNode } = await import('../src/services/sheet/sheetRenderNode.js');
  const { rebuildArrangementSheet } = await import('../src/services/sheet/sheetRebuild.js');

  const original = await JSZip.loadAsync(fs.readFileSync(songPath));
  projectStore.clear();
  await load(original);
  const before = projectStore.getInstruments().length;
  const ownScores = projectStore.getScoreFiles().map((entry) => entry.name);

  // Import parts, headless: the file added (score2.<ext>), the part made from its track 0 with that name.
  const gpPath = path.join(here, '..', 'tools', 'technique-test', 'all-techniques.gp');
  const gpBytes = fs.readFileSync(gpPath);
  const scoreName = await projectStore.addScoreFile(new File([gpBytes], 'all-techniques.gp'), 'all-techniques.gp');
  const { score, tickCache } = loadScoreHeadless(new Uint8Array(gpBytes));
  const extractor = new ScoreDataExtractor();
  const track = score.tracks[0];
  const tuning = extractor.extractTuning(track);
  const notes = extractor.extractNotes(track, score, tickCache, tuning, null);
  const measures = extractor.extractMeasures(score, tickCache);
  const sheet = await rebuildArrangementSheet({
    score,
    tickCache,
    ticksToSeconds: (tick, cache) => extractor.ticksToSeconds(tick, cache),
    instrument: { type: 1 },
    notes,
    trackIndexes: [0],
    render: renderSheetNode,
  });
  projectStore.addInstrument(1, notes, sheet.sheets, tuning, measures, 440, 0, 'Techniques', [], [], {
    sheetLayout: sheet.layout,
    scoreTracks: sheet.trackIndexes,
    scoreFile: scoreName,
  });

  // Save like buildProjectZipFromStore: the song's other entries copied, the new part's notes / sheets, every score file.
  const out = new JSZip();
  out.file('manifest.json', JSON.stringify(quiet(() => projectStore.getSaveObject()), null, 2));
  for (const name of Object.keys(original.files)) {
    if (name === 'manifest.json' || ownScores.includes(name) || original.files[name].dir) continue;
    out.file(name, await original.file(name).async('uint8array'), /^audio\d+\./.test(name) ? { compression: 'STORE' } : {});
  }
  const index = projectStore.getInstruments().length - 1;
  out.file(`notes${index}.json`, JSON.stringify({ notes, notesOriginal: notes, measures }));
  out.file(`sheet${index}.json`, JSON.stringify(sheet.layout));
  sheet.sheets.forEach((page, j) => out.file(`sheet${index}_${j}.png`, page.image));
  for (const { name, file: blob } of projectStore.getSavedScoreFiles()) out.file(name, new Uint8Array(await blob.arrayBuffer()));
  fs.writeFileSync(outPath, await out.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));

  // Loaded again: every part keeps its own file.
  const reloaded = await JSZip.loadAsync(fs.readFileSync(outPath));
  const manifest = JSON.parse(await reloaded.file('manifest.json').async('string'));
  projectStore.clear();
  await load(reloaded);
  assert.equal(projectStore.getInstruments().length, before + 1);
  assert.deepEqual(projectStore.getScoreFiles().map((entry) => entry.name), [...ownScores, scoreName]);
  assert.equal(manifest.scoreFileName, ownScores[0]);
  manifest.instruments.forEach((instrument, i) => {
    assert.equal(instrument.scoreFile, i < before ? ownScores[0] : scoreName);
    assert.equal(projectStore.getPartScore(projectStore.getInstruments()[i]).name, instrument.scoreFile);
  });
  console.log(`score-files: ${path.basename(songPath)} + ${scoreName} -> ${outPath}`);
  manifest.instruments.forEach((instrument, i) => console.log(`  #${i} ${instrument.name}: ${instrument.scoreFile} tracks [${instrument.scoreTracks}]`));
}
