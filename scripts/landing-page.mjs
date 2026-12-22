/**
 * The Full editor's download page, https://dl.louditude.com/editor/ (game ADR 0146), from landing/index.html, one page per language
 * of landing/texts/ (louditude.com's fourteen; English at the top, the others in a folder: de/, zh-hant/): filled per release by
 * scripts/publish-editor.mjs, previewed by hand with
 *
 *   node scripts/landing-page.mjs [out dir]          a sample page in .pack/landing-preview (through a web server: python -m http.server)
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

/** The page's languages, in louditude.com's order (game repo website/config/site.php `locales`): code => its own name. */
const LANGUAGES = {
  en: 'English', es: 'Español', de: 'Deutsch', fr: 'Français', it: 'Italiano', uk: 'Українська', pl: 'Polski', tr: 'Türkçe',
  pt: 'Português', ja: '日本語', ko: '한국어', 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文', ru: 'Русский',
};
/** A language's folder, as in louditude.com's addresses; English has none. */
const languageFolder = (language) => (language === 'en' ? '' : `${language.toLowerCase()}/`);

/** The page's path in the host's folder: its top for channel full, test/ for the test channel, then the language's folder. */
export const landingPath = (channel, language = 'en') => `${channel === 'full' ? '' : `${channel}/`}${languageFolder(language)}index.html`;

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** A text of landing/texts/: **bold** and `code`, the rest as it is. */
const textHtml = (text) => escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`(.+?)`/g, '<code>$1</code>');

function readTexts(language) {
  return JSON.parse(fs.readFileSync(path.join(root, 'landing', 'texts', `${language}.json`), 'utf8'));
}

const megabytes = (size, language) => `${Math.round(size / 1048576)} ${{ fr: 'Mo', ru: 'МБ', uk: 'МБ' }[language] || 'MB'}`;

const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6"/></svg>';

/** Release notes as the page shows them: lines that start with "- " are a list, the others paragraphs. */
function notesHtml(notes) {
  const blocks = [];
  for (const line of String(notes || '').split(/\r?\n/).map((text) => text.trim()).filter(Boolean)) {
    const item = /^[-*] +(.*)$/.exec(line);
    const list = blocks.at(-1);
    if (!item) blocks.push(`<p>${escapeHtml(line)}</p>`);
    else if (Array.isArray(list)) list.push(item[1]);
    else blocks.push([item[1]]);
  }
  return blocks.map((block) => (Array.isArray(block) ? `<ul>${block.map((text) => `<li>${escapeHtml(text)}</li>`).join('')}</ul>` : block)).join('\n');
}

/**
 * The page of a release (a manifest body) in a language; the release notes stay in English. Its links are relative, so the whole folder can be copied to another
 * host as it is. `sizes` maps an installer's file name to its size in bytes. Throws on a banned word.
 */
export function renderLanding(body, sizes = {}, language = 'en') {
  const texts = readTexts(language);
  const text = (key) => {
    if (!(key in texts)) throw new Error(`landing/texts/${language}.json: no "${key}"`);
    return textHtml(texts[key].replace(':version', body.version));
  };
  const toChannel = language === 'en' ? '' : '../';
  const prefix = `${toChannel}${body.channel === 'full' ? '' : '../'}`;
  const download = (platform) => {
    const link = (body.installers || {})[platform];
    if (!link) return `<p class="size">${text('none')}</p>`;
    const name = path.posix.basename(link);
    const size = sizes[name] ? `<br>${megabytes(sizes[name], language)}` : '';
    return `<div class="acts-row"><a class="gb gb-p gb-lg wipe t1" href="${escapeHtml(`${prefix}${link}`)}"><span>${text(`for.${platform}`)}</span></a></div>
            <p class="size"><b>${escapeHtml(name)}</b>${size}</p>`;
  };
  const banner = body.channel === 'full'
    ? ''
    : `<p class="test-banner"><strong>TEST</strong> · ${text('test')} <a href="${prefix}${languageFolder(language)}">${text('test.current')}</a></p>`;
  const created = new Date(body.created);
  // English is picked with ?lang=en: without it the English page sends a visitor to the browser's language (language.js)
  const languages = Object.entries(LANGUAGES).map(([code, name], i) => {
    const href = `${toChannel}${languageFolder(code)}${code === 'en' ? '?lang=en' : ''}`;
    return `                <li><a class="wipe t${(i % 4) + 1}" href="${href}" lang="${code}" hreflang="${code}"${code === language ? ' aria-current="true"' : ''}><span>${name}</span>${CHECK}</a></li>`;
  });
  const folders = Object.keys(LANGUAGES).filter((code) => code !== 'en').map((code) => code.toLowerCase());
  const fields = {
    lang: language,
    here: language === 'en' ? './?lang=en' : './',
    langName: LANGUAGES[language],
    langShort: language.slice(0, 2).toUpperCase(),
    languages: languages.join('\n'),
    pickLanguage: language === 'en' ? `<script src="${prefix}assets/language.js?v=${body.serial}" data-languages="${folders.join(' ')}"></script>` : '',
    siteUrl: `${GAME_URL}/${languageFolder(language)}`.replace(/\/$/, ''),
    root: prefix,
    v: String(body.serial),
    version: escapeHtml(body.version),
    date: created.toLocaleDateString(language === 'en' ? 'en-GB' : language, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
    notes: notesHtml(body.notes),
    downloadWin: download('win'),
    downloadMac: download('mac'),
    downloadLinux: download('linux'),
    testBanner: banner,
    lightUrl: LIGHT_URL,
    gameUrl: GAME_URL,
    catalogueUrl: escapeHtml(CATALOGUE_URL),
    year: String(created.getUTCFullYear()),
  };
  const html = fs.readFileSync(path.join(root, 'landing', 'index.html'), 'utf8').replace(/\{\{([\w.]+)\}\}/g, (match, name) => {
    if (name.startsWith('t.')) return text(name.slice(2));
    if (!(name in fields)) throw new Error(`landing/index.html: unknown field ${match}`);
    return fields[name];
  });
  const banned = BANNED_IN_RELEASE_TEXT.exec(html);
  if (banned) throw new Error(`the download page (${language}) names "${banned[1]}" (game ADR 0117)`);
  return html;
}

/** The pages and landing/assets/ as entries for a host (scripts/editor-host.mjs). */
export function landingEntries(body, sizes) {
  const assets = path.join(root, 'landing', 'assets');
  return [
    ...fs.readdirSync(assets).map((name) => ({ path: `assets/${name}`, file: path.join(assets, name) })),
    ...Object.keys(LANGUAGES).map((language) => ({ path: landingPath(body.channel, language), content: renderLanding(body, sizes, language) })),
  ];
}

/** Writes the pages and landing/assets/ into `dir` as the host lays them out. */
export function writeLanding(dir, body, sizes) {
  for (const language of Object.keys(LANGUAGES)) {
    const page = path.join(dir, ...landingPath(body.channel, language).split('/'));
    fs.mkdirSync(path.dirname(page), { recursive: true });
    fs.writeFileSync(page, renderLanding(body, sizes, language));
  }
  fs.cpSync(path.join(root, 'landing', 'assets'), path.join(dir, 'assets'), { recursive: true });
  return path.join(dir, ...landingPath(body.channel).split('/'));
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const out = path.resolve(process.argv[2] || path.join(root, '.pack', 'landing-preview'));
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const sample = (channel) => ({
    channel,
    version: channel === 'full' ? version : `${version}-test.1763800000`,
    serial: 1763800000,
    created: new Date().toISOString(),
    notes: 'Sample notes: what changed in this version.\n- The first change.\n- The second one, with <signs> & "quotes".',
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
