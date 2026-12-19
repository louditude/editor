/**
 * The importer catalogue (game ADR 0145): one page with the addresses of our importers, and a small file per importer
 * that says where it lives now, so installed copies keep updating when a repository moves. No importer files here.
 *
 *   node importers/catalogue/build.mjs [--out <folder>] [--publish]     default: .pack/importers/catalogue (open index.html)
 *
 * `--publish` uploads it to `importers/` on the Bunny zone of scripts/bunny-storage.mjs; the owner says when.
 *
 * The look is the editor's download page (landing/assets). Docs: docs/architecture/importers.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bunnyConfig, put } from '../../scripts/bunny-storage.mjs';
import { homeOf, root } from '../../tools/importer-kit/build.mjs';
import { BANNED_IN_RELEASE_TEXT } from '../../scripts/landing-page.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function panel({ name, version, author, editions, about, repository }) {
  const where = editions.includes('light') ? 'Desktop editor and browser editor' : 'Desktop editor only';
  return `        <div class="panel panel-default">
            <div class="panel-body">
                <h2>${escapeHtml(name)}</h2>
                <p class="entry-meta">${escapeHtml(version)} · by ${escapeHtml(author)} · ${where}</p>
                <p>${escapeHtml(about)}</p>
                <div class="input-group">
                    <input class="form-control" type="text" readonly value="${escapeHtml(repository)}" aria-label="Address of ${escapeHtml(name)}">
                    <span class="input-group-btn"><button class="btn btn-primary" type="button" data-copy>Copy</button></span>
                </div>
                <p class="entry-meta source"><a href="${escapeHtml(repository)}" rel="nofollow noopener">Open the repository</a></p>
            </div>
        </div>`;
}

const option = process.argv.indexOf('--out');
const out = option > 0 ? path.resolve(process.argv[option + 1]) : path.join(root, '.pack/importers/catalogue');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const panels = readJson(path.join(here, 'catalogue.json')).map(({ importer, about }) => {
  const manifest = readJson(path.join(root, 'importers', importer, 'manifest.json'));
  const { repository } = homeOf(manifest.id);
  if (!repository) throw new Error(`importers/home.json has no repository for ${manifest.id}`);
  fs.writeFileSync(path.join(out, `${manifest.id}.json`), `${JSON.stringify({ id: manifest.id, movedTo: repository }, null, 2)}\n`);
  return panel({ ...manifest, about, repository });
});
const html = fs.readFileSync(path.join(here, 'index.html'), 'utf8').replace('{{importers}}', () => panels.join('\n'));
// Only here may an importer carry the name of what it reads (owner, 2026-12-19); the editor's own texts still may not.
const banned = BANNED_IN_RELEASE_TEXT.exec(html.replace(/songsterr/gi, ''));
if (banned) throw new Error(`the catalogue names "${banned[1]}" (game ADR 0117)`);
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.cpSync(path.join(root, 'landing/assets'), path.join(out, 'assets'), { recursive: true });
console.log(path.join(out, 'index.html'));

if (process.argv.includes('--publish')) {
  const cfg = bunnyConfig();
  const { catalogue } = readJson(path.join(root, 'importers/home.json'));
  if (!cfg || !catalogue.startsWith(`${cfg.cdnUrl}/`)) throw new Error('importers/home.json names another host than ~/.louditude/bunny-full.json');
  const folder = new URL(catalogue).pathname.slice(1);
  const files = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => path.relative(out, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
  for (const name of files) await put(cfg, `${folder}${name}`, fs.readFileSync(path.join(out, name)));
  console.log(`${files.length} files -> ${catalogue}index.html`);
}
