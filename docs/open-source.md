---
title: The Public Repositories
type: workflow
status: in-progress
code:
  - scripts/export-open-source.mjs
  - open-source/
  - .env
  - importers/abc/
  - tools/importer-kit/pack.mjs
  - scripts/third-party-notices.cjs
related:
  - architecture/importers.md
  - architecture/updates.md
  - reference/third-party-licences.md
last_verified: 2026-12-20 @ 49e2768 (+ uncommitted: this page, the export)
---

# The Public Repositories

The editor's source goes public on GitHub, in the organization `louditude` (owner, 2026-12-19 and 2026-12-20; game ADR 0145). Development stays here, in the private repository. The public ones get a cleaned copy with each release, one commit each, without our history.

| Repository | What | Made from |
|---|---|---|
| `github.com/louditude/editor` | The editor, both editions, MIT | `node scripts/export-open-source.mjs <folder>` |
| The example importer (name to be picked by the owner) | ABC notation, to copy | `node scripts/export-open-source.mjs <folder> --example` |

Not published yet: the first copy was made and checked on 2026-12-20, and the owner looks at it first. The importers for CDLC and Songsterr stay on GitLab, and GitHub never links to them or to the catalogue.

## What the export does

- **Files.** It follows the imports of the app, its build and the public tests (`ROOTS`), adds what no import names (`FILES`) and lays `open-source/editor/` over it (README, CONTRIBUTING, `docs/importers.md`). An import of a private file (`PRIVATE`: `src/psarc`, `src/sng`, `src/wem`, `src/songsterr`, our importers, the release scripts, these docs) stops it.
- **Comments.** References only we can follow are cut out: task and decision numbers, "owner" with a date, pages of these docs. Only inside comments: the first try also cut a function's parameter named `owner`.
- **`package.json`.** Only the scripts whose files are there and the packages that are imported; the lock file follows (`npm install --package-lock-only`).
- **Checks.** `FORBIDDEN` (other products, AI tools, people and computers, our servers, internal notes and dates, the game's classes, private keys), Cyrillic outside translations and word lists, and paths of files that are not in the copy. `FORBIDDEN_BYTES` is looked for inside programs, pictures and archives too: FFmpeg writes the folder it was built in into the program, which held a home folder's name until 2026-12-20. One hit and the exit code is 1: do not publish that folder.

Comments in `src/`, `electron/`, `shell/` and the public tests therefore name no other product, also here. Write references as `(owner 2026-11-09, game T-310)` or `See docs/flows/x.md.`, so the export can cut them whole.

## The plugin catalogue

`VUE_APP_CATALOGUE_URL` in `.env` (ours, not in the copy) is the address behind **Plugin catalogue**. Without it the Import window shows no such button.

## Publishing a copy

1. The release is out and the tree is clean. Export both into folders that hold the clones.
2. In the editor's copy: `npm ci`, the tests, `npm run build`, `npx electron tests/importer-sandbox.cjs`, `npm run pack:stage`.
3. A fresh look by somebody who did not make the copy (a subagent, read-only): the list in `FORBIDDEN` finds only what somebody thought of. Then the owner's approval.
4. The second repository has to be `louditude/importer-example`: the guide and the README link to it.
5. `git add -A`, then `git add --chmod=+x third-party/ffmpeg/darwin-universal/ffmpeg third-party/ffmpeg/linux-x64/ffmpeg third-party/ffmpeg/*.sh`: Windows keeps no executable bit. One commit per release, author and committer `Louditude <noreply@louditude.com>`, no AI attribution lines, no e-mail of a person. Push. GitHub shows the account that pushed in the repository's activity list.

> [!GOTCHA] Never push from this repository to GitHub: its history holds the importers, the keys' names and our notes.
