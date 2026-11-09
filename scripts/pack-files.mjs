/**
 * The app pack's file list: what the Full edition needs at run time besides the shell.
 *
 * The pack mirrors the repo layout (`dist/`, `electron/`, the node-side `src/` files, the
 * runtime npm packages, the sidecar's Python code), so every `__dirname` path in
 * `electron/*.cjs` works the same in dev, in the built-in pack and in a downloaded one.
 * The node-side `src/` files are found by following imports from what the main process loads
 * (`NODE_ENTRIES`); a bare import must be in `RUNTIME_PACKAGES`, so a new npm dependency of the
 * main process fails here instead of on a friend's computer. Docs: docs/architecture/updates.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** ES modules the main process imports (electron/songsterr-ipc.cjs, electron/stem-engine-ipc.cjs). */
export const NODE_ENTRIES = [
  'src/songsterr/client.js',
  'src/songsterr/convert.js',
  'src/songsterr/audio.js',
  'src/songsterr/album-lookup.js',
  'src/songsterr/tones.js',
  'src/songsterr/lyrics.js',
  'src/songsterr/barMerge.js',
  'src/stemEngine/engine.js',
];

/** npm packages the node-side code may import; their files are followed like ours. */
export const RUNTIME_PACKAGES = ['@coderline/alphatab'];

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

function packageRoot(name) {
  return path.join(root, 'node_modules', ...name.split('/'));
}

/** The file a bare import of a runtime package loads (its "exports" import condition). */
function resolvePackage(specifier) {
  const name = RUNTIME_PACKAGES.find((pkg) => specifier === pkg || specifier.startsWith(`${pkg}/`));
  if (!name) return null;
  const dir = packageRoot(name);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const sub = specifier === name ? '.' : `./${specifier.slice(name.length + 1)}`;
  const entry = manifest.exports?.[sub];
  const target = typeof entry === 'string' ? entry : entry?.import || entry?.default;
  if (!target) throw new Error(`pack: ${specifier} has no import entry in its package.json`);
  return { name, file: path.join(dir, target) };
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
      if (specifier.startsWith('.')) {
        queue.push(path.resolve(path.dirname(file), specifier));
        continue;
      }
      const resolved = resolvePackage(specifier);
      if (!resolved) {
        throw new Error(`pack: ${path.relative(root, file)} imports "${specifier}", which is not in RUNTIME_PACKAGES (scripts/pack-files.mjs)`);
      }
      add(path.join(packageRoot(resolved.name), 'package.json'));
      queue.push(resolved.file);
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
