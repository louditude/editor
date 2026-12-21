/**
 * The Full editor's download page, https://dl.louditude.com/editor/ (game ADR 0146), from landing/index.html: filled per release by
 * scripts/publish-editor.mjs, previewed by hand with
 *
 *   node scripts/landing-page.mjs [out dir]          a sample page in .pack/landing-preview (open index.html)
 *
 * Docs: docs/architecture/updates.md § Download page.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { root } from './pack-files.mjs';

export const LIGHT_URL = 'https://editor.louditude.com';
export const GAME_URL = 'https://louditude.com';
/** The importer catalogue, on a host of its own (game ADR 0145). */
const CATALOGUE_URL = `${JSON.parse(fs.readFileSync(path.join(root, 'importers', 'home.json'), 'utf8')).catalogue}index.html`;
/** Public texts of a release (update window, download page, Discord) name no game, store or tab site (game ADR 0117). */
export const BANNED_IN_RELEASE_TEXT = /\b(rocksmith|songsterr|psarc|ubisoft|official)\b/i;

/** The page's path in the host's folder: its top for channel full, test/ for the test channel. */
export const landingPath = (channel) => (channel === 'full' ? 'index.html' : `${channel}/index.html`);

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const PLATFORMS = {
  win: ['Windows', 'Windows 10 or 11, 64-bit'],
  mac: ['macOS', 'macOS 13 or newer, Intel and Apple silicon · <a href="#mac">How to open it on a Mac</a>'],
  linux: ['Linux', 'Ubuntu, Debian and their relatives, 64-bit (.deb) · <a href="#linux">How to install it</a>'],
};

/**
 * The page of a release (a manifest body). Its links are relative, so the whole folder can be copied to another
 * host as it is. `sizes` maps an installer's file name to its size in bytes. Throws on a banned word.
 */
export function renderLanding(body, sizes = {}) {
  const prefix = body.channel === 'full' ? '' : '../';
  const rows = Object.entries(PLATFORMS).map(([platform, [label, needs]]) => {
    const link = (body.installers || {})[platform];
    if (!link) return `                <div class="download-row"><span class="text-muted">${label}: not in this build.</span></div>`;
    const name = path.posix.basename(link);
    const size = sizes[name] ? `<span class="size">${Math.round(sizes[name] / 1048576)} MB</span>` : '';
    return [
      '                <div class="download-row">',
      `                    <a class="btn btn-primary btn-lg" href="${escapeHtml(`${prefix}${link}`)}">Download for ${label}</a>${size}`,
      `                    <span class="needs">${needs}</span>`,
      '                </div>',
    ].join('\n');
  });
  const banner = body.channel === 'full'
    ? ''
    : '<div class="alert alert-warning test-banner"><span class="label label-dev">TEST</span> A test build, published to check a release before it goes out. <a href="../index.html">The current version</a></div>';
  const created = new Date(body.created);
  const fields = {
    root: prefix,
    v: String(body.serial),
    version: escapeHtml(body.version),
    date: created.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
    notes: escapeHtml(body.notes || ''),
    downloads: rows.join('\n'),
    testBanner: banner,
    lightUrl: LIGHT_URL,
    gameUrl: GAME_URL,
    catalogueUrl: escapeHtml(CATALOGUE_URL),
    year: String(created.getUTCFullYear()),
  };
  const html = fs.readFileSync(path.join(root, 'landing', 'index.html'), 'utf8').replace(/\{\{(\w+)\}\}/g, (match, name) => {
    if (!(name in fields)) throw new Error(`landing/index.html: unknown field ${match}`);
    return fields[name];
  });
  const banned = BANNED_IN_RELEASE_TEXT.exec(html);
  if (banned) throw new Error(`the download page names "${banned[1]}" (game ADR 0117)`);
  return html;
}

/** The page and landing/assets/ as entries for a host (scripts/editor-host.mjs). */
export function landingEntries(body, sizes) {
  const assets = path.join(root, 'landing', 'assets');
  return [
    ...fs.readdirSync(assets).map((name) => ({ path: `assets/${name}`, file: path.join(assets, name) })),
    { path: landingPath(body.channel), content: renderLanding(body, sizes) },
  ];
}

/** Writes the page and landing/assets/ into `dir` as the host lays them out. */
export function writeLanding(dir, body, sizes) {
  const page = path.join(dir, ...landingPath(body.channel).split('/'));
  fs.mkdirSync(path.dirname(page), { recursive: true });
  fs.writeFileSync(page, renderLanding(body, sizes));
  fs.cpSync(path.join(root, 'landing', 'assets'), path.join(dir, 'assets'), { recursive: true });
  return page;
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const out = path.resolve(process.argv[2] || path.join(root, '.pack', 'landing-preview'));
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const sample = (channel) => ({
    channel,
    version: channel === 'full' ? version : `${version}-test.1763800000`,
    serial: 1763800000,
    created: new Date().toISOString(),
    notes: 'Sample notes: what changed in this version.\nA second line.',
    installers: {
      win: `installers/Louditude-Song-Editor-${version}-win-x64.exe`,
      mac: `installers/Louditude-Song-Editor-${version}-universal.dmg`,
      linux: `installers/Louditude-Song-Editor-${version}-linux-amd64.deb`,
    },
  });
  const sizes = {
    [`Louditude-Song-Editor-${version}-win-x64.exe`]: 118 * 1048576,
    [`Louditude-Song-Editor-${version}-universal.dmg`]: 236 * 1048576,
    [`Louditude-Song-Editor-${version}-linux-amd64.deb`]: 84 * 1048576,
  };
  console.log(writeLanding(out, sample('full'), sizes));
  console.log(writeLanding(out, sample('test'), sizes));
}
