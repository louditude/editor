/**
 * The Light (web) editor must carry no PSARC / SNG code: it is public on editor.louditude.com, and the
 * archive keys of those importers must never be served from there (game ADR 0114). The Full-only imports
 * are left out at build time (`process.env.VUE_APP_EDITION === "full"` branches, vue.config.cjs names the
 * edition); this check proves it on the built files.
 *
 * It reads every 16+ byte `new Uint8Array([...])` literal of the importers' sources (no key is copied here)
 * and fails when a built file holds the first bytes of one, as minified decimals or as hex.
 *
 *   node scripts/check-light-bundle.mjs [dir]     (default .pack/light; exit code 1 on a hit)
 * `publish:editor` runs it right after the Light build.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY_SOURCES = ['src/psarc/psarc.js', 'src/sng/sng-decrypt.js'];
const PREFIX_BYTES = 8;

/** First bytes of every key-sized byte array literal in the importers, as minified decimals and as hex. */
function keyPatterns() {
  const patterns = [];
  for (const file of KEY_SOURCES) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const match of text.matchAll(/new Uint8Array\(\[([^\]]+)\]\)/g)) {
      const bytes = match[1].split(',').map((s) => s.trim()).filter(Boolean).map(Number);
      if (bytes.length < 16 || bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) continue;
      const head = bytes.slice(0, PREFIX_BYTES);
      patterns.push({ file, decimal: head.join(','), hex: head.map((b) => b.toString(16).padStart(2, '0')).join('') });
    }
  }
  if (!patterns.length) throw new Error(`no key arrays found in ${KEY_SOURCES.join(', ')}: update scripts/check-light-bundle.mjs`);
  return patterns;
}

function* filesUnder(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* filesUnder(full);
    else yield full;
  }
}

/** Built files of `dir` that hold an importer key; [] when the build is clean. */
export function findArchiveKeys(dir) {
  if (!fs.existsSync(dir)) throw new Error(`${dir} does not exist`);
  const patterns = keyPatterns();
  const hits = [];
  for (const file of filesUnder(dir)) {
    const text = fs.readFileSync(file, 'latin1');
    const lower = text.toLowerCase();
    for (const p of patterns) {
      if (text.includes(p.decimal) || lower.includes(p.hex)) hits.push(`${path.relative(dir, file)} (a key of ${p.file})`);
    }
  }
  return hits;
}

/** Throws when the Light build in `dir` carries an importer key. */
export function assertLightHasNoKeys(dir) {
  const hits = findArchiveKeys(dir);
  if (hits.length) {
    throw new Error(`the Light build carries PSARC / SNG code (game ADR 0114): ${hits.join('; ')}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(root, process.argv[2] || '.pack/light');
  try {
    assertLightHasNoKeys(dir);
    console.log(`OK: no PSARC / SNG keys in ${dir}`);
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exit(1);
  }
}
