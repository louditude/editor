/**
 * Stages the app pack in .pack/app-pack from the Full build in dist/ (run `npm run build:full`
 * first; `npm run pack:stage` does both). The installers ship it as `resources/app-pack`, and
 * scripts/publish-editor.mjs uploads it. Checks: dist/ is a Full build, the lock files are LF
 * (the stem engine hashes their bytes: other line endings would reinstall every user's engine),
 * the node-side modules import from a copy outside the repo (no stray node_modules), and the pack
 * knows no other product's files (check-bundle.mjs).
 *
 *   node scripts/make-pack.mjs        version: EDITOR_VERSION or package.json
 *
 * Docs: docs/architecture/updates.md.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { assertClean } from './check-bundle.mjs';
import { NODE_ENTRIES, packSourceFiles, root } from './pack-files.mjs';

export const packDir = path.join(root, '.pack', 'app-pack');

/** Every file of a staged pack except pack.json: `[{ path, size, sha256 }]`, sorted by path. */
export function listPack(dir) {
  const files = [];
  const walk = (sub) => {
    for (const entry of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
      const rel = sub ? `${sub}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(rel);
      else if (rel !== 'pack.json') {
        const data = fs.readFileSync(path.join(dir, rel));
        files.push({ path: rel, size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') });
      }
    }
  };
  walk('');
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

function fail(message) {
  console.error(`make-pack: ${message}`);
  process.exit(1);
}

export function makePack(version) {
  const index = path.join(root, 'dist', 'index.html');
  if (!fs.existsSync(index)) fail('no dist/: run npm run build:full first');
  // Full = relative asset paths (`js/app.<hash>.js`); Light uses `/js/…`.
  if (!/src="js\/app[.\w]*\.js"/.test(fs.readFileSync(index, 'utf8'))) fail('dist/ is not a Full build (npm run build:full)');

  const sources = packSourceFiles();
  for (const file of sources.filter((f) => f.startsWith('demucs-sidecar/locks/'))) {
    if (fs.readFileSync(path.join(root, file)).includes(13)) fail(`${file} has CRLF line endings (see .gitattributes)`);
  }

  fs.rmSync(packDir, { recursive: true, force: true });
  fs.mkdirSync(packDir, { recursive: true });
  fs.cpSync(path.join(root, 'dist'), path.join(packDir, 'dist'), { recursive: true });
  for (const file of sources) {
    const dest = path.join(packDir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, file), dest);
  }
  fs.writeFileSync(
    path.join(packDir, 'package.json'),
    `${JSON.stringify({ name: 'louditude-editor-pack', private: true, version, type: 'module' }, null, 2)}\n`,
  );

  try {
    assertClean(packDir);
  } catch (error) {
    fail(error.message);
  }

  // The node-side modules must load from the pack alone, as they will from userData.
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'louditude-pack-check-'));
  try {
    fs.cpSync(packDir, probe, { recursive: true });
    const urls = NODE_ENTRIES.map((file) => pathToFileURL(path.join(probe, file)).href);
    execFileSync(process.execPath, ['--input-type=module', '-e', `for (const url of ${JSON.stringify(urls)}) await import(url);`], {
      cwd: probe,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, NODE_PATH: '' },
    });
  } catch {
    fail('a node-side module does not load from the pack alone (missing file or npm package, see scripts/pack-files.mjs)');
  } finally {
    fs.rmSync(probe, { recursive: true, force: true });
  }

  const files = listPack(packDir);
  const bytes = files.reduce((sum, f) => sum + f.size, 0);
  console.log(`make-pack: ${version}, ${files.length} files, ${(bytes / 1048576).toFixed(1)} MB in ${path.relative(root, packDir)}`);
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = process.env.EDITOR_VERSION || JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  makePack(version);
}
