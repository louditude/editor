/**
 * Webpack plugin: writes third-party-notices.txt from the npm packages in the bundle, plus non-npm code the caller
 * declares. Fails the build when a package uses a licence outside the allowlist.
 */
import fs from 'node:fs';
import path from 'node:path';

const ASSET = 'third-party-notices.txt';

const ALLOWED = /^(MIT|MIT-0|ISC|0BSD|BSD-2-Clause|BSD-3-Clause|Apache-2\.0|Zlib|Unlicense|CC0-1\.0|OFL-1\.1|MPL-2\.0|LGPL-3\.0(-only|-or-later)?)$/;

export function isAllowed(expression) {
  return expression
    .replace(/[()]/g, ' ')
    .split(/\s+OR\s+/i)
    .some((option) => option.split(/\s+AND\s+/i).every((id) => ALLOWED.test(id.trim())));
}

function licenseOf(manifest) {
  const value = manifest.license || manifest.licenses;
  if (Array.isArray(value)) return value.map((item) => item.type || item).join(' OR ');
  return (value && value.type) || value || '';
}

function licenseText(dir) {
  return fs
    .readdirSync(dir)
    .filter((name) => /^(licen[sc]e|copying|notice)(\.|$)/i.test(name) && !/\.header$/i.test(name))
    .sort()
    .map((name) => fs.readFileSync(path.join(dir, name), 'utf8').trim())
    .join('\n\n');
}

function repositoryUrl(manifest) {
  const repository = manifest.repository;
  return (repository && repository.url) || repository || manifest.homepage || '';
}

function packageDir(file) {
  const match = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)/.exec(file);
  return match ? match[1] : null;
}

function bundledPackages(compilation) {
  const dirs = new Set();
  const visit = (module) => {
    if (module.modules) module.modules.forEach(visit);
    const file = module.nameForCondition && module.nameForCondition();
    const dir = file && packageDir(file);
    if (dir) dirs.add(dir);
  };
  for (const module of compilation.modules) {
    if (compilation.chunkGraph.getNumberOfModuleChunks(module) > 0) visit(module);
  }
  return [...dirs];
}

const rule = '='.repeat(100);

function section({ name, version, license, url, usage, text }) {
  const lines = [rule, version ? `${name} ${version}` : name, `Licence: ${license}`];
  if (url) lines.push(`Source: ${url}`);
  if (usage) lines.push(`Used in: ${usage}`);
  return `${lines.join('\n')}\n\n${text ? `${text.trim()}\n` : ''}`;
}

const DEFAULT_HEADER = `Third-party notices\n\nThis script uses the packages and code below.\n`;

/**
 * @param {object} [options]
 * @param {string} [options.header]
 * @param {Array<{ name: string, license: string, url: string, usage: string, text: () => string }>} [options.others] -
 *   code in the script that is not from npm
 */
export class ThirdPartyNoticesPlugin {
  constructor({ header = DEFAULT_HEADER, others = [] } = {}) {
    this.header = header;
    this.others = others;
  }

  apply(compiler) {
    const { Compilation, WebpackError, sources } = compiler.webpack;
    compiler.hooks.thisCompilation.tap('ThirdPartyNoticesPlugin', (compilation) => {
      compilation.hooks.processAssets.tap(
        { name: 'ThirdPartyNoticesPlugin', stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
        () => {
          const packages = new Map();
          const refused = [];
          for (const dir of bundledPackages(compilation)) {
            const manifestPath = path.join(dir, 'package.json');
            if (!fs.existsSync(manifestPath)) continue;
            const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            const license = licenseOf(manifest);
            if (!isAllowed(license)) refused.push(`${manifest.name}: ${license || 'no licence'}`);
            packages.set(`${manifest.name}@${manifest.version}`, {
              name: manifest.name,
              version: manifest.version,
              license,
              url: repositoryUrl(manifest),
              text: licenseText(dir),
            });
          }
          if (refused.length) {
            compilation.errors.push(new WebpackError(`Licences not allowed in a build:\n${refused.join('\n')}`));
          }

          const npm = [...packages.keys()].sort().map((key) => section(packages.get(key)));
          const local = this.others.map((entry) => section({ ...entry, text: entry.text() }));
          const text = `${this.header}\n${[...npm, ...local].join('\n')}`;
          compilation.emitAsset(ASSET, new sources.RawSource(text));
        },
      );
    });
  }
}
