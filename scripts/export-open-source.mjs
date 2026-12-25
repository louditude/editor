/**
 * Writes the public copies into a folder: the editor (https://github.com/louditude/editor) or, with --example, the example
 * importer as a repository of its own. The repository here stays private: it also holds importers, their tools, the
 * release scripts and internal notes.
 *
 *   node scripts/export-open-source.mjs <folder> [--example] [--dirty]
 *
 * - Takes only what the app, its build and the public tests reach by imports (ROOTS, FILES), plus `open-source/editor/`
 *   (README, docs), which lies over it. The example is `EXAMPLE` plus `open-source/importer-example/`.
 * - Takes internal references out of comments: task numbers, decisions, notes to us, pages of the private docs.
 * - Cuts package.json down to the scripts and packages the copy needs.
 * - Stops when a file still holds something the copy may not say (FORBIDDEN).
 * Keeps the folder's `.git`. It never commits or pushes. Docs: docs/open-source.md.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OVERLAY = 'open-source/editor/';

/** Followed by imports. A folder ends with `/`. */
const ROOTS = [
  'src/main.js', 'src/locales/', 'src/audioTools/audioTools.js', 'src/stemEngine/engine.js', 'electron/', 'shell/', 'public/',
  'vue.config.cjs', 'babel.config.cjs',
  ...['after-pack.cjs', 'make-pack.mjs', 'pack-files.mjs', 'pack-mac.mjs', 'light-locales.cjs', 'third-party-notices.cjs', 'run-tests.mjs', 'test-updater.mjs',
    'test-stem-engine.mjs', 'test-guitar-split.mjs', 'test-note-split.mjs'].map((name) => `scripts/${name}`),
  ...['alias-hook.mjs', 'alias-register.mjs', 'audio-file-rows.js', 'audio-track-edit.js', 'batch-import.js', 'bend-curve.js', 'bundled-ffmpeg.js', 'chord-names.js', 'drum-hits.js',
    'importer-abc.cjs', 'importer-package.js', 'importer-sandbox.cjs', 'importer-updates.js', 'lights.js', 'link-audio.js',
    'loudness-adjust.js', 'lyrics.js', 'new-song-names.js', 'note-phrases.js', 'note-speed.js', 'piano-from-guitar.js', 'piano-hands.js',
    'playback-scheduler.js', 'preset-loudness.js', 'project-store-clear.js', 'score-import.js', 'score-repeats.js', 'sheet-lyrics.js', 'song-checklist.js', 'song-length.js', 'song-player.js', 'song-sections.js',
    'song-trim.js', 'source-files.js', 'stem-apply.js', 'stem-encoding.js', 'string-voice.js', 'sync-point-limits.js', 'third-party-notices.js'].map((name) => `tests/${name}`),
  'tools/importer-kit/pack.mjs', 'tools/i18n/check-locales.mjs',
];

/** Copied without following anything. */
const FILES = [
  'demucs-sidecar/', 'third-party/', 'build/', 'importers/abc/', 'src/platform/types.js', 'src/assets/fonts/README.md', 'src/assets/fonts/Oswald-OFL.txt', 'src/assets/fonts/DelaGothicOne-OFL.txt',
  'tools/technique-test/all-techniques.gp', 'LICENSE', 'package.json', 'package-lock.json', 'jsconfig.json', '.env.full', '.gitattributes', '.eslintignore',
];

/** Never in the copy, whatever imports it: everything that only releases use. */
const PRIVATE = /^(importers\/(?!abc\/)|scripts\/(publish|editor-host|bunny|landing|check-bundle|export|server)|landing\/|docs\/(?!effects\.json$)|open-source\/|AGENTS\.md|CLAUDE\.md|demucs-sidecar\/demucs_sidecar\.egg-info\/)/;

/** Only a list of changes of the font, its licence does not ask for it. */
const SKIPPED = new Set(['public/font/Bravura-FONTLOG.txt']);

/** Packages no import names. */
const KEPT_PACKAGES = new Set(['core-js', 'konva', 'waveform-data', '@mdi/font', 'vue']);

const FORBIDDEN = [
  ['another product', /rocksmith|songsterr|psarc|ubisoft|\bRS2014\b/i],
  ['an AI tool', /\bclaude\b|anthropic|co-authored-by|\bcodex\b|\bcopilot\b|chatgpt|openai/i],
  ['a person, an account or a computer', /dm1kh|12dm1|khmelyk|dmytro|karyna|insomnia|mac2019|macm1|lt-linux|lt-build|MacBook Pro 2019|[\w.+-]+@gmail\.com|\.louditude\//i],
  ['a path of this computer', /[A-Z]:[\\/]+(Users|Projects)\b|\/Users\/\w|\/home\/\w/i],
  ['our server or release work', /bunny|b-cdn|gitlab\.com\/louditude|publish-editor|publish:editor|check-bundle/i],
  ['an internal note', /\bT-\d{3}\b|\bADR \d{4}|\bgame repo\b|\bDocs\/[A-Z]|\bSource\/Louditude|\(owner(?:,? \d{4}|[:,] ["A-Z]|: )|\bthe owner('s)?\b|\bowner,? \(?\d{4}|\bgame owner\b|\bowner('s)? (decision|wording)|\bQ\d+b?\b[,)]|\bfriend\b/],
  ['our work from day to day', /\bthe CLIs?\b|\bcommand-line tools?\b|\bcli\.mjs\b|\btester|\btab sites?\b|\b20(2[5-9]|[3-9]\d)-[01]\d-[0-3]\d\b/i],
  ['the inside of the game', /MusicProject|\bUnreal\b|\bUE\b|\.cpp\b|keys-vst|keys-synth|MusicUI|\bVST\b|\bgame: [A-Z]\w+[a-z][A-Z]|\b(Instruments|Presets)\.[A-Z]|\b[FEU](Song|Sheet|Instrument|LookAnd)[A-Z]\w+/],
  ['a private key', /BEGIN (EC |RSA |OPENSSH |ENCRYPTED )?PRIVATE KEY/],
];
/** Looked for inside programs, pictures and archives as well: compilers and editors write such things into their files. */
const FORBIDDEN_BYTES = /dm1kh|12dm1|khmelyk|dmytro|karyna|insomnia|mac2019|MusicProject|rocksmith|songsterr|anthropic|\/Users\/\w+|\/home\/\w+|\/root\/\w+|[A-Z]:\\(?:Users|Projects)\\\w+/gi;
const ARCHIVE = /\.(gp|zip|sngzip|ltimporter)$/;
/** Others' files, their own dates and words included. */
const NOT_OURS = /^(public\/|third-party\/.*(COPYING|GPL)|package-lock\.json$)/;

/** Cyrillic belongs to the translations and to the word lists that read track names and tunings in several languages. */
const CYRILLIC = /[\u0400-\u04FF]/;
const CYRILLIC_OK = /^(src\/locales\/|shell\/locales\/(ru|uk)\.json$|src\/i18n\/languages\.js$|src\/utils\/(partTracks|scoreTracks)\.js$|src\/services\/pianoPart\/hands\.js$|src\/constants\/songPitch\.js$)/;

const TEXT = /\.(js|vue|ts|mjs|cjs|css|html|json|md|py|sh|txt|tpl|toml|in|abc|full)$|(^|\/)(LICENSE|\.gitattributes|\.eslintignore|\.gitignore|COPYING[\w.]*|LAME-COPYING)$/;
const COMMENTED = /\.(js|vue|mjs|cjs|css|html|py|sh|tpl|md|full)$|^\.(gitattributes|eslintignore)$/;

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
const tracked = git('ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter((file) => file && fs.existsSync(path.join(root, file)));
const known = new Set(tracked);
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const under = (list) => tracked.filter((file) => list.some((item) => (item.endsWith('/') ? file.startsWith(item) : file === item)));

function resolve(specifier, from) {
  const bare = specifier.replace(/[?#].*$/, '');
  const base = bare.startsWith('@/') ? path.posix.join('src', bare.slice(2)) : path.posix.join(path.posix.dirname(from), bare);
  const tries = [base, ...['.js', '.vue', '.ts', '.mjs', '.cjs', '.json', '.css'].map((ext) => base + ext), ...['js', 'ts', 'vue'].map((ext) => `${base}/index.${ext}`)];
  return tries.find((file) => known.has(file));
}

/** Every file the given ones import, directly or not. */
function reach(start) {
  const found = new Set(start);
  for (const file of found) {
    if (!/\.(js|vue|ts|mjs|cjs|css|html)$/.test(file)) continue;
    const code = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const [, specifier] of code.matchAll(/(?:from\s*|import\s*\(?\s*|require\(\s*|new URL\(\s*|url\(\s*)["'`]?((?:\.{1,2}\/|@\/)[^"'`)\s]+)/g)) {
      const target = resolve(specifier, file);
      if (target) found.add(target);
    }
  }
  return [...found];
}

/** Headers that a generator writes: ours, or one of the game repository. */
const HEADERS = {
  'src/services/difficulty/difficultyModel.js': [[/^\/\/ Generated by .*\n/, '// Generated by training. Do not edit by hand.\n']],
  'src/services/difficulty/difficultyModelDrums.js': [[/^\/\/ Generated by .*\n/, '// Generated by training. Do not edit by hand.\n']],
  'src/tones/toneTemplates.js': [[/^\/\/ Generated by [\s\S]*?\(game T-438\)\. /, "// Generated from the game's factory presets. Do not edit by hand. "], [', tools/preset-refresh follows', ''], ["The owner's guitar and bass presets", 'The guitar and bass presets']],
  'src/tones/keysPresets.js': [[/^\/\/ Generated by .*\n/, "// Generated from the game's keys presets. Do not edit by hand.\n"]],
};

const DOCS = { 'docs/architecture/importers.md': 'docs/importers.md' };
const DATE = /^\d{4}-\d\d-\d\d$/;
const PAGE = /`?\b(?:game )?[dD]ocs\/[\w./-]+\.md`?(?:,? ?§ [^.;)]*|, "[^"]*")*/;
const NOTE = new RegExp(`^(?:see )?(?:(?:the |game )*owner(?:'s)?(?: decision)?|(?:game |task )*(?:T-\\d{3}|ADR \\d{4}(?:-\\d{4})?)|tools\\/(?!importer-kit|i18n|technique-test)[\\w./-]+|${PAGE.source})(?:,? \\d{4}-\\d\\d-\\d\\d)?(?: Q\\d+\\w?)?$`);
const GAP = '[ \\t]*(?:\\n[ \\t]*(?:\\*|\\/\\/|#|\\{#)?[ \\t]*)?';

/** A comment's text without the references only we can follow. */
export function withoutNotes(text) {
  let out = text;
  for (const [page, shown] of Object.entries(DOCS)) out = out.split(page).join(shown);
  const isPublic = (reference) => Object.values(DOCS).some((page) => reference.includes(page));
  // "(owner 2026-11-09, game ADR 0084)", "(T-159, the chain)", "(owner: why)"
  out = out.replace(new RegExp(`(${GAP})\\(([^()]*)\\)`, 'g'), (all, gap, inner) => {
    let dropped = false;
    let parts = inner.split(/(?:,|;)\s+(?:\*\s+|\/\/\s+)?/).flatMap((part) => {
      const flat = part.replace(/\s*\n\s*(?:\*|\/\/|#)?\s*/g, ' ').trim();
      if (isPublic(flat)) return [part];
      if (NOTE.test(flat)) { dropped = true; return []; }
      const colon = /^([^:]+): +([\s\S]+)$/.exec(part);
      if (colon && NOTE.test(colon[1].trim())) { dropped = true; return [colon[2]]; }
      return [part];
    });
    if (!dropped) return all;
    parts = parts.filter((part) => !DATE.test(part.trim()) && !/^\d{4}$/.test(part.trim()));
    return parts.length ? `${gap}(${parts.join(', ')})` : '';
  });
  // "Docs: docs/….", "See docs/…." as a sentence of their own
  out = out.replace(new RegExp(`(${GAP})(?:Docs|See|Criteria and validation|Game contract):? ${PAGE.source}(?:(?:,| and)\\s+(?:\\*\\s+)?${PAGE.source})*\\.?`, 'g'), (all, gap) => (isPublic(all) ? `${gap}See ${Object.values(DOCS).filter((page) => all.includes(page)).join(', ')}.` : ''));
  return out
    .replace(/^([ \t]*)\*[ \t]*\n(?=[ \t]*\*\/)/gm, '')
    .replace(/[ \t]+$/gm, '')
    .split('\n').map((line) => (line.length <= 125 || text.includes(line) ? line : wrapped(line))).join('\n');
}

/** A comment line that grew too long when a note inside it went. */
function wrapped(line) {
  const start = /^[ \t]*(?:\*|\/\/|#)[ \t]+/.exec(line)?.[0];
  if (!start) return line;
  const lines = [start.trimEnd()];
  for (const word of line.slice(start.length).split(' ')) {
    const longer = `${lines.at(-1)} ${word}`;
    if (longer.length > 120 && lines.at(-1).length > start.length) lines.push(`${start.trimEnd()} ${word}`);
    else lines[lines.length - 1] = longer;
  }
  return lines.join('\n');
}

const BLOCKS = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(?<![:\w'"`\\/])\/\/[^\n]*(?:\n[ \t]*\/\/[^\n]*)*/g;
const HASHES = /"""[\s\S]*?"""|(?<![\w'"])#[^\n]*(?:\n[ \t]*#[^\n]*)*/g;

/** Only comments are touched, never code: a function may have a parameter called `owner`. */
function cleanComments(file, text) {
  if (file.endsWith('.md')) return withoutNotes(text);
  return text.replace(/\.(js|vue|mjs|cjs|css|html)$/.test(file) ? BLOCKS : HASHES, (comment) => withoutNotes(comment));
}

function publicPackage(text, files) {
  const manifest = JSON.parse(text);
  const code = [...files.keys()].filter((file) => /\.(js|vue|mjs|cjs)$/.test(file)).map((file) => files.get(file) ?? read(file)).join('\n');
  const used = (name) => KEPT_PACKAGES.has(name) || new RegExp(`(?:from|import|require\\(|import\\()\\s*['"]${name.replace(/[/.]/g, '\\$&')}(/[^'"]*)?['"]`).test(code);
  manifest.description = 'Louditude Song Editor: makes songs for Louditude from a recording and a score';
  manifest.license = 'MIT';
  manifest.repository = { type: 'git', url: 'git+https://github.com/louditude/editor.git' };
  manifest.bugs = 'https://github.com/louditude/editor/issues';
  manifest.scripts['pack:stage'] = 'npm run build:full && node scripts/make-pack.mjs';
  manifest.scripts = Object.fromEntries(Object.entries(manifest.scripts).filter(([, command]) => [...command.matchAll(/(?:scripts|tests|tools)\/[\w./-]+/g)].every(([file]) => files.has(file))));
  manifest.dependencies = Object.fromEntries(Object.entries(manifest.dependencies).filter(([name]) => used(name)));
  for (const name of ['canvas', 'jsdom', '@coderline/alphaskia', '@coderline/alphaskia-windows', '@wasm-audio-decoders/common', '@wasm-audio-decoders/ogg-vorbis']) if (!used(name)) delete manifest.devDependencies[name];
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

const GUIDE = 'https://github.com/louditude/editor/blob/main/docs/importers.md';
const EXAMPLE_OVERLAY = 'open-source/importer-example/';
/** Where each file of the example comes from, and what its new place changes in it. */
const EXAMPLE = {
  LICENSE: ['LICENSE'],
  'manifest.json': ['importers/abc/manifest.json'],
  'importer.js': ['importers/abc/importer.js'],
  'example.abc': ['importers/abc/example.abc'],
  'packageFormat.mjs': ['src/importers/packageFormat.js', ['(tests, tools/importer-kit)', '(pack.mjs)'], [' (src/i18n/errors.js)', '']],
  'pack.mjs': ['tools/importer-kit/pack.mjs', [/tools\/importer-kit\/pack\.mjs/g, 'pack.mjs'], ["'../../src/importers/packageFormat.js'", "'./packageFormat.mjs'"]],
  'test.cjs': ['tests/importer-abc.cjs', ['(importers/abc)', '(importer.js)'], ['tests/importer-abc.cjs', 'test.cjs'], [/\.\.\/importers\/abc\//g, '']],
};

function exampleFiles() {
  const files = new Map();
  for (const [name, [source, ...changes]] of Object.entries(EXAMPLE)) {
    let text = read(source).replace(/\r\n/g, '\n');
    for (const [from, to] of changes) {
      if (text.replace(from, to) === text) throw new Error(`${source}: nothing to change for the example (${from})`);
      text = text.replace(from, to);
    }
    files.set(name, COMMENTED.test(source) ? cleanComments(name, text).split('docs/importers.md').join(GUIDE) : text);
  }
  for (const file of under([EXAMPLE_OVERLAY])) files.set(file.slice(EXAMPLE_OVERLAY.length), read(file).replace(/\r\n/g, '\n'));
  return files;
}

function editorFiles() {
  const start = under(ROOTS);
  for (const item of [...ROOTS, ...FILES]) if (!under([item]).length) throw new Error(`no such file: ${item}`);
  const names = [...new Set([...reach(start), ...under(FILES)])].filter((file) => !PRIVATE.test(file) && !SKIPPED.has(file)).sort();
  const hidden = reach(start).filter((file) => PRIVATE.test(file));
  if (hidden.length) throw new Error(`the public part imports private files:\n  ${hidden.join('\n  ')}`);

  const files = new Map(names.map((file) => [file, null]));
  for (const file of names) if (TEXT.test(file) && COMMENTED.test(file) && !/^(public\/|third-party\/.*(COPYING|LICENSE))/.test(file)) {
    let text = read(file).replace(/\r\n/g, '\n');
    for (const [from, to] of HEADERS[file] || []) {
      if (text.replace(from, to) === text) throw new Error(`${file}: its header changed, see HEADERS`);
      text = text.replace(from, to);
    }
    files.set(file, cleanComments(file, text));
  }
  files.set('package.json', publicPackage(read('package.json'), files));
  for (const file of under([OVERLAY])) files.set(file.slice(OVERLAY.length), read(file).replace(/\r\n/g, '\n'));
  return files;
}

/** What a file that is not text says about us; archives are opened. */
async function insideOf(file) {
  const bytes = fs.readFileSync(path.join(root, file));
  const parts = [bytes];
  if (ARCHIVE.test(file)) for (const entry of Object.values((await JSZip.loadAsync(bytes)).files)) if (!entry.dir) parts.push(await entry.async('nodebuffer'));
  return [...new Set(parts.flatMap((part) => [...part.toString('latin1').matchAll(FORBIDDEN_BYTES)].map(([found]) => found)))];
}

async function write(files, out) {
  const problems = [];
  const pathsOf = /(?<![\w/@.-])(?:\.\.\/)*((?:src|tests|tools|scripts|electron|shell|importers|demucs-sidecar|docs|formats|architecture|flows|testing|integration|reference)\/[\w./-]*\w)/g;
  const exists = (name) => [...files.keys()].some((file) => file === name || file.startsWith(`${name.replace(/\/$/, '')}/`) || file.startsWith(`${name}.`));
  for (const [file, changed] of files) {
    for (const [what, pattern] of FORBIDDEN) if (pattern.test(file)) problems.push(`${file}: ${what} in its name`);
    if (!TEXT.test(file)) {
      for (const found of await insideOf(file)) problems.push(`${file}: holds "${found}"`);
      continue;
    }
    const text = changed ?? read(file);
    text.split('\n').forEach((line, index) => {
      for (const [what, pattern] of FORBIDDEN) if (pattern.test(line) && !(NOT_OURS.test(file) && what.startsWith('our work'))) problems.push(`${file}:${index + 1}: ${what}: ${line.trim().slice(0, 200)}`);
      // Our own paths in comments and texts, not a path in code ("tests/" + name) or in a link
      if (!NOT_OURS.test(file)) for (const [, name] of line.replace(/https?:\/\/\S+/g, '').matchAll(pathsOf)) if (!exists(name) && name !== 'src/foo.js') problems.push(`${file}:${index + 1}: names ${name}, which is not in the copy`);
      if (CYRILLIC.test(line) && !CYRILLIC_OK.test(file)) problems.push(`${file}:${index + 1}: Cyrillic: ${line.trim().slice(0, 200)}`);
    });
  }

  if (fs.existsSync(out)) for (const entry of fs.readdirSync(out)) if (!['.git', 'node_modules'].includes(entry)) fs.rmSync(path.join(out, entry), { recursive: true, force: true });
  for (const [file, changed] of files) {
    const target = path.join(out, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (changed === null) fs.copyFileSync(path.join(root, file), target);
    else fs.writeFileSync(target, changed);
  }
  return { count: files.size, problems };
}

const [out, ...flags] = process.argv.slice(2);
if (!out) {
  console.error('Usage: node scripts/export-open-source.mjs <folder> [--example] [--dirty]');
  process.exit(2);
}
if (!flags.includes('--dirty') && git('status', '--porcelain').trim()) {
  console.error('export: uncommitted changes here (commit them, or --dirty for a trial)');
  process.exit(1);
}
const example = flags.includes('--example');
const { count, problems } = await write(example ? exampleFiles() : editorFiles(), path.resolve(out));
console.log(`export: ${count} files in ${path.resolve(out)}`);
// The lock file without the packages the copy does not have.
if (!example) execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: path.resolve(out), stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' });
if (problems.length) {
  console.error(`export: NOT to publish, ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
