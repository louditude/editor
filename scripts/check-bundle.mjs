/**
 * What the editor gives out, Light on editor.louditude.com and the Full app pack, names none of the products in
 * FOREIGN_NAMES (game ADR 0114, 0117, 0145). The names may not stand anywhere, in any case: not in a text, not in
 * a comment, not inside an identifier. "CDLC" is allowed.
 *
 *   node scripts/check-bundle.mjs [dir ...]     (default .pack/light and .pack/app-pack; exit code 1 on a hit)
 * `publish:editor` runs it on both, `npm run pack:stage` on the app pack.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FOREIGN_NAMES = ['Rocksmith', 'Songsterr', 'PSARC'];

/** What a build may not carry, one line each; [] when it is clean. */
export function findForeign(dir) {
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  if (!files.length) throw new Error(`${dir} is empty`);
  const names = new RegExp(FOREIGN_NAMES.join('|'), 'gi');
  const hits = [];
  for (const entry of files) {
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    const name = path.relative(dir, file);
    if (name.match(names)) hits.push(`${name}: its name`);
    const text = fs.readFileSync(file, 'latin1');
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
