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
last_verified: 2026-11-23 @ 027fa78 (electron:pack:linux built in WSL; publish:editor to Bunny with the Linux deb, game ADR 0117 / 0119)
---

# How to Run, Build and Package the Editor

**When:** first setup, daily development, or producing an installer.
**Prerequisites:** Node.js ≥ 18 (`engines`), npm. Full edition: nothing more; a dev run without FFmpeg gets it from the Songsterr dialog (`flows/import-songsterr.md`), installers carry their own (`reference/third-party-licences.md`). No Python and no FFmpeg for stems: the stem engine installs its own on the first stem split (`architecture/stem-engine.md`).

## Steps

1. Install: `npm install` (the `canvas` dev dependency needs native build tools on some systems).
2. Pick a mode:

| Command | What it does |
|---|---|
| `npm run serve` | Light edition dev server (Vue CLI; URL printed, usually `http://localhost:8080`) |
| `npm run serve:full` | Full edition dev server on `127.0.0.1:8080` (no Electron) |
| `npm run electron:dev` | `serve:full` + Electron window pointed at it (`ELECTRON_DEV_SERVER_URL`), DevTools detached |
| `npm run build` / `build:light` | Light production build → `dist/` (Louditude Editor browser title) |
| `EDITOR_PUBLIC_PATH=/editor/ npm run build:light` | Light production build for the Louditude site's `/editor/` path; `../website/scripts/build-editor.ps1` sets this and copies the output |
| `npm run build:full` | Full production build (`NODE_ENV=production`, minified, no source maps) → `dist/` with relative asset paths |
| `npm run electron:start` | Electron over the existing `dist/` (run `build:full` first; the shell passes straight through to `electron/main.cjs` in dev) |
| `npm run pack:stage` | `build:full` → `scripts/make-pack.mjs` → the app pack in `.pack/app-pack` (`architecture/updates.md`) |
| `npm run electron:pack:win` | `pack:stage` → NSIS installer `release/Louditude-Editor-<version>-win-x64.exe` (local test build; releases go through `publish:editor`) |
| `npm run electron:pack:linux` | On Linux: `pack:stage` → `release/Louditude-Editor-<version>-linux-amd64.deb` and `…-linux-x86_64.AppImage` (needs `third-party/ffmpeg/linux-x64/ffmpeg`). Hand out the deb: its post-install (`build/linux/after-install.tpl`) writes an AppArmor profile that lets Chromium's sandbox create user namespaces; on Ubuntu 23.10+ the AppImage stops with "The SUID sandbox helper binary … is not configured correctly" unless started with `--no-sandbox`. Icons: `build/icons/` (game repo `tools/brand/make_icons.py`). From the Windows PC it runs in the `lt-build` WSL distro: the game repo's `tools/linux-build/build.sh editor` (game `Docs/Workflows/LinuxBuild.md`). Releases publish only the deb, built by `publish:editor` in the same WSL distro (`architecture/updates.md` § Publishing) |
| `npm run electron:pack:mac` | On a Mac: `pack:stage` → `scripts/pack-mac.mjs` → one universal app (Intel + Apple silicon), ad-hoc signed, in `release/mac/Louditude-Editor-<version>-universal.dmg` |
| `npm run publish:editor -- --notes "…"` | Release: next version, commit + tag, checks, Windows installer here, DMG on MacBook Pro 2019 and the Linux deb in WSL `lt-build`, the signed pack, installers and download page to the Full edition's host (Bunny, game ADR 0117), the Light web editor to `editor.louditude.com`. `--light-only` = Light alone; `--channel test [--no-mac] [--no-linux]`, `--rollback X`, `--rollback-light` (`architecture/updates.md` § Publishing) |
| `npm run lint` | ESLint via Vue CLI |

3. Full edition with stems, dev or packaged: nothing to prepare. The first stem split asks to download the engine (≈ 1 GB, ≈ 3.6 GB with NVIDIA GPU acceleration) into `~/.cache/music-editor/stem-engine/`; `npm run test:stems` does the same from the command line.
4. Packaging needs nothing per OS beyond electron-builder: only the sidecar's Python sources and lock files are shipped. The Mac app is built on a Mac (mac2019 builds it with a portable Node in `~/net-test/tools/` and `npm ci --ignore-scripts`, which skips the native build of the `canvas` dev dependency that only the tests use; electron-builder downloads its own Electron). It is ad-hoc signed, not notarized: on another Mac the first open is refused ("Apple could not verify…"); System Settings → Privacy & Security → **Open Anyway** opens it from then on.

electron-builder config lives in `package.json` → `build`: `appId com.louditude.editor`, product "Louditude Editor", files = the shell only (`shell/**`, `package.json`, no `node_modules`); `extraResources` = the staged app pack (`.pack/app-pack` → `resources/app-pack`: `dist/`, `electron/`, the node-side `src/` modules, alphaTab, the sidecar's Python and lock files; see `architecture/updates.md`); output `release/`. The installed app updates itself at start from the Full edition's host or another mirror (`architecture/updates.md` § Mirrors).

## Verify

- App opens with the intro dialog (Open / New / Import PSARC).
- Full edition: PSARC import step 2 shows "Split mix into stems (Drums, Bass, Vocals, Guitar, Piano, Other)". `npm run test:stems` passes.
- Light edition: the start screen shows **Import CDLC** and **Import Online** cards ("… · Full version only") in place of the PSARC and Songsterr cards; a click opens "Full version only" with a link to `https://louditude.com/full-editor`, the main site's page that links to the desktop editor (`architecture/process-model.md` § Locked Full features).
- `npm run test:project-clear` passes; `node tools/psarc-verify/verify.mjs` passes on the local corpus.

## Pitfalls

> [!GOTCHA] `.env.full` is the only env file and sets just `VUE_APP_EDITION=full`. The edition is fixed at **build time**; switching requires a rebuild.

> [!GOTCHA] Do not open `dist/index.html` from a Light build in Electron: the Light build uses absolute `/` asset paths, which break under `file://`. Use `build:full`.

> [!GOTCHA] The public site's `/editor/` build needs `EDITOR_PUBLIC_PATH=/editor/`. A default Light build points assets at the origin root.

- `dist/`, `release/`, `examples/`, `demucs-sidecar/{.venv,build,dist}/` are git-ignored (the last three are leftovers of the PyInstaller sidecar, unused since 2026-10-23).
- Windows packaging uses `signAndEditExecutable: false`; macOS `identity: null`, no hardened runtime — installers are unsigned.
- Icons: `build/icon.ico` and `build/icon.icns`, written with `public/favicon.ico` and `src/assets/louditude-icon.png` by the game repo's `tools/brand/make_icons.py`. `scripts/after-pack.cjs` puts the `.ico` into the Windows exe with `resedit`, because `signAndEditExecutable` needs electron-builder's `winCodeSign` archive, and its symlinks do not unpack without Developer Mode.

> [!GOTCHA] An image in a template needs an `import` in the script: `<img src="@/assets/…">` stays a literal string in this build and shows a broken image.
