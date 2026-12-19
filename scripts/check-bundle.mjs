/**
 * What the editor gives out, Light on editor.louditude.com and the Full app pack, knows no other product's files: it
 * carries no archive key and names none of the products in FOREIGN_NAMES (game ADR 0114, 0117, 0145). Reading such
 * files is the importers' work, and importers are published on their own.
 *
 * The check reads every 16+ byte `new Uint8Array([...])` literal of the CDLC importer's sources (no key is copied
 * here) and fails when a file holds the first bytes of one, as minified decimals or as hex. The names may not stand
 * anywhere, in any case: not in a text, not in a comment, not inside an identifier. "CDLC" is allowed.
 *
 *   node scripts/check-bundle.mjs [dir ...]     (default .pack/light and .pack/app-pack; exit code 1 on a hit)
 * `publish:editor` runs it on both; scripts/make-pack.mjs runs it on every app pack.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY_SOURCES = ['src/psarc/psarc.js', 'src/sng/sng-decrypt.js'];
const PREFIX_BYTES = 8;
export const FOREIGN_NAMES = ['Rocksmith', 'Songsterr', 'PSARC'];

/** First bytes of every key-sized byte array literal in the importer's sources, as minified decimals and as hex. */
function keyPatterns() {
  const patterns = [];
  for (const file of KEY_SOURCES) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const match of text.matchAll(/new Uint8Array\(\[([^\]]+)\]\)/g)) {
      const bytes = match[1].split(',').map((s) => s.trim()).filter(Boolean).map(Number);
      if (bytes.length < 16 || bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) continue;
      const head = bytes.slice(0, PREFIX_BYTES);
      patterns.push({ decimal: head.join(','), hex: head.map((b) => b.toString(16).padStart(2, '0')).join('') });
    }
  }
  if (!patterns.length) throw new Error(`no key arrays found in ${KEY_SOURCES.join(', ')}: update scripts/check-bundle.mjs`);
  return patterns;
}

/** What a build may not carry, one line each; [] when it is clean. */
export function findForeign(dir) {
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  if (!files.length) throw new Error(`${dir} is empty`);
  const keys = keyPatterns();
  const names = new RegExp(FOREIGN_NAMES.join('|'), 'gi');
  const hits = [];
  for (const entry of files) {
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    const name = path.relative(dir, file);
    const text = fs.readFileSync(file, 'latin1');
    const compact = text.toLowerCase();
    if (keys.some(({ decimal, hex }) => compact.includes(decimal) || compact.includes(hex))) hits.push(`${name}: an archive key`);
    if (name.match(names)) hits.push(`${name}: its name`);
    for (const match of text.matchAll(names)) {
      hits.push(`${name}: …${text.slice(Math.max(0, match.index - 40), match.index + match[0].length + 40).replace(/\s+/g, ' ')}…`);
    }
  }
  return hits;
}

/** Throws when the build in `dir` knows another product's files. */
export function assertClean(dir) {
  const hits = findForeign(dir);
  if (hits.length) throw new Error(`${dir} carries an archive key or names ${FOREIGN_NAMES.join(' / ')} (game ADR 0145), ${hits.length} time(s):\n  ${hits.slice(0, 12).join('\n  ')}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dirs = process.argv.length > 2 ? process.argv.slice(2).map((dir) => path.resolve(dir)) : ['light', 'app-pack'].map((name) => path.join(root, '.pack', name));
  for (const dir of dirs) {
    try {
      assertClean(dir);
      console.log(`OK: no archive keys and no ${FOREIGN_NAMES.join(' / ')} in ${dir}`);
    } catch (error) {
      console.error(`FAIL: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
