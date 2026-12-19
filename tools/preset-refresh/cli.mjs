#!/usr/bin/env node
/**
 * Brings the template presets of existing .sngzip songs up to the current templates (game T-162, owner Q27b).
 *
 *   node tools/preset-refresh/cli.mjs <song.sngzip | folder> [...] [--adopt] [--backup <dir>] [--aliases <file>] [--dry-run]
 *
 * A preset made from a template (src/tones/templates.js) carries `template`, `templateVersion`, `templatePedals`
 * and `templateHash` (hash of its code when written). When TEMPLATES_VERSION is higher than the preset's version and
 * the code is unedited (hash still matches), `code` is rebuilt from the current template (+ the same pedals) and the
 * version / hash are updated. Edited presets are left alone (reported).
 *
 * --adopt: presets without a template link whose code is exactly a current template (+ pedals named after " + " in
 * the preset name) get the link, so songs imported before the link existed join later refreshes.
 *
 * Only manifest.json changes: notes{i}.json and so the arrangement hashes (profile stats, preset overrides) stay. The
 * song hash (MD5 of the file) changes: with --aliases (the game's Mods/song-hash-aliases.json) old -> new is added;
 * with --backup the original is copied there first.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { TEMPLATES_VERSION, buildTemplateCode, resolveTemplate, templateCodeHash, templatePresetName } from '../../src/tones/templates.js';

const TEMPLATE_KEYS = ['clean', 'cleanNeck', 'drive', 'distortion', 'fuzz', 'acoustic', 'ambient', 'tremolo', 'lead', 'bass', 'bassPick', 'bassDrive'];
const PEDAL_LABELS = ['Octave', 'Phaser', 'Flanger', 'Chorus', 'Tremolo', 'Delay'];
const ALIASES_NOTE = 'Old song hash (MD5 of the .sngzip) -> new one after a tool rewrote the file '
  + '(tools/stem-converter, music-editor/tools/sheet-render, music-editor/tools/bend-refresh, '
  + 'music-editor/tools/preset-refresh, music-editor/tools/psarc-tone-refresh). Read by USongLibrarySubsystem::ResolveSongHash.';

const md5 = (bytes) => crypto.createHash('md5').update(bytes).digest('hex');

function parseArgs(argv) {
  const options = { inputs: [], adopt: false, backup: null, aliases: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--adopt') options.adopt = true;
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

/** Template + pedals whose code is exactly `code` (pedals read from the preset name), or null. */
function findTemplate(preset) {
  const parts = String(preset.name ?? '').split(' + ').map((s) => s.trim());
  const pedals = parts.slice(1).filter((label) => PEDAL_LABELS.includes(label));
  for (const key of TEMPLATE_KEYS) {
    if (buildTemplateCode(key, pedals) === preset.code) return { key, pedals };
  }
  return null;
}

async function processSong(filePath, options) {
  const original = await fsp.readFile(filePath);
  const zip = await JSZip.loadAsync(original);
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) return { skipped: 'no manifest.json' };
  const manifestText = await manifestFile.async('string');
  const manifest = JSON.parse(manifestText);
  const report = { refreshed: 0, adopted: 0, edited: 0 };

  for (const instrument of manifest.instruments ?? []) {
    for (const preset of instrument.presets ?? []) {
      if (!preset || typeof preset !== 'object') continue;
      if (!preset.template) {
        const found = options.adopt ? findTemplate(preset) : null;
        if (found) {
          preset.template = found.key;
          preset.templateVersion = TEMPLATES_VERSION;
          preset.templatePedals = found.pedals;
          preset.templateHash = templateCodeHash(preset.code);
          report.adopted++;
        }
        continue;
      }
      if (Number(preset.templateVersion) >= TEMPLATES_VERSION) continue;
      if (templateCodeHash(preset.code) !== preset.templateHash) {
        report.edited++;
        continue;
      }
      const oldPedals = Array.isArray(preset.templatePedals) ? preset.templatePedals : [];
      // Same template choice as a fresh import (clean + Tremolo pedal -> the Tremolo template)
      const { key, pedalLabels: pedals } = resolveTemplate(preset.template, oldPedals);
      const code = buildTemplateCode(key, pedals);
      if (!code) continue;
      if (preset.name === templatePresetName(preset.template, oldPedals) || !preset.name) {
        preset.name = templatePresetName(key, pedals);
      }
      preset.template = key;
      preset.templatePedals = pedals;
      preset.code = code;
      preset.templateVersion = TEMPLATES_VERSION;
      preset.templateHash = templateCodeHash(code);
      report.refreshed++;
    }
  }

  if (report.refreshed + report.adopted === 0) return { ...report, unchanged: true };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const hashes = { old: md5(original), new: md5(bytes) };
  if (!options.dryRun) {
    if (options.backup) {
      await fsp.mkdir(options.backup, { recursive: true });
      await fsp.copyFile(filePath, path.join(options.backup, path.basename(filePath)));
    }
    await fsp.writeFile(filePath, bytes);
  }
  return { ...report, hashes };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || !options.inputs.length) {
    console.log('Usage: node tools/preset-refresh/cli.mjs <song.sngzip | folder> [...] [--adopt] [--backup <dir>] [--aliases <file>] [--dry-run]');
    process.exit(options.help ? 0 : 1);
  }
  let aliases = {};
  if (options.aliases && fs.existsSync(options.aliases)) {
    aliases = JSON.parse(fs.readFileSync(options.aliases, 'utf8')).aliases || {};
  }
  const totals = { songs: 0, changed: 0, refreshed: 0, adopted: 0, edited: 0 };
  for (const song of collectSongs(options.inputs)) {
    totals.songs++;
    const result = await processSong(song, options);
    if (result.skipped) {
      console.log(`skip     ${path.basename(song)}: ${result.skipped}`);
      continue;
    }
    totals.refreshed += result.refreshed;
    totals.adopted += result.adopted;
    totals.edited += result.edited;
    if (result.unchanged) {
      if (result.edited) console.log(`kept     ${path.basename(song)}: ${result.edited} edited template preset(s)`);
      continue;
    }
    totals.changed++;
    console.log(`${options.dryRun ? 'would    ' : 'updated  '}${path.basename(song)}: ${result.refreshed} refreshed, ${result.adopted} adopted, ${result.edited} edited kept`);
    if (options.aliases && !options.dryRun && result.hashes.old !== result.hashes.new) {
      aliases[result.hashes.old] = result.hashes.new;
      fs.writeFileSync(options.aliases, JSON.stringify({ note: ALIASES_NOTE, aliases }, null, 2));
    }
  }
  console.log(`${totals.songs} song(s), ${totals.changed} changed: ${totals.refreshed} preset(s) refreshed, ${totals.adopted} adopted, ${totals.edited} edited kept (templates v${TEMPLATES_VERSION})`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
