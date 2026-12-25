/**
 * Builds an importer that uses the editor's own modules: one script, its package and the repository file
 * (docs/architecture/importers.md). An importer written as a single file needs only pack.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import TerserPlugin from 'terser-webpack-plugin';
import webpack from 'webpack';
import notices from '../../scripts/third-party-notices.cjs';
import { PACKAGE_EXTENSION, REPOSITORY_FILE } from '../../src/importers/packageFormat.js';
import { makeKeyPair, packImporter } from './pack.mjs';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The messages an importer shows, by language and full key: `TEXTS[language]["common.next"]`. Its own ones are in
 * `<folder>/locales/<language>.json` (context.json there: notes for translators).
 *
 * @param {string} folder - the importer's sources
 * @param {(read: (namespace: string) => object) => object} pick - what it shows of the editor's own messages, nested as in src/locales
 */
export function readTexts(folder, pick) {
  const editor = path.join(root, 'src/locales');
  const texts = {};
  for (const language of fs.readdirSync(editor)) {
    if (language === 'context') continue;
    const flat = {};
    const add = (prefix, messages) => Object.entries(messages).forEach(([key, text]) => {
      if (typeof text === 'object') add(`${prefix}${key}.`, text);
      else flat[`${prefix}${key}`] = text;
    });
    add('', JSON.parse(fs.readFileSync(path.join(folder, 'locales', `${language}.json`), 'utf8')));
    add('', pick((namespace) => JSON.parse(fs.readFileSync(path.join(editor, language, `${namespace}.json`), 'utf8'))[namespace]));
    texts[language] = flat;
  }
  return texts;
}

/** Where our importers live (importers/home.json): each one's repository and the catalogue's folder, "" until it exists. */
export function homeOf(id) {
  const { repositories, catalogue } = JSON.parse(fs.readFileSync(path.join(root, 'importers/home.json'), 'utf8'));
  return {
    repository: repositories[id],
    catalogue: catalogue && new URL(`${id}.json`, catalogue).href,
  };
}

function bundle({ entry, outDir, filename, define, header, others }) {
  const compiler = webpack({
    mode: 'production',
    target: 'webworker',
    context: root,
    entry,
    output: { path: outDir, filename },
    resolve: {
      alias: {
        '@': path.join(root, 'src'),
        // Without its own page workers, which would be files of their own.
        '@coderline/alphatab$': path.join(root, 'node_modules/@coderline/alphatab/dist/alphaTab.core.mjs'),
      },
      fallback: { crypto: false },
    },
    module: {
      rules: [{ test: /\.js$/, resolve: { fullySpecified: false } }],
      // One script: `import()` has no second file to load.
      parser: { javascript: { dynamicImportMode: 'eager' } },
    },
    plugins: [
      new webpack.DefinePlugin({
        ...Object.fromEntries(Object.entries(define).map(([name, value]) => [name, JSON.stringify(value)])),
        // webpack would write the file's path on this computer into the published script.
        'import.meta.url': '""',
      }),
      new notices.ThirdPartyNoticesPlugin({ header, others }),
    ],
    // Licence notes of the packages stay in the script: there is no second file for them.
    optimization: { splitChunks: false, runtimeChunk: false, minimizer: [new TerserPlugin({ extractComments: false, terserOptions: { compress: { passes: 2 } } })] },
    performance: false,
  });
  return new Promise((resolve, reject) => compiler.run((error, stats) => {
    compiler.close(() => {
      if (error || stats.hasErrors()) {
        reject(error ?? new Error(stats.toString('errors-only')));
        return;
      }
      const scripts = Object.keys(stats.compilation.assets).filter((name) => /\.m?js$/.test(name));
      if (scripts.length === 1) resolve();
      else reject(new Error(`more than one script: ${scripts.join(', ')}`));
    });
  }));
}

/**
 * @param {object} params
 * @param {string} params.folder - the importer's sources: manifest.json, the script it names, README.md and LICENSE
 * @param {(build: { release: boolean }) => object} params.define - constants of the script (TEXTS, tables); `release`:
 *   the build has a key, so it is one for players
 * @param {Array<{ name: string, license: string, url: string, usage: string, text: () => string }>} [params.others] -
 *   code in the script that is not from npm, for third-party-notices.txt
 * @param {string} [params.outDir] - becomes the importer's repository: those files, the package, louditude-importer.json
 *   and third-party-notices.txt
 * @param {string} [params.privateKey] - for publishing: needs a repository in importers/home.json, because a copy
 *   without an update address gets no updates; without a key one is made for this run, for trying out
 * @returns {Promise<{ manifest: object, code: string, packageFile: string }>}
 */
export async function buildImporter({ folder, define, others = [], outDir = path.join(root, '.pack/importers', path.basename(folder)), privateKey }) {
  const source = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
  const home = homeOf(source.id);
  if (privateKey && !home.repository) throw new Error(`importers/home.json has no repository for ${source.id}`);
  if (privateKey && !home.catalogue) console.warn('importers/home.json has no catalogue: copies of this package lose their updates if the repository goes away');
  source.updates = [home.repository, home.catalogue].filter(Boolean);
  const { main, ...manifest } = source;
  // The folder can be the importer's repository itself (--out): everything goes but its history.
  const old = fs.existsSync(outDir) ? fs.readdirSync(outDir).filter((entry) => entry !== '.git') : [];
  for (const entry of old) fs.rmSync(path.join(outDir, entry), { recursive: true, force: true });
  await bundle({
    entry: path.join(folder, main), outDir, filename: main, define: define({ release: Boolean(privateKey) }), others,
    header: `${manifest.name}: third-party notices\n\nThe script ${main} in this repository contains the packages and code below.\n`,
  });
  for (const name of ['README.md', 'LICENSE'].filter((file) => fs.existsSync(path.join(folder, file)))) fs.copyFileSync(path.join(folder, name), path.join(outDir, name));
  const code = fs.readFileSync(path.join(outDir, main), 'utf8');
  if (code.includes('file:///') || code.includes(path.basename(path.dirname(root)))) throw new Error(`${main} names a folder of this computer`);
  const name = `${manifest.id}${PACKAGE_EXTENSION}`;
  const packageFile = path.join(outDir, name);
  fs.writeFileSync(packageFile, packImporter({ manifest, code, privateKey: privateKey ?? makeKeyPair().privateKey }));
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(source, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, REPOSITORY_FILE), `${JSON.stringify({ id: manifest.id, version: manifest.version, package: name }, null, 2)}\n`);
  return { manifest, code, packageFile };
}

/** `node <build script> [--key <key file>] [--out <folder>]`, when that script is the one Node was started with. */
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
