---
title: How to Run, Build and Package the Editor
type: workflow
status: stable
code:
  - package.json
  - public/index.html
  - vue.config.cjs
  - .env.full
  - electron/
  - scripts/
  - demucs-sidecar/
related:
  - architecture/process-model.md
  - architecture/stem-engine.md
  - testing/test-scripts.md
last_verified: 2026-12-19 @ af9670c (+ uncommitted: the Full host on dl.louditude.com); before: 2026-12-19 @ 81f054d (+ uncommitted: the built-in imports are gone, importers replace them)
---

# How to Run, Build and Package the Editor

**When:** first setup, daily development, or producing an installer.
**Prerequisites:** Node.js ≥ 22.12 (`engines`; Electron 45 and vue-i18n ask for it), npm. Full edition: nothing more; a dev run without FFmpeg gets it when an importer asks for audio from a link (`architecture/importers.md`), installers carry their own (`reference/third-party-licences.md`). No Python and no FFmpeg for stems: the stem engine installs its own on the first stem split (`architecture/stem-engine.md`).

## Steps

1. Install: `npm install` (the `canvas` dev dependency needs native build tools on some systems). It does not bring the Electron binary any more (since Electron 42): the first Electron start downloads it.
2. Pick a mode:

| Command | What it does |
|---|---|
| `npm run serve` | Light edition dev server (Vue CLI; URL printed, usually `http://localhost:8080`) |
| `npm run serve:full` | Full edition dev server on `127.0.0.1:8080` (no Electron) |
| `npm run electron:dev` | `serve:full` + Electron window pointed at it (`ELECTRON_DEV_SERVER_URL`), DevTools detached |
| `npm run build` / `build:light` | Light production build → `dist/` (Louditude Song Editor browser title) |
| `EDITOR_PUBLIC_PATH=/editor/ npm run build:light` | Light production build for the Louditude site's `/editor/` path; `../website/scripts/build-editor.ps1` sets this and copies the output |
| `npm run build:full` | Full production build (`NODE_ENV=production`, minified, no source maps) → `dist/` with relative asset paths |
| `npm run electron:start` | Electron over the existing `dist/` (run `build:full` first; the shell passes straight through to `electron/main.cjs` in dev) |
| `npm run pack:stage` | `build:full` → `scripts/make-pack.mjs` → the app pack in `.pack/app-pack` (`architecture/updates.md`) |
| `npm run electron:pack:win` | `pack:stage` → NSIS installer `release/Louditude-Song-Editor-<version>-win-x64.exe` (local test build; releases go through `publish:editor`) |
| `npm run electron:pack:linux` | On Linux: `pack:stage` → `release/Louditude-Song-Editor-<version>-linux-amd64.deb` and `…-linux-x86_64.AppImage` (needs `third-party/ffmpeg/linux-x64/ffmpeg`). Hand out the deb: its post-install (`build/linux/after-install.tpl`) writes an AppArmor profile that lets Chromium's sandbox create user namespaces; on Ubuntu 23.10+ the AppImage stops with "The SUID sandbox helper binary … is not configured correctly" unless started with `--no-sandbox`. Icons: `build/icons/` (game repo `tools/brand/make_icons.py`). From the Windows PC it runs in the `lt-build` WSL distro: the game repo's `tools/linux-build/build.sh editor` (game `Docs/Workflows/LinuxBuild.md`). Releases publish only the deb, built by `publish:editor` in the same WSL distro (`architecture/updates.md` § Publishing) |
| `npm run electron:pack:mac` | On a Mac: `pack:stage` → `scripts/pack-mac.mjs` → one universal app (Intel + Apple silicon), ad-hoc signed, in `release/mac/Louditude-Song-Editor-<version>-universal.dmg` |
| `npm run publish:editor -- --notes "…"` | Release: next version, commit + tag, checks, Windows installer here, DMG on MacBook Pro 2019 and the Linux deb in WSL `lt-build`, the signed pack, installers and download page to `dl.louditude.com/editor` (game ADR 0146), the Light web editor to `editor.louditude.com`. `--light-only` = Light alone; `--channel test [--no-mac] [--no-linux]`, `--rollback X`, `--rollback-light` (`architecture/updates.md` § Publishing) |
| `npm run lint` | ESLint via Vue CLI |

3. Full edition with stems, dev or packaged: nothing to prepare. The first stem split asks to download the engine (≈ 1 GB, ≈ 3.6 GB with NVIDIA GPU acceleration) into `~/.cache/music-editor/stem-engine/`; `npm run test:stems` does the same from the command line.
4. Packaging needs nothing per OS beyond electron-builder: only the sidecar's Python sources and lock files are shipped. The Mac app is built on a Mac (mac2019 builds it with a portable Node in `~/net-test/tools/` and `npm ci --ignore-scripts`, which skips the native build of the `canvas` dev dependency that only the tests use; electron-builder downloads its own Electron). It is ad-hoc signed, not notarized: on another Mac the first open is refused ("Apple could not verify…"); System Settings → Privacy & Security → **Open Anyway** opens it from then on.

electron-builder config lives in `package.json` → `build`: `appId com.louditude.editor`, product "Louditude Song Editor", files = the shell only (`shell/**`, `package.json`, no `node_modules`); `extraResources` = the staged app pack (`.pack/app-pack` → `resources/app-pack`: `dist/`, `electron/`, the node-side `src/` modules, alphaTab, the sidecar's Python and lock files; see `architecture/updates.md`); output `release/`. The installed app updates itself at start from the Full edition's host or another mirror (`architecture/updates.md` § Mirrors).

## Verify

- App opens with the intro dialog (Open / New / Import).
- Full edition: New song from one recording offers the split into stems. `npm run test:stems` passes.
- Both editions: the start screen's **Import** card opens the Import window (`architecture/importers.md`). To try the CDLC importer: `node importers/cdlc/build.mjs`, then drop `.pack/importers/cdlc/insomnia.cdlc-import.ltimporter` on the window.
- `npm run test:project-clear` passes; `node the CDLC verification tool/verify.mjs` passes on the local corpus.

## Pitfalls

> [!GOTCHA] `.env.full` is the only env file and sets just `VUE_APP_EDITION=full`. The edition is fixed at **build time**; switching requires a rebuild.

> [!GOTCHA] Do not open `dist/index.html` from a Light build in Electron: the Light build uses absolute `/` asset paths, which break under `file://`. Use `build:full`.

> [!GOTCHA] The public site's `/editor/` build needs `EDITOR_PUBLIC_PATH=/editor/`. A default Light build points assets at the origin root.

- `dist/`, `release/`, `examples/`, `demucs-sidecar/{.venv,build,dist}/` are git-ignored (the last three are leftovers of the PyInstaller sidecar, unused since 2026-10-23).
- Windows packaging uses `signAndEditExecutable: false`; macOS `identity: null`, no hardened runtime — installers are unsigned.
- Icons: `build/icon.ico` and `build/icon.icns`, written with `public/favicon.ico` and `src/assets/louditude-icon.png` by the game repo's `tools/brand/make_icons.py`. `scripts/after-pack.cjs` puts the `.ico`, the name and the version into the Windows exe with `resedit`, because `signAndEditExecutable` needs electron-builder's `winCodeSign` archive, and its symlinks do not unpack without Developer Mode.

> [!GOTCHA] An image in a template needs an `import` in the script: `<img src="@/assets/…">` stays a literal string in this build and shows a broken image.
