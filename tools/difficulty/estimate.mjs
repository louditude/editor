#!/usr/bin/env node
/**
 * Prints the automatic difficulty of every arrangement in .sngzip packages.
 *
 *   node tools/difficulty/estimate.mjs <file.sngzip | folder> [...] [--json] [--features]
 *
 * Read-only: packages are never modified. `stored` is the manifest's current `difficulty`.
 */
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

import { estimateDifficulty, hasDifficultyModel, kindForInstrumentType, DIFFICULTY_LEVEL_NAMES } from '../../src/services/difficulty/DifficultyEstimator.js';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const withFeatures = args.includes('--features');
const inputs = args.filter((a) => !a.startsWith('--'));
if (!inputs.length) {
  console.log('Usage: node tools/difficulty/estimate.mjs <file.sngzip | folder> [...] [--json] [--features]');
  process.exit(1);
}

const files = inputs.flatMap((p) =>
  fs.statSync(p).isDirectory()
    ? fs.readdirSync(p).filter((f) => f.toLowerCase().endsWith('.sngzip')).map((f) => path.join(p, f))
    : [p]
);

const findEntry = (zip, name) => Object.values(zip.files).find((e) => e.name.toLowerCase() === name.toLowerCase());
const results = [];
for (const file of files) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const manifestEntry = findEntry(zip, 'manifest.json');
  if (!manifestEntry) continue;
  const manifest = JSON.parse(await manifestEntry.async('string'));
  const beats = manifest._beats ?? [];
  for (const [i, inst] of (manifest.instruments ?? []).entries()) {
    const notesEntry = findEntry(zip, `notes${i}.json`);
    if (!notesEntry) continue;
    const notes = JSON.parse(await notesEntry.async('string')).notes ?? [];
    const kind = kindForInstrumentType(inst.type);
    const est = hasDifficultyModel(kind) ? estimateDifficulty({ notes, beats, kind }) : null;
    results.push({ file: path.basename(file), arrangement: inst.name, kind, stored: inst.difficulty ?? null, estimate: est });
  }
}

if (asJson) {
  console.log(JSON.stringify(results.map((r) => ({ ...r, estimate: r.estimate && (withFeatures ? r.estimate : { ...r.estimate, features: undefined }) })), null, 2));
} else {
  for (const r of results) {
    const e = r.estimate;
    const name = `${r.file.replace(/\.sngzip$/i, '')} | ${r.arrangement} (${r.kind})`;
    if (!e) {
      console.log(`${name}: too few notes`);
      continue;
    }
    const stored = r.stored == null ? '-' : DIFFICULTY_LEVEL_NAMES[r.stored] ?? r.stored;
    console.log(`${name}: ${e.levelName} (${e.level}), score ${e.score}  [stored: ${stored}]`);
    console.log(`    ${e.dimensions.map((d) => `${d.name} ${d.level}/4`).join(' · ')}`);
    console.log(`    top: ${e.reasons.map((x) => `${x.feature} ${x.contribution >= 0 ? '+' : ''}${x.contribution.toFixed(3)}`).join(', ')}`);
    if (withFeatures) console.log(`    ${JSON.stringify(e.features)}`);
  }
}
