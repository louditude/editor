#!/usr/bin/env node
/**
 * Gives the keys parts of existing .sngzip songs their hands from the song's own score file (game T-303, ADR 0080).
 *
 *   node tools/hands-refresh/cli.mjs <song.sngzip | folder> [...] [--copy "<suffix>"] [--backup <dir>] [--aliases <file>] [--dry-run]
 *
 * For every Piano part: extracts the notes of its score tracks again with the current ScoreDataExtractor (a two-staff
 * track gives each note its staff's hand) and, for parts merged from several tracks, assigns the tracks' hands by their
 * names, else by pitch (assignTrackHands, as the import does). The hand is copied onto the notes of notes{i}.json
 * (`notes` and `notesOriginal`) at the same score time (`originalTime`, ±1 ms) and pitch; a note left without one
 * takes it by pitch (finalizeHands). The manifest part gets `hands: true` when both hands came out. Nothing else changes.
 *
 * notes{i}.json changes, so the arrangement hash changes (its history starts again) and the song hash changes:
 * --aliases adds old -> new to the game's Mods/song-hash-aliases.json. --copy writes "<name> (<suffix>).sngzip" next to
 * the song with "(<suffix>)" added to its title, and leaves the song itself alone (a test copy).
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { loadScoreHeadless } from '../../src/songsterr/convert.js';
import { ScoreDataExtractor } from '../../src/services/ScoreDataExtractor.js';
import { INSTRUMENT_TYPE } from '../../src/constants/instrumentTypes.js';
import { assignTrackHands, countHands, finalizeHands, hasBothHands } from '../../src/services/pianoPart/hands.js';
import { partScoreFileName } from '../../src/utils/scoreFiles.js';

const ALIASES_NOTE = 'Old song hash (MD5 of the .sngzip) -> new one after a tool rewrote the file '
  + '(tools/stem-converter, music-editor/tools/sheet-render, music-editor/tools/bend-refresh, music-editor/tools/hands-refresh). '
  + 'Read by USongLibrarySubsystem::ResolveSongHash.';

function parseArgs(argv) {
  const options = { inputs: [], copy: null, backup: null, aliases: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--copy') options.copy = argv[++i];
    else if (arg === '--backup') options.backup = argv[++i];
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
    if (fs.statSync(input).isDirectory()) {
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
const noteKey = (ms, midi) => `${ms}:${midi}`;

/** Runs fn with console.log / console.warn muted (the extractor is chatty). */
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

/** Hand of every note of the score tracks, by score time (ms) + MIDI pitch. */
function extractHands(score, tickCache, trackIndexes, extractor) {
  const tracks = trackIndexes.map((index) => score.tracks?.[index]).filter(Boolean);
  const perTrack = tracks.map((track) => quietly(() => extractor.extractNotes(track, score, tickCache, extractor.extractTuning(track), null)));
  assignTrackHands(perTrack, tracks.map((track) => track.name));
  const hands = new Map();
  for (const groups of perTrack) {
    for (const group of groups) {
      for (const note of group.g || []) {
        if (note.hand) hands.set(noteKey(Math.round(Number(note.originalTime ?? group.time) * 1000), note.midi), note.hand);
      }
    }
  }
  return { hands, trackNames: tracks.map((track) => track.name) };
}

function findHand(hands, note, groupTime) {
  const time = Number.isFinite(Number(note.originalTime)) ? Number(note.originalTime) : Number(groupTime);
  const ms = Math.round(time * 1000);
  return hands.get(noteKey(ms, note.midi)) ?? hands.get(noteKey(ms - 1, note.midi)) ?? hands.get(noteKey(ms + 1, note.midi)) ?? null;
}

async function refreshSong(filePath, options, extractor) {
  const original = await fsp.readFile(filePath);
  const zip = await JSZip.loadAsync(original);
  const manifestText = await zip.file('manifest.json').async('string');
  const manifest = JSON.parse(manifestText);
  const entryNames = Object.keys(zip.files);
  // Each part's own score file (absent `scoreFile` = `scoreFileName`, game T-363), each file loaded once.
  const scores = new Map();
  const scoreOf = async (name) => {
    if (!scores.has(name)) {
      const scoreBytes = await zip.file(name).async('uint8array');
      scores.set(name, quietly(() => loadScoreHeadless(scoreBytes)));
    }
    return scores.get(name);
  };

  const reports = [];
  let changedAny = false;
  for (let i = 0; i < (manifest.instruments || []).length; i++) {
    const instrument = manifest.instruments[i];
    if (instrument.type !== INSTRUMENT_TYPE.PIANO) continue;
    const notesName = `notes${i}.json`;
    const notesFile = zip.file(notesName);
    if (!notesFile) continue;
    const report = { index: i, name: instrument.name, matched: 0, notes: 0 };
    reports.push(report);
    const notesText = await notesFile.async('string');
    const payload = JSON.parse(notesText);

    const trackIndexes = Array.isArray(instrument.scoreTracks) ? instrument.scoreTracks : [];
    const scoreName = partScoreFileName(manifest, instrument, entryNames);
    const loaded = scoreName ? await scoreOf(scoreName) : null;
    let hands = new Map();
    if (loaded && trackIndexes.length) {
      const extracted = extractHands(loaded.score, loaded.tickCache, trackIndexes, extractor);
      hands = extracted.hands;
      report.tracks = trackIndexes.map((index, k) => `${index} "${extracted.trackNames[k] ?? '?'}"`).join(', ');
    } else {
      report.tracks = scoreName ? 'no scoreTracks: by pitch' : 'no score: by pitch';
    }

    for (const [listName, groups] of [['notes', payload.notes], ['notesOriginal', payload.notesOriginal]]) {
      for (const group of groups || []) {
        for (const note of group.g || []) {
          delete note.hand;
          const hand = findHand(hands, note, group.originalTime ?? group.time);
          if (hand) note.hand = hand;
          if (listName === 'notes') {
            report.notes++;
            if (hand) report.matched++;
          }
        }
      }
      finalizeHands(groups || [], instrument.type);
    }
    report.counts = countHands(payload.notes);
    const both = hasBothHands(payload.notes);
    if (both) instrument.hands = true;
    else delete instrument.hands;
    report.hands = both;

    const notesBytes = JSON.stringify(payload, null, 2);
    if (notesBytes !== notesText) {
      report.arrangementHash = { old: md5(Buffer.from(notesText, 'utf8')), new: md5(Buffer.from(notesBytes, 'utf8')) };
      zip.file(notesName, notesBytes);
      changedAny = true;
    }
  }

  if (options.copy) {
    manifest.manifestMeta = manifest.manifestMeta || {};
    manifest.manifestMeta.title = `${manifest.manifestMeta.title || path.basename(filePath, '.sngzip')} (${options.copy})`;
  }
  const newManifestText = JSON.stringify(manifest, null, 2);
  if (newManifestText !== manifestText) {
    zip.file('manifest.json', newManifestText);
  }
  if (!changedAny && !options.copy) {
    return { reports, unchanged: true };
  }

  // Audio stays stored (the game streams it as is); everything else deflated.
  for (const name of Object.keys(zip.files)) {
    if (/^audio\d+\.(ogg|mp3)$/i.test(name)) zip.files[name].options.compression = 'STORE';
  }
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const target = options.copy
    ? path.join(path.dirname(filePath), `${path.basename(filePath, '.sngzip').replace(/ v\d+( \(\d+\))?$/, '')} (${options.copy}).sngzip`)
    : filePath;
  if (!options.dryRun) {
    if (options.backup && !options.copy) {
      await fsp.mkdir(options.backup, { recursive: true });
      await fsp.copyFile(filePath, path.join(options.backup, path.basename(filePath)));
    }
    await fsp.writeFile(target, bytes);
  }
  return { reports, hashes: { old: md5(original), new: md5(bytes) }, target };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || options.inputs.length === 0) {
    console.log('Usage: node tools/hands-refresh/cli.mjs <song.sngzip | folder> [...] [--copy "<suffix>"] [--backup <dir>] [--aliases <file>] [--dry-run]');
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
      const result = await refreshSong(filePath, options, extractor);
      if (result.reports.length === 0) {
        console.log(`SKIP  ${name}: no keys part`);
        continue;
      }
      console.log(result.unchanged
        ? `SAME  ${name}`
        : `${options.dryRun ? 'WOULD' : 'OK   '} ${name} -> ${path.basename(result.target)}: ${result.hashes.old} -> ${result.hashes.new}`);
      for (const r of result.reports) {
        console.log(`        #${r.index} ${r.name}: tracks [${r.tracks}], ${r.matched}/${r.notes} notes from the score, `
          + `right ${r.counts.right}, left ${r.counts.left}, hands ${r.hands ? 'yes' : 'no'}`
          + (r.arrangementHash ? `, arrangement ${r.arrangementHash.old} -> ${r.arrangementHash.new}` : ''));
      }
      if (options.aliases && !options.dryRun && !options.copy && !result.unchanged && result.hashes.old !== result.hashes.new) {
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
