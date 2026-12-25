---
title: Desktop Updates & Publishing
type: system
status: stable
code:
  - shell/
  - scripts/pack-files.mjs
  - scripts/make-pack.mjs
  - scripts/publish-editor.mjs
  - scripts/editor-host.mjs
  - scripts/landing-page.mjs
  - landing/
  - scripts/pack-mac.mjs
  - scripts/server/install-editor.sh
  - scripts/test-updater.mjs
  - scripts/test-editor-host.mjs
  - package.json
  - vue.config.cjs
  - .gitattributes
related:
  - architecture/process-model.md
  - architecture/stem-engine.md
  - getting-started.md
  - testing/test-scripts.md
last_verified: 2026-12-23 @ 2160783 (notes of several lines); before: 2026-12-22 @ d359bda (+ uncommitted: the download page in the look of louditude.com); before: 2026-12-20 @ 3d76227 (+ uncommitted: the fixes of the bug hunt); before: 2026-12-20 @ 3d76227 (+ uncommitted: the name Song Editor); before: 2026-12-20 @ 2db74d5 (+ uncommitted: the public copy for GitHub); before: 2026-12-20 @ 58d59ea (+ uncommitted: no copy on Bunny); before: 2026-12-20 @ a5e3770 (1.0.0 live on dl.louditude.com); before: 2026-12-19 @ af9670c (+ uncommitted: the Full host on dl.louditude.com); before: 2026-12-19 @ 2fa9895 (0.5.0)
---

# Desktop Updates & Publishing

The installed Full edition is a **shell**: Electron plus a small loader (`shell/`). Everything else — the Vue build, the main-process code, the node-side `src/` modules, the stem engine's Python code — is an **app pack** the shell downloads at start from `https://dl.louditude.com/editor` (game ADR 0146; live since 1.0.0, 2026-12-19) or another mirror, checked against a manifest signed with our own Ed25519 key. Users install once; after that each publish reaches them on their next start, with no Apple / Microsoft signing (owner, 2026-10-23: "no standard update procedures, signatures and the rest"). One command publishes the pack, the Windows, Mac and Linux installers and the download page to that host, and the Light web editor to `editor.louditude.com`. Owner decisions and alternatives: game repo `Docs/Decisions/0050-editor-updates-from-signed-pack.md`, `0117-full-editor-on-its-own-host.md`, `0146-full-editor-on-the-main-domain.md`.

## Responsibilities

- `shell/main.cjs` — `package.json` `main`. Pins `userData` to `<appData>/Louditude Song Editor`, holds the single-instance lock, picks a mirror and checks the channel manifest, shows the update window, builds the new pack, then `require`s the best pack's `electron/main.cjs`. `SHELL_VERSION` 3 (Electron 45, editor 0.5.0, 2026-12-19; 2 = mirrors, 2026-11-22). Dev (`electron .` without `LOUDITUDE_EDITOR_UPDATE_URL` / `LOUDITUDE_EDITOR_MIRRORS_URL`) goes straight to `../electron/main.cjs`.
- `shell/updater-core.cjs` — everything without Electron: manifest signing / checking, the mirror list, pack choice, delta install, crash guard, pruning. Tested by `npm run test:updater`.
- `shell/update.html` + `shell/update-preload.cjs` — the update window (sandboxed): progress, Skip; or "Reinstall Louditude Song Editor" with the reason, Download and Continue (game `T-466`; shell 2 says "needs a new installer" without the reason). The game's look: Oswald from `shell/fonts/`, the colours of `src/styles/louditude.css` copied by hand. Its texts and the shell's error boxes are in `shell/locales/<lang>.json`, in the language picked in the editor (`<userData>/editor-language.json`), else the system's (`architecture/localization.md`).
- `shell/keys.cjs` — the two trusted public keys.
- `scripts/pack-files.mjs`, `scripts/make-pack.mjs` — what goes into a pack, staged in `.pack/app-pack`.
- `scripts/publish-editor.mjs` — the publish / rollback command. `scripts/editor-host.mjs` is the Full host: upload, clean-up, the checks; `scripts/landing-page.mjs` fills `landing/index.html` (the download page); `scripts/server/install-editor.sh` does the work on the VPS (puts Full's files in place, swaps the Light build).

**Not responsible for:** the stem engine download (→ `architecture/stem-engine.md`; it lives in `~/.cache/music-editor`, outside the packs), Light edition hosting config (game repo `tools/deploy/server/nginx/louditude.conf`), the site's mirror list (game repo `website/`, `Docs/Reference/WebsiteApi.md` § Song Editor mirrors).

## The app pack

The pack mirrors the repo layout, so every `__dirname` path in `electron/*.cjs` works unchanged in dev, from the built-in pack and from a downloaded one:

| Path | From |
|---|---|
| `package.json` | stub `{ name, private, version, type: "module" }` (`type` makes `src/**/*.js` ESM) |
| `dist/**` | `npm run build:full` (`publicPath './'`) |
| `electron/*.cjs` | main process, preload, importers' requests, audio from a link, stem IPC |
| `src/…` | node-side modules: followed from `NODE_ENTRIES` (what the IPC files `import()`) through relative imports |
| `demucs-sidecar/{demucs_sidecar/*.py, locks/*.txt, THIRD_PARTY_NOTICES.md}` | stem engine Python side (`stem-engine-ipc.cjs` `sidecarDir()` = `<pack>/demucs-sidecar`) |
| `pack.json` | the signed manifest the pack was published with (absent in local builds → serial 0) |

About 19 MB, 82 files (0.4.2 with the importers, 2026-12-19). No npm package is in it: the node side needs none since the the tab site code left. `make-pack` fails when dist/ is not a Full build, a lock file has CRLF, a node-side entry does not import from a copy of the pack outside the repo (a new npm import must be shipped by `scripts/pack-files.mjs` first), and `pack:stage` then when the pack holds an archive key or another product's name (`scripts/check-bundle.mjs`, game ADR 0145).

## Start-up (packaged shell)

1. Packs: built-in `resources/app-pack` and the downloaded ones of the shell's channel in `%LOCALAPPDATA%\Louditude Song Editor\app-packs\<serial>` (Windows) / `~/Library/Application Support/Louditude Song Editor/app-packs/<serial>` (Mac) / `~/.config/Louditude Song Editor/app-packs/<serial>` (Linux). The highest serial not marked bad wins; a pack downloaded on another channel (a test run) is ignored. A **local build** (built-in pack without `pack.json`, from `electron:pack:*`) runs its own code and checks nothing, unless `LOUDITUDE_EDITOR_UPDATE_URL`, `LOUDITUDE_EDITOR_MIRRORS_URL` or `LOUDITUDE_EDITOR_CHANNEL` is set.
2. The mirrors, in this order (§ Mirrors): the site's list, the last mirror that worked, the built-in one. For each, `GET <mirror>/<channel>/manifest.json?t=…` through an in-memory session (no HTTP cache), 4 s timeout; the first valid manifest not older than the newest serial already seen wins, and its mirror is remembered. Channel `full` unless `LOUDITUDE_EDITOR_CHANNEL`.
3. `decide`: newer serial (and not below one already seen on that channel, not bad) → **update**; its `minShell` above `SHELL_VERSION` → **installer** window ("Reinstall Louditude Song Editor": this version cannot update itself to X; link from the manifest, else `louditude.com/full-editor`; Continue keeps the current pack); else **none**. The same window comes when no mirror has a manifest this shell can read but one has a signed, newer one with a higher `format` (`error.tooNew`).
4. Update: the window shows "Updating Louditude Song Editor to X", the notes and "a of b MB". Each file is copied from a local pack when the same path has the same size and SHA-256, else downloaded from `<mirror>/files/<sha256>` of the same mirror (20 s stall timeout) and checked; a file that cannot be written (a full disk) fails the update like any other error (shell code: reaches players with a new installer; before 2026-12-20 the window stayed at its last number). All in `<serial>.part`, renamed when complete. Skip aborts and starts the current pack; closing the window quits; a failure shows for 2.5 s, then the current pack starts.
5. Launch: `state.json` gets `launch.pending`; the shell `require`s `<pack>/electron/main.cjs`. The editor window's creation closes the update window; its first `did-finish-load` clears `pending` and prunes packs (keeps the running one and the best one below it).

No network, a bad signature, a server error on every mirror: one log line per mirror and the best local pack. Log: `app-packs/updater.log` (200 KB, one `.old`).

### Mirrors

Shell 2 (game ADR 0117), so the editor survives losing its host:

1. **The site's list**: `GET https://louditude.com/api/editor/mirrors?t=…`, 3 s timeout, `{ "mirrors": [...] }` from `FULL_EDITOR_MIRRORS` in the site's environment (game repo `Docs/Reference/WebsiteApi.md`). Asked first because it is how a move is announced: a remembered host that still answers but no longer gets new versions would hide the move.
2. **The last mirror that worked**: `mirror` in `app-packs/state.json`, written with the manifest's serial. If the site has to drop the list, installed editors keep this one.
3. **The built-in list**: `BUILTIN_MIRRORS` in `shell/main.cjs`, `https://dl.louditude.com/editor` alone (game ADR 0146; installers up to 0.5.0 know only the old Bunny address, the first build of 1.0.0 both). Changes only with a new installer.

Duplicates are dropped; an address must be plain `http(s)://` without credentials, query or fragment, at most 300 characters; at most 8 come from the site (`mirrorUrl`, `parseMirrorList`, `mirrorOrder`). No signature on the list: every manifest and file is checked against `shell/keys.cjs`, so a wrong mirror can only fail to serve, and an old manifest (below the newest serial seen on the channel) is skipped like a dead mirror (`fetchManifestFromMirrors` `minSerial`), so a stale host cannot hold an install back. Moving the host = copy the folder to the new place (§ Host: every link in it is relative), put the new address first in `FULL_EDITOR_MIRRORS`, clear the site's config cache (game repo `Docs/Workflows/Deploy.md`), and set `FULL_EDITOR_URL` to the new download page.

Test switches: `LOUDITUDE_EDITOR_UPDATE_URL` = that one mirror only, no list; `LOUDITUDE_EDITOR_MIRRORS_URL` = another list address (a local file server in tests).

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
| `installers` | `{ win, mac, linux }` installer paths relative to the mirror the manifest came from (`installers/Louditude-Song-Editor-<version>-win-x64.exe`, `-universal.dmg`, `-linux-amd64.deb`), resolved by the shell for the installer window (by `process.platform`); `mac` / `linux` are missing in a `--no-mac` / `--no-linux` test publish. Shell 1 manifests carried absolute `dl.` links |

## Host

`https://dl.louditude.com/editor/` = `/srv/louditude/dl/editor` on the game's VPS (game ADR 0146; nginx: game repo `tools/deploy/server/nginx/louditude.conf`). Live since 1.0.0 (2026-12-19); before that the files were on Bunny alone.

| Path in the folder | What |
|---|---|
| `index.html`, `test/index.html` | the download page of the current full / test version (§ Download page), in English; the other languages beside it in `de/`, `uk/`, `zh-hant/`… |
| `assets/…` | the page's CSS (`landing.css`), script, fonts, paint strokes, icons (`landing/assets/`) |
| `files/<sha256>` | files of every kept pack, shared between versions |
| `<channel>/manifest.json` | current manifests (`full`, `test`) |
| `<channel>/history/<version>.json` | last 3 manifests per channel (rollback) |
| `installers/Louditude-Song-Editor-<version>-win-x64.exe` / `-universal.dmg` / `-linux-amd64.deb` | installers, versioned names |

Every link inside is relative, so the folder can move to another address as it is. `editor-host.mjs` sends files as one tar to `/tmp/louditude-editor`, where `install-editor.sh full` puts each one beside its place and renames it, so nobody downloads half a file. Clean-up after each publish (`pruneHost`): the current manifest and the 3 newest of the history per channel stay, by their serial, with every file and installer they name; `install-editor.sh full-remove` deletes the rest and refuses anything outside `files/`, `installers/` and the two histories.

**No copy anywhere else** (owner, 2026-12-20: Bunny holds only the importers' catalogue page, `architecture/importers.md`). While the VPS is down nobody can download or update the editor; an installed one starts with the version it has.

Light: `https://editor.louditude.com` = `/var/www/louditude/editor` on the VPS, the previous publish in `editor.prev`; nginx sends `no-cache` (`index.html` names the hashed scripts and must never be stale).

### Download page

`landing/index.html` is a template in the look of louditude.com since 2026-12-22 (before: Bootstrap 3), with its header and footer: `landing/assets/landing.css` holds the rules of the game repo's `website/public/css/louditude.css` that the page uses, under the same class names, and the fonts (Oswald, Dela Gothic One), paint strokes and icon are copies of the site's files. A change of the site's look is brought over by hand. Laid out as the site's Download page: `landing.js` shows one system at a time, the visitor's own first; `#windows`, `#mac` and `#linux` open one; without the script all three show. **Fourteen languages**, louditude.com's (2026-12-22): one page per file of `landing/texts/<language>.json` (`{{t.key}}` in the template; `**bold**` and `` `code` `` in a text), English at the top and the others in a folder named as in the site's addresses. A new text goes into all fourteen files; a missing one stops the publish. The header has the site's language menu, and the links to louditude.com keep the language. On the English page `language.js` sends a visitor to the browser's language; `?lang=en`, which the menu's English link carries, stays in English, and nothing is stored in the browser. The sentences the site's Download page has too are the site's translations; the release notes stay in English. After a change of the Japanese, Korean or Traditional Chinese texts run the game repo's `python tools/website/brand/make_cjk_fonts.py editor` (needs `brotli`): it cuts their heading fonts to the characters used. `scripts/landing-page.mjs` fills the version, date, notes (lines with `- ` become a list), the Windows, macOS and Linux download buttons with file names and sizes and a test banner, and refuses a page or notes naming a game, a store or a tab site (`BANNED_IN_RELEASE_TEXT`: the source format, the tab site, CDLC, Ubisoft, "official"; release texts say "CDLC and tabs"). It has the Windows SmartScreen note, the Mac how-to (same steps as the game's Download page), the Linux `sudo apt install ./….deb` line, what the installed editor adds over Light, and links to the importers, Light and `louditude.com` (How to Play, News, Download, Discord, Legal). `<meta name="robots" content="noindex">`: people come from `louditude.com/full-editor`, which leads here. "See the importers" opens the catalogue (`importers/home.json`). `node scripts/landing-page.mjs` writes a sample to `.pack/landing-preview/`; look at it through a web server (`python -m http.server`), from `file://` the browser refuses the strokes' masks and the buttons are plain rectangles. The fonts are in `landing/assets/` (the site's cuts, OFL), never Google Fonts: the game's Privacy Policy promises it (2026-12-22). A change of the page alone goes out with `npm run publish:editor -- --page-only` (`--channel test` too): the page of the published manifest, no new version, no clean-tree rule.

## Publishing

`npm run publish:editor -- --light-only --notes "What changed"`: the Light web editor alone. Clean tree, next patch version (`--version`, `--minor` work), lint and the `test:stem-apply` / `test:project-clear` / `test:lyrics` tests, `build:light --dest .pack/light`, `assertClean` (no archive key and no the source format / the tab site / CDLC anywhere, `scripts/check-bundle.mjs`), commit "Editor X (Light only): notes" + tag `editor-vX` (not pushed), one tar with `light/` → `sudo install-editor.sh light X`, which swaps `editor` ↔ `editor.prev`; then the version check of the live `app.<hash>.js`. No pack, installers, Mac build or Discord post. Same owner approval as any publish.

`node scripts/publish-editor.mjs --notes "$(cat notes.txt)"` for notes of several lines (on Windows `npm run` cuts them after the first line, seen 2026-12-23), or `npm run publish:editor -- --notes "What changed"` (agent runs it when the owner says to release the editor). Before it runs, the owner approves the Russian list of changes and the English notes (the game's `Docs/Workflows/Release.md`, owner 2026-11-16):

1. Preflight: notes free of banned words (§ Download page), `ssh louditude`, `ssh mac2019` (else "wake MacBook Pro 2019"), the WSL distro `lt-build` starts (unless `--no-linux`), signing key. Channel `full`: clean tree; version = next patch (`--minor`, `--version X.Y.Z`), newer than the one published on the host, or the same one when its tag is on `HEAD` (to finish a publish that stopped, or to replace a release nobody has yet, as 1.0.0 on 2026-12-20: installed editors take it by its newer serial).
2. `npm version` (full), lint, `test:updater`, `test:editor-host`, `test:stem-apply`, `test:project-clear`, `test:lyrics`; a failure undoes the version bump.
3. `build:full` → `make-pack`; `build:light --dest .pack/light` (full), then `scripts/check-bundle.mjs` fails the publish (bump undone) if the Light build holds an archive key or the words the source format, the tab site or CDLC anywhere; the Full pack is checked the same way right after `make-pack` (game ADR 0114, 0117, 0145; `architecture/importers.md` § What the editor may not carry).
4. Full: commit `package.json` + lock as "Editor X: notes", tag `editor-vX` (not pushed).
5. Sign the manifest (`minShell` = `MIN_SHELL` 3), write `.pack/app-pack/pack.json`; render the download page once to catch a banned word before the builds.
6. In parallel: Windows NSIS here (`.pack/win.log`); on mac2019: tar of `package*.json`, `shell/`, `scripts/pack-mac.mjs`, `.pack/app-pack` (the pack byte for byte) → `~/net-test/editor-publish`, `npm ci --ignore-scripts` only when the lock changed, `caffeinate -i node scripts/pack-mac.mjs` with the portable Node (`.pack/mac.log`), DMG copied back; in WSL `lt-build` (as root): the game repo's `tools/linux-build/build.sh editor-publish X` syncs `music-editor` and the staged `.pack/app-pack` into the distro's own disk, `npm ci` only when the lock changed, `electron-builder --linux deb` with the version (`.pack/linux.log`), the deb copied back to `.pack/linux/` (game ADR 0119). Windows and Mac check that `app.asar` holds no `node_modules`. Only the deb is published: the AppImage needs `--no-sandbox` on Ubuntu 23.10+, the deb writes an AppArmor profile instead (`getting-started.md`).
7. Upload to the host: the files it does not have yet, installers and `history/<version>.json`; then `manifest.json`, the download page and its assets, so an editor that sees the manifest finds everything. Full: then Light, one tar → `install-editor.sh light X`.
8. Check (`checkHost`, as a player gets it): the manifest with the new serial and signature, the page with the version, the installer sizes; the Light `app.<hash>.js` named in `index.html` carries the version (full). Then the clean-up (a failure only warns).
9. Full: post the release to the game's Discord server (`postToDiscord`): the version, the notes, a link to the download page and one to the Light editor, through the webhook in `~/.louditude/discord-webhooks.json` (`editor`, else `builds`; game repo `Docs/Workflows/Release.md` § Discord). No webhook file = no post; a failed post only warns. `--no-discord` leaves the post out (the owner tests the release first).

`--channel test [--no-mac] [--no-linux]`: no clean-tree rule, no commit / tag / Light; version `X.Y.Z-test.<serial>`, page at `dl.louditude.com/editor/test/`. An installed shell started with `LOUDITUDE_EDITOR_CHANNEL=test` follows it.

A failure after the commit keeps commit and tag; `--version X` with the tag on `HEAD` retries the same version.

`--rollback X`: the host's `full/history/X.json` re-signed with a new serial (so every shell takes it), written as the manifest and back into history, the download page shows X again; Light goes back to `editor.prev` and the bad build is deleted (`install-editor.sh light-rollback`; one step back only, a repeated rollback leaves Light as it is). `--rollback-light`: only that Light step.

### Keys

`--init-keys` (done once, 2026-10-23) wrote `~/.louditude/keys/editor-pack-ed25519.pem` (primary) and `editor-pack-backup-ed25519.pem`, and their public halves into `shell/keys.cjs`. Shells trust both; publishing signs with the primary, or the backup when the primary file is gone. Losing both = every friend reinstalls once with a shell carrying new keys.

## Packaging (`package.json` → `build`)

- `files`: `shell/**`, `package.json`, `!**/node_modules/**/*` → `app.asar` ~32 KB; `npmRebuild: false`.
- `extraResources`: `.pack/app-pack` → `resources/app-pack`.
- `win.artifactName` `Louditude-Song-Editor-${version}-win-${arch}.${ext}`, `mac.artifactName` `Louditude-Song-Editor-${version}-${arch}.${ext}`, `linux.artifactName` `Louditude-Song-Editor-${version}-linux-${arch}.${ext}` (deb arch `amd64`), `deb.packageName` `louditude-editor` (without it the package took `name` from `package.json`, `editor`, which is a Debian virtual package that nano and vim provide), `nsis.guid` pinned to the GUID of the first appId, so a new installer still upgrades old installs after the appId changed to `com.louditude.editor` (2026-10-30).
- Installer ~89 MB (was ~245 MB with the old node_modules in the asar).
- App icon: the exe's own icon (Explorer, shortcuts) lives in the shell, so it changes only with a new installer. The window and taskbar icon is set in `electron/main.cjs` from the pack's `dist/favicon.ico`, so it reaches installed editors with an update.

## Gotchas

> [!GOTCHA] The stem engine hashes the lock files' **bytes** (`engine.js` `lockDigest`). `.gitattributes` pins `demucs-sidecar/locks/*.txt` to LF and `make-pack` refuses CRLF: a pack with other line endings would reinstall every user's engine (GBs).

> [!GOTCHA] The shell never registers `activate` and removes its `updater:*` IPC before handing over; it keeps an empty `window-all-closed` listener so closing the update window does not quit before the editor window exists (the pack's own listener quits on Windows / Linux).

> [!GOTCHA] The first release with shell 3 reaches installed editors (shell 2, Electron 34) as the **installer** window, not as an update: every player downloads and runs the installer once. Continue keeps the version they have.

> [!GOTCHA] Shell 2 shows its own old text in that window, and the release notes under the title. 0.5.0, the first release with shell 3, starts its notes with the reason; keep such a first line until few players are left on 0.4.2 (only the newest notes are shown).

> [!GOTCHA] `product`, `channel`, `serial`, `version` and `format` keep their names and meaning in every future manifest, and the outer `{ body, sig }` too: an old shell reads them to know that it must ask for a reinstall.

> [!GOTCHA] Raise `SHELL_VERSION` (shell) and `MIN_SHELL` (publish) together whenever a pack needs the new shell — e.g. any Electron upgrade, since a pack runs on whatever Electron the installed shell has.

> [!GOTCHA] A custom Vue CLI mode (`--mode full`) defaults to `NODE_ENV=development`. `build:full` and `publish:editor` set `NODE_ENV=production` (since 2026-10-23; the Full edition had shipped Vue's development build, unhashed `js/app.js`). Both editions are now minified with hashed names (`js/app.<hash>.js`) and no source maps; the minifier may fold the version into a longer string ("Louditude Song Editor 0.2.2"), so a check that looks for `"<version>"` only works where the code uses the version on its own (the Light build does).

## Measured (2026-10-23, Windows)

Local server, pack with a changed `app.js`: 1.8 MB downloaded, the rest copied; the update window, then the editor titled with the new version; second start without the window (~2 s to the editor); unreachable server → the cached pack at once; `minShell` 2 → installer window, Continue → current pack; Skip mid-download → current pack, no `.part` left. From the downloaded pack the stem engine reported `ready` (same lock digest, no reinstall) and the the tab site tools were found.

## Measured (2026-11-22, Windows, the real host)

`publish:editor --channel test` (with the Mac): 121 pack files (23.2 MB), the 88 MB exe and the 186 MB DMG uploaded to Bunny in a few minutes; the download page at `/test/index.html`. A scratch copy of the unpacked test build whose built-in pack was re-signed with a lower serial and lost `dist/index.html` and `dist/js/app.*.js`, with a local mirror list whose first entry was dead: the list was asked, the dead mirror failed at once (`net::ERR_UNSAFE_PORT`), the update came from Bunny in 5 s with the missing files downloaded, the editor window opened with the test version, `state.json` remembered the Bunny mirror. Then with the list address down: 2 s, the remembered mirror, `none`. Then with a first mirror that never answers (`10.255.255.1`): timed out after 4 s, Bunny next. Not run: the installer window with a relative link (`minShell` above the shell), an install from the DMG.

## Measured (2026-11-23, Linux, the real host)

Ubuntu 24.04 laptop, the deb of a `--channel test` publish installed from Bunny with `apt install` (it replaced a hand-installed `editor` 0.3.2 package). Channel test: the shell asked Bunny (`none`, same serial) and opened the editor. Then Full 0.4.0 published and the same install started without `LOUDITUDE_EDITOR_CHANNEL`: `update` → `installed 0.4.0` → the editor started from `~/.config/Louditude Song Editor/app-packs/1795441068`, about 20 s with the download. The site's mirror list was not live yet, so the built-in Bunny address answered.

## Measured (2026-12-19, Electron 45.8.2, shell 3, nothing published)

Electron 34.5.8 → 45.8.2 (34 had its last release in June 2025; 43 to 45 are supported now). electron-builder stays at 25.1.8 and packs it on all three systems. Local builds of 0.4.2 from the same pack:

| Installer | Electron 34 | Electron 45 |
|---|---|---|
| Windows `.exe` | 92.5 MB | 124.9 MB |
| macOS `.dmg` (universal) | 194.7 MB | 237.7 MB |
| Linux `.deb` | 84.2 MB | 99.8 MB |

- The packaged app was started on Windows 11, on the Intel MacBook (macOS 15.6) and in WSL (Ubuntu 24.04): start page, preload bridge, stem engine status. On Windows and the Mac it also took an update from the real mirror and started it.
- On Windows with the same pack: importers installed, updated and run, a song played, saved and opened again, a song split into stems on the GPU, `tests/importer-sandbox.cjs` on both editions.
- Not run: the installers themselves (the unpacked apps were started), an Apple Silicon Mac, a Linux desktop, a stem split on macOS and Linux, a real YouTube download.
- macOS 12 is not supported any more (`LSMinimumSystemVersion` 13.0); the download page says so.
- Since Electron 42 `npm install` does not download the Electron binary; the first `npx electron` / `npm run electron:dev` does. electron-builder downloads its own, so `npm ci --ignore-scripts` on the Mac still works.

## Updater languages (2026-11-11)

The installed shell registry and `shell/locales/` include the fourteen languages en / es / de / fr / it / uk / pl / tr / pt / ja / ko / zh-Hans / zh-Hant / ru (five added 2026-11-19), matching the renderer. `zh` / zh-CN / zh-SG use Simplified Chinese; zh-Hant / zh-TW / zh-HK / zh-MO use Traditional Chinese (before 2026-11-19 they fell back to English). This source-only change was not packaged or published. See `architecture/localization.md` for the translation/font verification boundary.
