---
title: The Public Repositories
type: workflow
status: stable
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
last_verified: 2026-12-25 @ d41d0f6 (the topic); before: 2026-12-20 @ b6c86b4 (published from this commit)
---

# The Public Repositories

The editor's source is public on GitHub, in the organization `louditude` (owner, 2026-12-19 and 2026-12-20; game ADR 0145). Development stays here, in the private repository. The public ones get a cleaned copy with each release, one commit each, without our history.

| Repository | What | Made from |
|---|---|---|
| `github.com/louditude/editor` | The editor, both editions, MIT | `node scripts/export-open-source.mjs <folder>` |
| `github.com/louditude/importer-example` | The example importer (ABC notation), to copy, with its signed package | `node scripts/export-open-source.mjs <folder> --example` |

The example has the topic `louditude-importer` since 2026-12-25 (owner), so GitHub's page `github.com/topics/louditude-importer` exists and lists it (game `T-500`, `T-502`).

Both published on 2026-12-20 with the owner's approval: `c9e8769` (915 files, from our `b6c86b4`) and `ec97b04` (11 files). The importers for CDLC and the tab site stay on GitLab, and GitHub never links to them or to the catalogue.

## What the export does

- **Files.** It follows the imports of the app, its build and the public tests (`ROOTS`), adds what no import names (`FILES`) and lays `open-source/editor/` over it (README, CONTRIBUTING, `docs/importers.md`). An import of a private file (`PRIVATE`: `src/import`, `src/import`, `src/import`, `src/tones`, our importers, the release scripts, these docs) stops it.
- **Comments.** References only we can follow are cut out: task and decision numbers, "owner" with a date, pages of these docs. Only inside comments: the first try also cut a function's parameter named `owner`.
- **`package.json`.** Only the scripts whose files are there and the packages that are imported; the lock file follows (`npm install --package-lock-only`).
- **Checks.** `FORBIDDEN` (other products, AI tools, people and computers, our servers, internal notes and dates, the game's classes, private keys), Cyrillic outside translations and word lists, and paths of files that are not in the copy. `FORBIDDEN_BYTES` is looked for inside programs, pictures and archives too: FFmpeg writes the folder it was built in into the program, which held a home folder's name until 2026-12-20. One hit and the exit code is 1: do not publish that folder.

Comments in `src/`, `electron/`, `shell/` and the public tests therefore name no other product, also here. Write references as `(owner 2026-11-09, game T-310)` or `See docs/flows/x.md.`, so the export can cut them whole.

## The plugin catalogue

`VUE_APP_CATALOGUE_URL` in `.env` (ours, not in the copy) is the address behind **Plugin catalogue**. Without it the Import window shows no such button.

## Publishing a copy

1. The release is out and the tree is clean. Clone both repositories into new folders and export into them: the export keeps `.git`.
2. In the editor's copy: `npm ci`, `npm test`, `npm run lint`, `npm run build`, `npx electron tests/importer-sandbox.cjs`, `npm run pack:stage`.
3. In the example: `node test.cjs`. When it changed, raise its version here (`importers/abc/manifest.json`), then `node pack.mjs pack . --key ~/.louditude/keys/importer-abc-p256.pem`. The export empties the folder, so pack it every time.
4. A fresh look by somebody who did not make the copy (a subagent, read-only): the list in `FORBIDDEN` finds only what somebody thought of. Then the owner's approval.
5. `git config user.name Louditude` and `user.email noreply@louditude.com` in each clone (the global ones name a person), `git add -A`, and in the editor `git add --chmod=+x third-party/ffmpeg/darwin-universal/ffmpeg third-party/ffmpeg/linux-x64/ffmpeg third-party/ffmpeg/*.sh`: Windows keeps no executable bit.
6. One commit per release with `TZ=UTC`, message "Louditude Song Editor X.Y.Z", no AI attribution lines. Push `main`. GitHub shows the account that pushed in the repository's activity.
7. From outside: a fresh clone builds, the links in the guides open, and the editor finds the example by its address.

> [!GOTCHA] Never push from this repository to GitHub: its history holds the importers, the keys' names and our notes.
