/**
 * Webpack plugin: writes `third-party-notices.txt` into every production build (Light and Full)
 * from the npm packages that really ended up in the bundle, plus the code and fonts that do not
 * come through npm (`STATIC`). A package without a licence, or under one outside `ALLOWED`, fails
 * the build, so a new copyleft dependency cannot ship unnoticed.
 *
 * Docs: docs/reference/third-party-licences.md.
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const ASSET = 'third-party-notices.txt';
const SOURCE_URL = 'https://gitlab.com/louditude/editor';

/** Licences a bundled package may use. LGPL and MPL are fine for a published source tree. */
const ALLOWED = /^(MIT|MIT-0|ISC|0BSD|BSD-2-Clause|BSD-3-Clause|Apache-2\.0|Zlib|Unlicense|CC0-1\.0|OFL-1\.1|MPL-2\.0|LGPL-3\.0(-only|-or-later)?)$/;

const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function oflText() {
  const text = read('public/font/Bravura-OFL.txt');
  return text.slice(text.indexOf('-----'));
}

/**
 * Everything that is not an npm package in the bundle. `fullOnly`: code only the Full edition carries; the
 * Light build leaves it out, and so its notice (game ADR 0117: Light names no other product).
 */
const STATIC = [
  {
    name: 'RocksmithToTab',
    license: 'BSD-2-Clause',
    url: 'https://github.com/fholger/RocksmithToTab',
    usage: 'src/psarc/core/ is a JavaScript port of RocksmithToTabLib',
    fullOnly: true,
    text: () => read('third-party/RocksmithToTab-LICENSE.md'),
  },
  {
    name: 'ww2ogg',
    license: 'BSD-3-Clause',
    url: 'https://github.com/hcs64/ww2ogg',
    usage: 'src/wem/crc.js and public/codebooks/packed_codebooks_aoTuV_603.bin',
    text: () => read('third-party/ww2ogg-COPYING'),
  },
  {
    name: 'songsterr-downloader',
    license: 'MIT',
    url: 'https://github.com/Metaphysics0/songsterr-downloader',
    usage: 'src/songsterr/vendor/',
    fullOnly: true,
    text: () => read('src/songsterr/vendor/LICENSE'),
  },
  {
    name: 'LAME and libvorbis inside wasm-media-encoders',
    license: 'LGPL-2.0-or-later (LAME), BSD-3-Clause (libvorbis)',
    url: 'https://lame.sourceforge.io, https://xiph.org/vorbis/',
    usage: 'audio encoders compiled to WebAssembly by the npm package wasm-media-encoders',
    text: () => '',
  },
  {
    name: 'FFmpeg 7.1.2',
    license: 'LGPL-2.1-or-later',
    url: 'https://ffmpeg.org',
    usage: 'resources/ffmpeg of the desktop (Full) edition: a separate audio-only program. Source and build script: third-party/ffmpeg/ in the source code of this application',
    text: () => read('third-party/ffmpeg/COPYING.LGPLv2.1'),
  },
  {
    name: 'LAME 3.100',
    license: 'LGPL-2.0-or-later',
    url: 'https://lame.sourceforge.io',
    usage: 'the MP3 encoder inside that FFmpeg. Source: third-party/ffmpeg/ in the source code of this application',
    text: () => read('third-party/ffmpeg/LAME-COPYING'),
  },
  {
    name: 'Bravura',
    license: 'OFL-1.1',
    url: 'https://github.com/steinbergmedia/bravura',
    usage: 'public/font/',
    text: () => read('public/font/Bravura-OFL.txt'),
  },
  {
    name: 'Oswald',
    license: 'OFL-1.1',
    url: 'https://github.com/googlefonts/OswaldFont',
    usage: 'src/assets/fonts/',
    text: () => `Copyright 2016 The Oswald Project Authors (https://github.com/googlefonts/OswaldFont)\n\n${oflText()}`,
  },
  {
    name: 'Dela Gothic One',
    license: 'OFL-1.1',
    url: 'https://github.com/syakuzen/DelaGothic',
    usage: 'src/assets/fonts/',
    text: () => `Copyright 2020 The Dela Gothic Project Authors (https://github.com/syakuzen/DelaGothic)\n\n${oflText()}`,
  },
];

const HEADER = `Louditude Editor: third-party notices

Source code of this application, with build instructions: ${SOURCE_URL}

This application uses libraries under the GNU Lesser General Public License and the Mozilla Public
License. To run it with a modified library, change the library in package.json or node_modules and
rebuild with the commands in the repository's README. The full text of the GPL, which the LGPL
builds on, is at the end of this file.

The desktop (Full) edition also carries demucs-sidecar/THIRD_PARTY_NOTICES.md for its stem engine.
It downloads the stem separation models on first use. They are not part of this application and
are not under its licence: see that file for their terms. Electron's own notices are in the
LICENSES.chromium.html file of the installed application.
`;

const rule = '='.repeat(100);

/** The last `node_modules/<package>` folder of a file path, or null for our own files. */
function packageDir(file) {
  const match = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)/.exec(file);
  return match ? match[1] : null;
}

function licenseOf(manifest) {
  const value = manifest.license || manifest.licenses;
  if (Array.isArray(value)) return value.map((item) => item.type || item).join(' OR ');
  return (value && value.type) || value || '';
}

/** True when an SPDX expression can be met with `ALLOWED` licences: any side of OR, all of AND. */
function isAllowed(expression) {
  return expression
    .replace(/[()]/g, ' ')
    .split(/\s+OR\s+/i)
    .some((option) => option.split(/\s+AND\s+/i).every((id) => ALLOWED.test(id.trim())));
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

/** Package folders of the modules that are really in a chunk (a concatenated module holds many). */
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

function section({ name, version, license, url, usage, text }) {
  const lines = [rule, version ? `${name} ${version}` : name, `Licence: ${license}`];
  if (url) lines.push(`Source: ${url}`);
  if (usage) lines.push(`Used in: ${usage}`);
  return `${lines.join('\n')}\n\n${text ? `${text.trim()}\n` : ''}`;
}

class ThirdPartyNoticesPlugin {
  apply(compiler) {
    const { Compilation, WebpackError, sources } = compiler.webpack;
    compiler.hooks.thisCompilation.tap('ThirdPartyNoticesPlugin', (compilation) => {
      compilation.hooks.processAssets.tap(
        { name: 'ThirdPartyNoticesPlugin', stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
        () => {
          const packages = new Map();
          const refused = [];
          for (const dir of bundledPackages(compilation)) {
            const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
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
            compilation.errors.push(new WebpackError(`Licences not allowed in a build (scripts/third-party-notices.cjs):\n${refused.join('\n')}`));
          }

          const npm = [...packages.keys()].sort().map((key) => section(packages.get(key)));
          const full = process.env.VUE_APP_EDITION === 'full';
          const local = STATIC.filter((entry) => full || !entry.fullOnly).map((entry) => section({ ...entry, text: entry.text() }));
          const gpl = section({ name: 'GNU General Public License', license: 'GPL-3.0 (text only)', text: read('third-party/GPL-3.0.txt') });
          // The BOM makes browsers read the file as UTF-8 from file:// too.
          const text = `﻿${HEADER}\n${[...npm, ...local, gpl].join('\n')}`;
          compilation.emitAsset(ASSET, new sources.RawSource(text));
        },
      );
    });
  }
}

module.exports = { ThirdPartyNoticesPlugin, isAllowed };
