---
title: Desktop Updates & Publishing
type: system
status: stable
code:
  - shell/
  - scripts/pack-files.mjs
  - scripts/make-pack.mjs
  - scripts/publish-editor.mjs
  - scripts/pack-mac.mjs
  - scripts/server/install-editor.sh
  - scripts/test-updater.mjs
  - package.json
  - vue.config.cjs
  - .gitattributes
related:
  - architecture/process-model.md
  - architecture/stem-engine.md
  - getting-started.md
  - testing/test-scripts.md
last_verified: 2026-11-22 @ 7926d63 (+ uncommitted: --light-only, Full publishing held until its own host, game ADR 0115)
---

# Desktop Updates & Publishing

The installed Full edition is a **shell**: Electron plus a small loader (`shell/`). Everything else — the Vue build, the main-process code, the node-side `src/` modules, the stem engine's Python code — is an **app pack** the shell downloads from `dl.louditude.com` at start, checked against a manifest signed with our own Ed25519 key. Friends install once; after that each publish reaches them on their next start, with no Apple / Microsoft signing (owner, 2026-10-23: "no standard update procedures, signatures and the rest"). One command publishes the pack, both installers and the Light web editor. Owner decisions and alternatives: game repo `Docs/Decisions/0050-editor-updates-from-signed-pack.md`.

## Responsibilities

- `shell/main.cjs` — `package.json` `main`. Pins `userData` to `<appData>/Louditude Editor`, holds the single-instance lock, checks the channel manifest, shows the update window, builds the new pack, then `require`s the best pack's `electron/main.cjs`. Dev (`electron .` without `LOUDITUDE_EDITOR_UPDATE_URL`) goes straight to `../electron/main.cjs`.
- `shell/updater-core.cjs` — everything without Electron: manifest signing / checking, pack choice, delta install, crash guard, pruning. Tested by `npm run test:updater`.
- `shell/update.html` + `shell/update-preload.cjs` — the update window (sandboxed): progress, Skip; or "needs a new installer" with Download installer / Continue. Its texts and the shell's error boxes are in `shell/locales/<lang>.json`, in the language picked in the editor (`<userData>/editor-language.json`), else the system's (`architecture/localization.md`).
- `shell/keys.cjs` — the two trusted public keys.
- `scripts/pack-files.mjs`, `scripts/make-pack.mjs` — what goes into a pack, staged in `.pack/app-pack`.
- `scripts/publish-editor.mjs` — the publish / rollback command; `scripts/server/install-editor.sh` runs on the VPS.

**Not responsible for:** the stem engine download (→ `architecture/stem-engine.md`; it lives in `~/.cache/music-editor`, outside the packs), Light edition hosting config (game repo `tools/deploy/server/nginx/louditude.conf`).

## The app pack

The pack mirrors the repo layout, so every `__dirname` path in `electron/*.cjs` works unchanged in dev, from the built-in pack and from a downloaded one:

| Path | From |
|---|---|
| `package.json` | stub `{ name, private, version, type: "module" }` (`type` makes `src/**/*.js` ESM) |
| `dist/**` | `npm run build:full` (`publicPath './'`) |
| `electron/*.cjs` | main process, preload, Songsterr and stem IPC |
| `src/…` | node-side modules: followed from `NODE_ENTRIES` (what the IPC files `import()`) through relative imports |
| `node_modules/@coderline/alphatab/{package.json, dist/alphaTab.mjs, dist/alphaTab.core.mjs}` | the only npm package the node side imports (`RUNTIME_PACKAGES`) |
| `demucs-sidecar/{demucs_sidecar/*.py, locks/*.txt, THIRD_PARTY_NOTICES.md}` | stem engine Python side (`stem-engine-ipc.cjs` `sidecarDir()` = `<pack>/demucs-sidecar`) |
| `pack.json` | the signed manifest the pack was published with (absent in local builds → serial 0) |

About 25 MB, 72 files. `make-pack` fails when dist/ is not a Full build, a lock file has CRLF, or a node-side entry does not import from a copy of the pack outside the repo (a new npm import must be added to `RUNTIME_PACKAGES`).

## Start-up (packaged shell)

1. Packs: built-in `resources/app-pack` and the downloaded ones of the shell's channel in `%LOCALAPPDATA%\Louditude Editor\app-packs\<serial>` (Windows) / `~/Library/Application Support/Louditude Editor/app-packs/<serial>` (Mac). The highest serial not marked bad wins; a pack downloaded on another channel (a test run) is ignored. A **local build** (built-in pack without `pack.json`, from `electron:pack:*`) runs its own code and checks nothing, unless `LOUDITUDE_EDITOR_UPDATE_URL` or `LOUDITUDE_EDITOR_CHANNEL` is set.
2. `GET https://dl.louditude.com/editor/<channel>/manifest.json?t=…` through an in-memory session (no HTTP cache), 4 s timeout. Channel `full` unless `LOUDITUDE_EDITOR_CHANNEL`.
3. `decide`: newer serial (and not below one already seen on that channel, not bad) → **update**; its `minShell` above `SHELL_VERSION` → **installer** window (link from the manifest, Continue keeps the current pack); else **none**.
4. Update: the window shows "Updating Louditude Editor to X", the notes and "a of b MB". Each file is copied from a local pack when the same path has the same size and SHA-256, else downloaded from `/editor/files/<sha256>` (20 s stall timeout) and checked. All in `<serial>.part`, renamed when complete. Skip aborts and starts the current pack; closing the window quits; a failure shows for 2.5 s, then the current pack starts.
5. Launch: `state.json` gets `launch.pending`; the shell `require`s `<pack>/electron/main.cjs`. The editor window's creation closes the update window; its first `did-finish-load` clears `pending` and prunes packs (keeps the running one and the best one below it).

No network, a bad signature, a server error: the log line and the best local pack. Log: `app-packs/updater.log` (200 KB, one `.old`).

### Crash guard

A launch whose window never loaded counts as a failure at the next start; two in a row mark the serial **bad** (skipped as a choice and as an update), and the shell falls back to the next pack. A `require` that throws marks the pack bad at once and relaunches (or shows an error when no other pack exists).

## Manifest

`manifest.json` = `{ "body": "<JSON text>", "sig": "<base64 Ed25519 over body>" }`. Body:

| Field | Meaning |
|---|---|
| `format` 1, `product` `louditude-editor`, `channel` `full` / `test` | checked by the shell |
| `version` | `X.Y.Z` (full) or `X.Y.Z-test.<serial>` |
| `serial` | Unix seconds of the publish; orders packs, survives rollbacks |
| `minShell` | oldest `SHELL_VERSION` the pack runs on (`MIN_SHELL` in `publish-editor.mjs`) |
| `notes`, `commit`, `created` | shown in the update window / for us |
| `files[]` | `{ path, size, sha256 }`; paths with `..`, `\`, a drive or a leading `/`, and `pack.json`, are refused |
| `installers` | `{ win, mac }` stable links for the installer window |

## Server

| URL (`dl.louditude.com`) | What |
|---|---|
| `/editor/files/<sha256>` | blobs of every kept pack, shared between versions (`Cache-Control: immutable`) |
| `/editor/full/manifest.json`, `/editor/test/manifest.json` | current manifests (`no-cache`) |
| `/editor/<channel>/history/<version>.json` | last 3 manifests per channel (rollback) |
| `/editor/Louditude-Editor-Setup.exe`, `/editor/Louditude-Editor.dmg` | stable links (symlinks) for friends; `/editor/test/…` for the test channel |
| `/editor/installers/Louditude-Editor-<version>-win-x64.exe` / `-universal.dmg` | installers; the linked ones plus the 4 newest are kept |

Light: `https://editor.louditude.com` = `/var/www/louditude/editor`, the previous publish in `editor.prev`; nginx sends `no-cache` (`index.html` names the hashed scripts and must never be stale).

## Publishing

> [!IMPORTANT] Since 2026-11-22 (game ADR 0115, `T-345`) the Full edition moves off `dl.louditude.com` to its own host, and until that host is wired in, `publish-editor.mjs` refuses a full publish and a rollback (`FULL_HOST_READY = false`, `requireFullHost`). Only `--light-only` runs. The Full steps below describe the command as it was and as it will be with the new upload target.

`npm run publish:editor -- --light-only --notes "What changed"`: the Light web editor alone. Clean tree, next patch version (`--version`, `--minor` work), lint and the `test:stem-apply` / `test:project-clear` / `test:lyrics` tests, `build:light --dest .pack/light`, `assertLightIsClean` (no archive key and no Rocksmith / Songsterr / PSARC word outside an identifier, `scripts/check-light-bundle.mjs`), commit "Editor X (Light only): notes" + tag `editor-vX` (not pushed), one tar with `light/` → `sudo install-editor.sh light full X`, which swaps `editor` ↔ `editor.prev` and writes nothing under `dl.`; then the version check of the live `app.<hash>.js`. No pack, installers, Mac build or Discord post. Same owner approval as any publish.

`npm run publish:editor -- --notes "What changed"` (agent runs it when the owner says to release the editor). Before it runs, the owner approves the Russian list of changes and the English notes (the game's `Docs/Workflows/Release.md`, owner 2026-11-16):

1. Preflight: `ssh mac2019` (else "wake MacBook Pro 2019"), `ssh louditude`, signing key. Channel `full`: clean tree; version = next patch (`--minor`, `--version X.Y.Z`), newer than the published one.
2. `npm version` (full), lint, `test:updater`, `test:stem-apply`, `test:project-clear`, `test:lyrics`; a failure undoes the version bump.
3. `build:full` → `make-pack`; `build:light --dest .pack/light` (full), then `scripts/check-light-bundle.mjs` fails the publish (bump undone) if the Light build holds a PSARC / SNG archive key or names Rocksmith, Songsterr or PSARC outside an identifier (game ADR 0114, ADR 0115; `architecture/process-model.md` § Editions).
4. Full: commit `package.json` + lock as "Editor X: notes", tag `editor-vX` (not pushed).
5. Sign the manifest, write `.pack/app-pack/pack.json`.
6. In parallel: Windows NSIS here (`.pack/win.log`); on mac2019: tar of `package*.json`, `shell/`, `scripts/pack-mac.mjs`, `.pack/app-pack` (the pack byte for byte) → `~/net-test/editor-publish`, `npm ci --ignore-scripts` only when the lock changed, `caffeinate -i node scripts/pack-mac.mjs` with the portable Node (`.pack/mac.log`), DMG copied back. Both check that `app.asar` holds no `node_modules`.
7. Upload one tar (new blobs, installers, manifest, Light) → `sudo install-editor.sh`: blobs → installers → links → manifest (atomic `mv`) → Light swap → prune.
8. Check: manifest serial and signature, installer sizes, the Light `app.<hash>.js` named in `index.html` carries the version.
9. Full: post the release to the game's Discord server (`postToDiscord`): the version, the notes and links to both installers and the Light editor, through the webhook in `~/.louditude/discord-webhooks.json` (`editor`, else `builds`; game repo `Docs/Workflows/Release.md` § Discord). No webhook file = no post; a failed post only warns.

`--channel test [--no-mac]`: no clean-tree rule, no commit / tag / Light; installers under `/editor/test/`. An installed shell started with `LOUDITUDE_EDITOR_CHANNEL=test` follows it.

A failure after the commit keeps commit and tag; `--version X` with the tag on `HEAD` retries the same version.

`--rollback X`: the server's `history/X.json` re-signed with a new serial (so every shell takes it); Light goes back to `editor.prev` and the bad build is deleted (one step back only; a repeated rollback leaves Light as it is).

### Keys

`--init-keys` (done once, 2026-10-23) wrote `~/.louditude/keys/editor-pack-ed25519.pem` (primary) and `editor-pack-backup-ed25519.pem`, and their public halves into `shell/keys.cjs`. Shells trust both; publishing signs with the primary, or the backup when the primary file is gone. Losing both = every friend reinstalls once with a shell carrying new keys.

## Packaging (`package.json` → `build`)

- `files`: `shell/**`, `package.json`, `!**/node_modules/**/*` → `app.asar` ~32 KB; `npmRebuild: false`.
- `extraResources`: `.pack/app-pack` → `resources/app-pack`.
- `win.artifactName` `Louditude-Editor-${version}-win-${arch}.${ext}`, `mac.artifactName` `Louditude-Editor-${version}-${arch}.${ext}`, `nsis.guid` pinned to the GUID of the first appId, so a new installer still upgrades old installs after the appId changed to `com.louditude.editor` (2026-10-30).
- Installer ~89 MB (was ~245 MB with the old node_modules in the asar).
- App icon: the exe's own icon (Explorer, shortcuts) lives in the shell, so it changes only with a new installer. The window and taskbar icon is set in `electron/main.cjs` from the pack's `dist/favicon.ico`, so it reaches installed editors with an update.

## Gotchas

> [!GOTCHA] The stem engine hashes the lock files' **bytes** (`engine.js` `lockDigest`). `.gitattributes` pins `demucs-sidecar/locks/*.txt` to LF and `make-pack` refuses CRLF: a pack with other line endings would reinstall every user's engine (GBs).

> [!GOTCHA] The shell never registers `activate` and removes its `updater:*` IPC before handing over; it keeps an empty `window-all-closed` listener so closing the update window does not quit before the editor window exists (the pack's own listener quits on Windows / Linux).

> [!GOTCHA] Raise `SHELL_VERSION` (shell) and `MIN_SHELL` (publish) together whenever a pack needs the new shell — e.g. any Electron upgrade, since a pack runs on whatever Electron the installed shell has.

> [!GOTCHA] A custom Vue CLI mode (`--mode full`) defaults to `NODE_ENV=development`. `build:full` and `publish:editor` set `NODE_ENV=production` (since 2026-10-23; the Full edition had shipped Vue's development build, unhashed `js/app.js`). Both editions are now minified with hashed names (`js/app.<hash>.js`) and no source maps; the minifier may fold the version into a longer string ("Louditude Editor 0.2.2"), so a check that looks for `"<version>"` only works where the code uses the version on its own (the Light build does).

## Measured (2026-10-23, Windows)

Local server, pack with a changed `app.js`: 1.8 MB downloaded, the rest copied; the update window, then the editor titled with the new version; second start without the window (~2 s to the editor); unreachable server → the cached pack at once; `minShell` 2 → installer window, Continue → current pack; Skip mid-download → current pack, no `.part` left. From the downloaded pack the stem engine reported `ready` (same lock digest, no reinstall) and the Songsterr tools were found.

## Updater languages (2026-11-11)

The installed shell registry and `shell/locales/` include the fourteen languages en / es / de / fr / it / uk / pl / tr / pt / ja / ko / zh-Hans / zh-Hant / ru (five added 2026-11-19), matching the renderer. `zh` / zh-CN / zh-SG use Simplified Chinese; zh-Hant / zh-TW / zh-HK / zh-MO use Traditional Chinese (before 2026-11-19 they fell back to English). This source-only change was not packaged or published. See `architecture/localization.md` for the translation/font verification boundary.
