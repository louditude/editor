#!/usr/bin/env node
/**
 * Re-derives the bend curves of existing .sngzip songs from their own score file (game T-159).
 *
 *   node tools/bend-refresh/cli.mjs <song.sngzip | folder> [...] [--backup <dir>] [--aliases <file>] [--dry-run] [--verbose]
 *
 * For every string arrangement: extracts the notes of its score tracks again with the current ScoreDataExtractor
 * (raw Guitar Pro bend points, tied chains merged by bendCurve.mergeTieChainBend) and copies `bend` / `bendValues` /
 * `maxBend` onto the notes of notes{i}.json (`notes` and `notesOriginal`) at the same score time (`originalTime`,
 * ±1 ms) on the same string and fret. Everything else is kept: synced times, edits, weights, sheets.
 *
 * notes{i}.json changes, so its arrangement hash changes (the game keys profile stats and preset overrides by it), and
 * the song hash changes: with --aliases (the game's Mods/song-hash-aliases.json) old -> new song hash is added. With
 * --backup the original file is copied there first. --verbose prints every changed note.
 *
 * Songs converted from a PSARC before 2026-10-01 carry broken bends in score.gp5 itself (rs-to-score split every
 * sustained bend wrongly across its tied notes): this tool removes the extra rises, exact timing needs a re-import.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { loadScoreHeadless } from '../../src/songsterr/convert.js';
import { ScoreDataExtractor } from '../../src/services/ScoreDataExtractor.js';
import { detectScoreTracks } from '../../src/services/sheet/sheetLayout.js';
import { applyBendValues, hasBendSteps } from '../../src/services/bendCurve.js';
import { partScoreFileName } from '../../src/utils/scoreFiles.js';

const ALIASES_NOTE = 'Old song hash (MD5 of the .sngzip) -> new one after a tool rewrote the file '
  + '(tools/stem-converter, music-editor/tools/sheet-render, music-editor/tools/bend-refresh). '
  + 'Read by USongLibrarySubsystem::ResolveSongHash.';
/** Detected score tracks must hold at least this share of the arrangement's notes. */
const MIN_DETECTED_COVERAGE = 0.9;

function parseArgs(argv) {
  const options = { inputs: [], backup: null, aliases: null, dryRun: false, verbose: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--backup') options.backup = argv[++i];
    else if (arg === '--aliases') options.aliases = argv[++i];
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--verbose') options.verbose = true;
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
const noteKey = (ms, note) => `${ms}:${note.string}:${note.fret}`;
const bendSignature = (note) => JSON.stringify([note.bend ?? 0, note.bendValues ?? null, note.maxBend ?? null]);
const curveText = (note) => (note.bendValues
  ? note.bendValues.map((value) => `${value.position.toFixed(3)}:${value.step}`).join(' ')
  : '-');

/** Runs fn with console.log / console.warn muted (the extractor logs every tied slide). */
function quietly(fn) {
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  try {
    return fn();
  } finally {
    console.log = log;
    console.warn = warn;
  }
}

/** Fresh notes of the score tracks, by score time (ms) + string + fret. */
function extractFreshNotes(score, tickCache, trackIndexes, extractor) {
  const fresh = new Map();
  for (const trackIndex of trackIndexes) {
    const track = score.tracks?.[trackIndex];
    if (!track) continue;
    const groups = quietly(() => extractor.extractNotes(track, score, tickCache, extractor.extractTuning(track), null));
    for (const group of groups) {
      for (const note of group.g || []) {
        fresh.set(noteKey(Math.round(Number(note.originalTime ?? group.time) * 1000), note), note);
      }
    }
  }
  return fresh;
}

function findFresh(fresh, note, groupTime) {
  const time = Number.isFinite(Number(note.originalTime)) ? Number(note.originalTime) : Number(groupTime);
  const ms = Math.round(time * 1000);
  return fresh.get(noteKey(ms, note)) ?? fresh.get(noteKey(ms - 1, note)) ?? fresh.get(noteKey(ms + 1, note)) ?? null;
}

async function processSong(filePath, options, extractor) {
  const original = await fsp.readFile(filePath);
  const zip = await JSZip.loadAsync(original);
  const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
  const entryNames = Object.keys(zip.files);
  // Each part's own score file (absent `scoreFile` = `scoreFileName`, game T-363), each file loaded once.
  const scoreNames = (manifest.instruments || []).map((instrument) => partScoreFileName(manifest, instrument, entryNames));
  if (!scoreNames.some(Boolean)) {
    return { skipped: 'no score file' };
  }
  const loaded = new Map();
  const scoreOf = async (name) => {
    if (!loaded.has(name)) {
      const scoreBytes = await zip.file(name).async('uint8array');
      loaded.set(name, quietly(() => loadScoreHeadless(scoreBytes)));
    }
    return loaded.get(name);
  };
  const ticksToSeconds = (tick, cache) => extractor.ticksToSeconds(tick, cache);
  const reports = [];
  let changedAny = false;

  for (let i = 0; i < (manifest.instruments || []).length; i++) {
    const instrument = manifest.instruments[i];
    const notesName = `notes${i}.json`;
    const notesFile = zip.file(notesName);
    if (!notesFile) continue;
    const report = { index: i, name: instrument.name };
    reports.push(report);
    if (instrument.type === 0 || instrument.type === 4) {
      report.skipped = instrument.type === 0 ? 'piano' : 'drums';
      continue;
    }
    if (!scoreNames[i]) {
      report.skipped = `score file ${instrument.scoreFile} missing`;
      continue;
    }
    const { score, tickCache } = await scoreOf(scoreNames[i]);
    const notesText = await notesFile.async('string');
    const payload = JSON.parse(notesText);

    let trackIndexes = Array.isArray(instrument.scoreTracks) && instrument.scoreTracks.length ? instrument.scoreTracks : null;
    if (!trackIndexes) {
      const detected = detectScoreTracks(score, tickCache, payload.notes, instrument.type, ticksToSeconds);
      if (detected.coverage < MIN_DETECTED_COVERAGE) {
        report.skipped = `score track not found (best coverage ${(detected.coverage * 100).toFixed(1)} %)`;
        continue;
      }
      trackIndexes = detected.trackIndexes;
    }
    report.trackIndexes = trackIndexes;

    const fresh = extractFreshNotes(score, tickCache, trackIndexes, extractor);
    Object.assign(report, { notes: 0, matched: 0, changed: 0, bendsBefore: 0, bendsAfter: 0, unmatchedBends: 0, lines: [] });
    for (const [listName, groups] of [['notes', payload.notes], ['notesOriginal', payload.notesOriginal]]) {
      for (const group of groups || []) {
        for (const note of group.g || []) {
          const counted = listName === 'notes';
          if (counted) report.notes++;
          if (counted && hasBendSteps(note.bendValues)) report.bendsBefore++;
          const freshNote = findFresh(fresh, note, group.originalTime ?? group.time);
          if (!freshNote) {
            if (counted && (hasBendSteps(note.bendValues) || (note.bend ?? 0) > 0)) report.unmatchedBends++;
            if (counted && hasBendSteps(note.bendValues)) report.bendsAfter++;
            continue;
          }
          if (counted) report.matched++;
          const before = bendSignature(note);
          const beforeText = curveText(note);
          applyBendValues(note, freshNote.bendValues || []);
          if (counted && hasBendSteps(note.bendValues)) report.bendsAfter++;
          if (bendSignature(note) !== before && counted) {
            report.changed++;
            if (options.verbose) {
              report.lines.push(`t=${Number(note.time).toFixed(3)} s${note.string} f${note.fret}: ${beforeText}  ->  ${curveText(note)}`);
            }
          }
        }
      }
    }

    const notesBytes = JSON.stringify(payload, null, 2);
    if (notesBytes !== notesText) {
      report.arrangementHash = { old: md5(Buffer.from(notesText, 'utf8')), new: md5(Buffer.from(notesBytes, 'utf8')) };
      zip.file(notesName, notesBytes);
      changedAny = true;
    }
  }

  if (!changedAny) {
    return { reports, unchanged: true };
  }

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
    console.log('Usage: node tools/bend-refresh/cli.mjs <song.sngzip | folder> [...] [--backup <dir>] [--aliases <file>] [--dry-run] [--verbose]');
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
      console.log(result.unchanged
        ? `SAME  ${name}`
        : `${options.dryRun ? 'WOULD' : 'OK   '} ${name}: ${result.hashes.old} -> ${result.hashes.new}`);
      for (const r of result.reports) {
        if (r.skipped) {
          console.log(`        #${r.index} ${r.name}: skipped (${r.skipped})`);
          continue;
        }
        console.log(`        #${r.index} ${r.name}: tracks [${r.trackIndexes.join(', ')}], notes ${r.matched}/${r.notes} matched, `
          + `bends ${r.bendsBefore} -> ${r.bendsAfter}, ${r.changed} changed, ${r.unmatchedBends} bent notes unmatched`
          + (r.arrangementHash ? `, arrangement ${r.arrangementHash.old} -> ${r.arrangementHash.new}` : ''));
        for (const line of r.lines) console.log(`          ${line}`);
      }
      if (options.aliases && !options.dryRun && !result.unchanged && result.hashes.old !== result.hashes.new) {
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
