/**
 * Builds a Louditude Song Editor importer: webpack bundle → signed .ltimporter package.
 * Standalone — does not need the editor source tree.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import TerserPlugin from 'terser-webpack-plugin';
import webpack from 'webpack';
import { PACKAGE_EXTENSION, REPOSITORY_FILE } from './format.mjs';
import { ThirdPartyNoticesPlugin } from './notices.mjs';
import { makeKeyPair, packImporter } from './pack.mjs';

/**
 * Reads an importer's locale files: `<folder>/locales/<language>.json`.
 * Returns `{ <language>: { <flat.key>: <text> } }`.
 */
export function readTexts(folder) {
  const localesDir = path.join(folder, 'locales');
  if (!fs.existsSync(localesDir)) return {};
  const texts = {};
  for (const file of fs.readdirSync(localesDir).filter((f) => f.endsWith('.json') && f !== 'context.json')) {
    const language = file.replace(/\.json$/, '');
    const flat = {};
    const add = (prefix, messages) => Object.entries(messages).forEach(([key, text]) => {
      if (typeof text === 'object' && text !== null) add(`${prefix}${key}.`, text);
      else flat[`${prefix}${key}`] = text;
    });
    add('', JSON.parse(fs.readFileSync(path.join(localesDir, file), 'utf8')));
    texts[language] = flat;
  }
  return texts;
}

function alphaTabCoreAlias(entry) {
  try {
    const require = createRequire(pathToFileURL(entry));
    const resolved = require.resolve('@coderline/alphatab');
    const core = path.join(path.dirname(resolved), 'alphaTab.core.mjs');
    if (fs.existsSync(core)) return { '@coderline/alphatab$': core };
  } catch { /* alphaTab is optional */ }
  return {};
}

function bundle({ entry, outDir, filename, define, others }) {
  const compiler = webpack({
    mode: 'production',
    target: 'webworker',
    entry,
    output: { path: outDir, filename },
    resolve: {
      fallback: { crypto: false },
      alias: alphaTabCoreAlias(entry),
    },
    module: {
      rules: [{ test: /\.js$/, resolve: { fullySpecified: false } }],
      parser: { javascript: { dynamicImportMode: 'eager' } },
    },
    plugins: [
      new webpack.DefinePlugin({
        ...Object.fromEntries(Object.entries(define).map(([name, value]) => [name, JSON.stringify(value)])),
        'import.meta.url': '""',
      }),
      new ThirdPartyNoticesPlugin({ others }),
    ],
    optimization: { splitChunks: false, runtimeChunk: false, minimizer: [new TerserPlugin({ extractComments: false, terserOptions: { compress: { passes: 2 } } })] },
    performance: false,
  });
  return new Promise((resolve, reject) => compiler.run((error, stats) => {
    compiler.close(() => {
      if (error || stats.hasErrors()) { reject(error ?? new Error(stats.toString('errors-only'))); return; }
      const scripts = Object.keys(stats.compilation.assets).filter((name) => /\.m?js$/.test(name));
      if (scripts.length !== 1) { reject(new Error(`expected one script, got: ${scripts.join(', ')}`)); return; }
      const code = fs.readFileSync(path.join(outDir, scripts[0]), 'utf8');
      if (/file:\/\/\//.test(code)) { reject(new Error('the bundle leaks a local path (file:///)')); return; }
      resolve();
    });
  }));
}

/**
 * Builds, signs and packages an importer.
 *
 * @param {object} params
 * @param {string} params.folder - the importer's source: manifest.json, its script, README.md, LICENSE
 * @param {(build: { release: boolean }) => object} params.define - webpack DefinePlugin constants
 * @param {string[]} [params.updates] - https URLs for the update check (written into the manifest)
 * @param {string} [params.outDir] - where the package lands (default: .pack/ next to the folder)
 * @param {string} [params.privateKey] - PEM signing key; without one a throwaway key is used
 * @param {Array<{ name: string, license: string, url: string, usage: string, text: () => string }>} [params.others] -
 *   non-npm code bundled in the script, for the third-party notices
 * @returns {Promise<{ manifest: object, code: string, packageFile: string }>}
 */
export async function buildImporter({ folder, define, updates = [], outDir, privateKey, others = [] }) {
  const source = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
  source.updates = updates;
  const { main, ...manifest } = source;
  outDir ??= path.join(folder, '.pack');
  if (fs.existsSync(outDir)) {
    for (const entry of fs.readdirSync(outDir).filter((e) => e !== '.git')) fs.rmSync(path.join(outDir, entry), { recursive: true, force: true });
  } else {
    fs.mkdirSync(outDir, { recursive: true });
  }
  await bundle({ entry: path.join(folder, main), outDir, filename: main, define: define({ release: Boolean(privateKey) }), others });
  for (const name of ['README.md', 'LICENSE'].filter((file) => fs.existsSync(path.join(folder, file)))) {
    fs.copyFileSync(path.join(folder, name), path.join(outDir, name));
  }
  const code = fs.readFileSync(path.join(outDir, main), 'utf8');
  const name = `${manifest.id}${PACKAGE_EXTENSION}`;
  const packageFile = path.join(outDir, name);
  fs.writeFileSync(packageFile, packImporter({ manifest, code, privateKey: privateKey ?? makeKeyPair().privateKey }));
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(source, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, REPOSITORY_FILE), `${JSON.stringify({ id: manifest.id, version: manifest.version, package: name }, null, 2)}\n`);
  return { manifest, code, packageFile };
}

/** CLI helper: `node <build script> [--key <key file>] [--out <folder>]` */
export async function runBuild(scriptUrl, build) {
  if (scriptUrl !== pathToFileURL(process.argv[1] || '').href) return;
  const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
  const key = option('--key');
  const out = option('--out');
  const { packageFile, manifest } = await build({
    ...(out && { outDir: path.resolve(out) }),
    ...(key && { privateKey: fs.readFileSync(key, 'utf8') }),
  });
  console.log(`${packageFile}\n${manifest.version}, ${(fs.statSync(packageFile).size / 1024).toFixed(0)} KB${key ? '' : ', signed with a throwaway key'}`);
}
