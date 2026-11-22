#!/usr/bin/env node
/**
 * Re-renders the sheet music of existing .sngzip songs (sheet version 2).
 *
 *   node tools/sheet-render/cli.mjs <song.sngzip | folder> [...] [--backup <dir>] [--aliases <file>] [--dry-run]
 *
 * For every arrangement: renders its score tracks with alphaTab + alphaSkia,
 * replaces sheet{i}_{j}.png and manifest `instruments[i].sheets`, writes the sheet
 * layout `sheet{i}.json` and records `instruments[i].scoreTracks`.
 * notes{i}.json is copied byte for byte (its bytes are the game's arrangement
 * hash), and every other entry is kept. Songs without a score file are skipped.
 *
 * The song hash (MD5 of the whole file) changes: with --aliases (the game's
 * Mods/song-hash-aliases.json) old -> new is added so profiles, setlists and
 * career data keep working. With --backup the original is copied there first.
 *
 * The score tracks of an arrangement come from `scoreTracks` when the manifest
 * has it, otherwise from the notes (detectScoreTracks), in the arrangement's own
 * score file: `instruments[i].scoreFile`, absent = `scoreFileName` (game T-363).
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { loadScoreHeadless } from '../../src/songsterr/convert.js';
import { ScoreDataExtractor } from '../../src/services/ScoreDataExtractor.js';
import { renderSheetNode } from '../../src/services/sheet/sheetRenderNode.js';
import { rebuildArrangementSheet } from '../../src/services/sheet/sheetRebuild.js';
import { partScoreFileName } from '../../src/utils/scoreFiles.js';
const ALIASES_NOTE = 'Old song hash (MD5 of the .sngzip) -> new one after a tool rewrote the file '
  + '(tools/stem-converter, music-editor/tools/sheet-render). Read by USongLibrarySubsystem::ResolveSongHash.';

function parseArgs(argv) {
  const options = { inputs: [], backup: null, aliases: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--backup') options.backup = argv[++i];
    else if (arg === '--aliases') options.aliases = argv[++i];
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else options.inputs.push(arg);
  }
  return options;
}

function collectSongs(inputs) {
  const songs = [];
  for (const input of inputs) {
    const stat = fs.statSync(input);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(input)) {
        if (name.toLowerCase().endsWith('.sngzip')) songs.push(path.join(input, name));
      }
    } else {
      songs.push(input);
    }
  }
  return songs;
}

const md5 = (bytes) => crypto.createHash('md5').update(bytes).digest('hex');

async function processSong(filePath, options, extractor) {
  const original = await fsp.readFile(filePath);
  const zip = await JSZip.loadAsync(original);
  const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
  const entryNames = Object.keys(zip.files);
  // Each arrangement's own score file (absent `scoreFile` = `scoreFileName`), each file loaded once.
  const scoreNames = (manifest.instruments || []).map((instrument) => partScoreFileName(manifest, instrument, entryNames));
  if (!scoreNames.some(Boolean)) {
    return { skipped: 'no score file' };
  }
  const severalScores = new Set(scoreNames.filter(Boolean)).size > 1;
  const loaded = new Map();
  const scoreOf = async (name) => {
    if (!loaded.has(name)) loaded.set(name, loadScoreHeadless(await zip.file(name).async('uint8array')));
    return loaded.get(name);
  };
  const ticksToSeconds = (tick, cache) => extractor.ticksToSeconds(tick, cache);
  const reports = [];

  for (let i = 0; i < (manifest.instruments || []).length; i++) {
    const instrument = manifest.instruments[i];
    const notesFile = zip.file(`notes${i}.json`);
    if (!notesFile) continue;
    const scoreName = scoreNames[i];
    if (!scoreName) {
      reports.push({ index: i, name: instrument.name, skipped: `score file ${instrument.scoreFile} missing` });
      continue;
    }
    const { score, tickCache } = await scoreOf(scoreName);
    const payload = JSON.parse(await notesFile.async('string'));

    const result = await rebuildArrangementSheet({
      score,
      tickCache,
      ticksToSeconds,
      instrument,
      notes: payload.notes,
      render: renderSheetNode,
    });
    reports.push({ index: i, name: instrument.name, ...(severalScores ? { scoreName } : {}), ...result.report });
    if (!result.sheets) continue;

    Object.keys(zip.files)
      .filter((name) => (name.startsWith(`sheet${i}_`) && name.endsWith('.png')) || name === `sheet${i}.json`)
      .forEach((name) => zip.remove(name));
    result.sheets.forEach((sheet, j) => zip.file(`sheet${i}_${j}.png`, sheet.image));
    zip.file(`sheet${i}.json`, JSON.stringify(result.layout));
    instrument.sheets = result.sheets.map((sheet) => ({ width: sheet.width, height: sheet.height }));
    instrument.scoreTracks = result.trackIndexes;
  }

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  // Audio stays stored (the game streams it as is); everything else deflated.
  for (const name of Object.keys(zip.files)) {
    if (/^audio\d+\.(ogg|mp3)$/i.test(name)) zip.files[name].options.compression = 'STORE';
  }
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const hashes = { old: md5(original), new: md5(bytes) };

  if (!options.dryRun) {
    if (options.backup) {
      await fsp.mkdir(options.backup, { recursive: true });
      await fsp.copyFile(filePath, path.join(options.backup, path.basename(filePath)));
    }
    await fsp.writeFile(filePath, bytes);
  }
  return { reports, hashes };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || options.inputs.length === 0) {
    console.log('Usage: node tools/sheet-render/cli.mjs <song.sngzip | folder> [...] [--backup <dir>] [--aliases <file>] [--dry-run]');
    process.exit(options.help ? 0 : 1);
  }

  let aliases = {};
  if (options.aliases && fs.existsSync(options.aliases)) {
    aliases = JSON.parse(fs.readFileSync(options.aliases, 'utf8')).aliases || {};
  }

  const extractor = new ScoreDataExtractor();
  let failed = 0;
  for (const filePath of collectSongs(options.inputs)) {
    const name = path.basename(filePath);
    try {
      const result = await processSong(filePath, options, extractor);
      if (result.skipped) {
        console.log(`SKIP  ${name}: ${result.skipped}`);
        continue;
      }
      console.log(`OK    ${name}: ${result.hashes.old} -> ${result.hashes.new}`);
      for (const r of result.reports) {
        const line = r.skipped
          ? `skipped (${r.skipped})`
          : `tracks [${r.trackIndexes.join(', ')}]${r.detected ? ` detected ${(r.coverage * 100).toFixed(1)} %` : ''}, `
            + `${r.pages} pages, groups ${r.matchedGroups}/${r.groups}, notes ${r.matchedNotes}/${r.notes}`;
        console.log(`        #${r.index} ${r.name}${r.scoreName ? ` [${r.scoreName}]` : ''}: ${line}`);
      }
      if (options.aliases && !options.dryRun && result.hashes.old !== result.hashes.new) {
        aliases[result.hashes.old] = result.hashes.new;
        fs.writeFileSync(options.aliases, JSON.stringify({ note: ALIASES_NOTE, aliases }, null, 2));
      }
    } catch (error) {
      failed++;
      console.error(`FAIL  ${name}: ${error?.stack || error}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

main();
