/**
 * The app pack's file list: what the Full edition needs at run time besides the shell.
 *
 * The pack mirrors the repo layout (`dist/`, `electron/`, the node-side `src/` files, the
 * sidecar's Python code), so every `__dirname` path in
 * `electron/*.cjs` works the same in dev, in the built-in pack and in a downloaded one.
 * The node-side `src/` files are found by following imports from what the main process loads
 * (`NODE_ENTRIES`). They use no npm package: the pack carries none, so a new one fails here instead
 * of on a friend's computer. Docs: docs/architecture/updates.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** ES modules the main process imports (electron/link-audio.cjs, electron/stem-engine-ipc.cjs). */
export const NODE_ENTRIES = ['src/audioTools/audioTools.js', 'src/stemEngine/engine.js'];

const SIDECAR = [
  { dir: 'demucs-sidecar/demucs_sidecar', match: (name) => name.endsWith('.py') },
  { dir: 'demucs-sidecar/locks', match: (name) => name.endsWith('.txt') },
  { dir: 'demucs-sidecar', match: (name) => name === 'THIRD_PARTY_NOTICES.md' },
];

const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));

/** Module specifiers in a JS file: static imports / re-exports and literal dynamic imports. */
function specifiers(code) {
  const found = new Set();
  const patterns = [
    /^\s*import\s+(?:[\w*{}\s,$]+\s+from\s+)?['"]([^'"]+)['"]/gm,
    /^\s*export\s+(?:\*|\{[^}]*\})(?:\s+as\s+\w+)?\s+from\s+['"]([^'"]+)['"]/gm,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) found.add(match[1]);
  }
  return [...found];
}

/**
 * Every file of the pack except `dist/` (built separately) and the stub package.json, as
 * repo-relative paths with forward slashes.
 */
export function packSourceFiles() {
  const files = new Set();
  const add = (abs) => files.add(path.relative(root, abs).split(path.sep).join('/'));

  for (const name of fs.readdirSync(path.join(root, 'electron'))) {
    if (name.endsWith('.cjs')) add(path.join(root, 'electron', name));
  }

  const queue = NODE_ENTRIES.map((file) => path.join(root, file));
  const seen = new Set();
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!fs.existsSync(file)) throw new Error(`pack: missing ${path.relative(root, file)}`);
    add(file);
    if (!/\.(m?js|cjs)$/.test(file)) continue;
    for (const specifier of specifiers(fs.readFileSync(file, 'utf8'))) {
      if (builtins.has(specifier)) continue;
      if (!specifier.startsWith('.')) throw new Error(`pack: ${path.relative(root, file)} imports the npm package "${specifier}", and the pack carries none`);
      queue.push(path.resolve(path.dirname(file), specifier));
    }
  }

  for (const { dir, match } of SIDECAR) {
    for (const name of fs.readdirSync(path.join(root, dir))) {
      if (match(name)) add(path.join(root, dir, name));
    }
  }
  return [...files].sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const file of packSourceFiles()) console.log(file);
}
