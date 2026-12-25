/**
 * The Louditude tree names no other product (game ADR 0114, 0117, 0145). This script scans every tracked and untracked
 * file for the words in FOREIGN_NAMES (case-insensitive). "CDLC" is allowed. Guard patterns (the check scripts
 * themselves, the open-source export's FORBIDDEN list) are allowed by SELF.
 *
 *   node scripts/check-source.mjs            exit code 1 on a hit; runs in CI and before a publish
 *   node scripts/check-source.mjs --verbose  prints every allowed file too
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FOREIGN = /Rocksmith|Songsterr|\bPSARC\b|\bWEM\b|\bSNG\b/gi;

const SELF = new Set([
  'scripts/check-source.mjs',
  'scripts/check-bundle.mjs',
  'scripts/export-open-source.mjs',
  'scripts/landing-page.mjs',
  'importers/catalogue/build.mjs',
  'tests/importer-feedpak.js',
  'docs/architecture/restructuring-plan.md',
]);

const SKIP_DIR = /^(node_modules|\.git|\.pack|\.cache|dist|examples|open-source|packages)\//;
const SKIP_EXT = /\.(png|jpg|jpeg|gif|ico|woff2?|ttf|eot|svg|mp3|ogg|wav|bin|sngzip|ltimporter|zip|gz|xz|tar|psarc|gp|gp5|gpx|exe|dll|so|dylib|wasm|pyc|psd|ai)$/i;

const verbose = process.argv.includes('--verbose');

const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
  .split('\n').filter(Boolean);

const hits = [];
let checked = 0;

for (const rel of tracked) {
  if (SKIP_DIR.test(rel)) continue;
  if (SKIP_EXT.test(rel)) continue;
  if (SELF.has(rel)) { if (verbose) console.log(`  SELF ${rel}`); continue; }

  const abs = path.join(root, rel);
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) continue;

  let text;
  try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
  checked++;

  const matches = [];
  for (const m of text.matchAll(FOREIGN)) {
    const ctx = text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, ' ').trim();
    matches.push(`  ${rel}: …${ctx}…`);
  }
  if (matches.length) hits.push(...matches);
}

if (hits.length) {
  console.error(`FAIL: ${hits.length} foreign reference(s) in ${checked} files:\n${hits.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(`OK: ${checked} files checked, no foreign references.`);
}
