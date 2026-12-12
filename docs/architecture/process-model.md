---
title: Process Model, Editions & Platform Adapters
type: system
status: stable
code:
  - src/main.js
  - src/App.vue
  - src/components/AppHeader.vue
  - src/components/Modals/FullVersionOnly.vue
  - src/platform/
  - electron/
  - shell/main.cjs
  - vue.config.cjs
  - .env.full
  - src/utils/assetBaseUrl.js
related:
  - flows/import-songsterr.md
  - architecture/stem-engine.md
  - architecture/project-store.md
  - getting-started.md
last_verified: 2026-12-08 @ 16f0e8f (+ uncommitted: edition name on the start page)
---

# Process Model, Editions & Platform Adapters

The editor is one Vue 3 + Vuetify 3 single-page app built in two **editions** from the same source. **Light** runs in any browser. **Full** is the same bundle inside an Electron window, plus the stem engine (a Python sidecar installed on first use, `architecture/stem-engine.md`). Everything that differs between editions is behind a small dependency-injection seam in `src/platform/`.

## Responsibilities

- `src/main.js` — bootstrap: `initPlatform()` → `createApp(App)` → `installPlatformOnApp(app)` → Vuetify → mount `#app`.
- `src/App.vue` — root layout (`AppHeader`, `AppContent` with the track lanes, `SongChecklist`; `architecture/ui-theme.md`) and owner of every modal's visibility; drives PSARC import, the start-beat-shift dialog promise and the stem split after an import (`StemSplit`, `architecture/stem-engine.md`); opens the Part window of a part made from another (`openGeneratedPart`, `flows/piano-from-guitar.md`).
- `src/platform/` — edition detection and adapters.
- `shell/main.cjs` — the installed app's entry (`package.json` `main`): checks for a newer app pack, then runs the pack's `electron/main.cjs` (`architecture/updates.md`). In dev it passes straight through.
- `electron/main.cjs` — Electron main process: window, right-click edit menu, IPC handlers.
- `electron/songsterr-ipc.cjs` — Songsterr import IPC handlers (network, `yt-dlp`, `ffmpeg`); loads `src/songsterr/*` at run time (`flows/import-songsterr.md`).
- `electron/stem-engine-ipc.cjs` — stem separation IPC (`stems:*`); loads `src/stemEngine/engine.js` at run time (`architecture/stem-engine.md`).
- `electron/preload.cjs` — `contextBridge` API `window.musicEditorShell`.

**Not responsible for:** project data (→ `architecture/project-store.md`), stem engine internals (→ `architecture/stem-engine.md`).

## Key types

| Symbol | File | Role |
|---|---|---|
| `EDITION`, `isFullEdition`, `isLightEdition` | `src/platform/edition.js` | `'full'` iff `process.env.VUE_APP_EDITION === 'full'` (build-time), else `'light'` |
| `EDITION_NAME` | `src/platform/edition.js` | `'Full'` / `'Light'`, shown on the start page next to "Song editor"; a product name, not translated |
| `initPlatform`, `getPlatform`, `PLATFORM_KEY` | `src/platform/registry.js` | Creates the adapter set once; `getPlatform()` throws if not initialized |
| `installPlatformOnApp`, `usePlatform` | `src/platform/index.js`, `usePlatform.js` | Exposes adapters as `this.$platform` and via `inject` |
| `PlatformAdapters` (JSDoc) | `src/platform/types.js` | `{ stemEngine, bulkQueue, fs, psarcImport }` |
| `createWebAdapters` | `src/platform/adapters/web.js` | Light edition |
| `createDesktopAdapters` | `src/platform/adapters/desktop.js` | Full edition |
| `isElectronStemSplitAvailable`, `getStemBridge` | `src/platform/electronShell.js` | `window.musicEditorShell.stems` exists / returns it (or `null`) |
| `isElectronSongsterrAvailable`, `getSongsterrBridge` | `src/platform/electronShell.js` | `window.musicEditorShell.songsterr` exists / returns it (or `null`) |
| `requireFullVersion`, `isFullFeatureLocked`, `FULL_FEATURES`, `fullVersionPrompt`, `FULL_EDITOR_URL` | `src/platform/fullVersionGate.js` | Locked Full features in the Light edition (see "Locked Full features") |
| `FullVersionOnly` | `src/components/Modals/FullVersionOnly.vue` | The "Full version only" dialog, rendered once by `App.vue`, bound to `fullVersionPrompt` |

## Editions

| | Light | Full |
|---|---|---|
| Build | `npm run build` / `serve` (`vue.config.cjs` sets `VUE_APP_EDITION=light` when nothing else did) | `npm run build:full` / `serve:full` (`--mode full` loads `.env.full` → `VUE_APP_EDITION=full`; `build:full` sets `NODE_ENV=production`: a custom mode defaults to development, so the Full edition shipped Vue's development build until 2026-10-23, 7.8 MB of vendor code with dev warnings instead of 2.9 MB) |
| Runs in | Browser (`editor.louditude.com`, published with the Full edition) | Electron: the installed shell runs the newest app pack (`architecture/updates.md`) |
| Version | Next to the name in the header (`AppHeader.vue`, kept visible on a narrow window) and in the window / tab title `Louditude Editor <version>` (`VUE_APP_VERSION`, set in `vue.config.cjs` from `EDITOR_VERSION` or `package.json`) | same |
| Source maps | none (`productionSourceMap: false`; the Light site published them with the full sources until 2026-10-23) | none |
| `publicPath` | `/` by default; `EDITOR_PUBLIC_PATH` can set `/editor/` for the public site | `./` for `build` (file:// loading); `/` for `serve` (see `vue.config.cjs`) |
| Adapters | `createWebAdapters` | `createDesktopAdapters` |
| Import PSARC / Songsterr | since 2026-11-22 two start-screen cards in their place, **Import CDLC** "A custom song file · Full version only" (`intro.cdlc`) and **Import Online** "Tabs and audio from online services · Full version only" (`intro.online`), naming no product (game ADR 0117); a click or a dropped `.psarc` opens "Full version only"; Lyrics → Import has no archive item (`EditLyrics.vue` `light`); since 2026-11-20 none of the importer code is in the build (`src/psarc/`, `src/sng/` and their archive keys; game ADR 0114), `publish:editor` checks it (`scripts/check-light-bundle.mjs`) | `ImportPsarc.vue`, `PsarcImportService` and the lyrics importer load on demand (`App.importPsarcComponent`, `loadPsarcImportService`; `EditLyrics.vue` `loadPsarcLyrics`) |
| PSARC "Split mix into stems" / "Split guitars by part" | shown unchecked and enabled (a click opens "Full version only", never toggles) | shown when `isFullEdition() && isElectronStemSplitAvailable()` |
| Songsterr modal | the modal and the importer are not in the build (until 2026-11-20 they were, as lazy chunks on the site: see the gotcha below), and `App.vue` renders no `<ImportSongsterr>` (it did, with an undefined component: a Vue warning on every start) | two cards, **Import PSARC** and **Import Songsterr**; `ImportSongsterr.vue` loaded with `defineAsyncComponent` only when `VUE_APP_EDITION === "full"` (`App.importSongsterrComponent`), `SongsterrImportService` through `loadSongsterrImportService`; the Songsterr card shown when `isElectronSongsterrAvailable()` |
| Toolbar exit / debug buttons | Website link; debug buttons hidden | Debug buttons; no website link |

## Locked Full features (Light edition)

Owner's request (2026-10-11): Full features are not hidden in the browser build, they are shown, and using one opens the **Full version only** dialog: "Sorry, *feature* is not available in the Light version. This feature is part of the full version. The full version is completely free, but it has to be installed on your PC or Mac. Download it from our website: louditude.com/full-editor." with **Close** / **Open the website** (the middle line `fullVersion.free` since 2026-11-22, owner: "say it is free but needs installing"). The link is `FULL_EDITOR_URL` = `https://louditude.com/full-editor` (new tab), the main site's page about the desktop editor (until 2026-11-22 it held the two downloads; now one line with a link to the Full edition's own host, or "coming back soon" while the link is not set: game ADR 0117); the editor itself lives on `editor.louditude.com`. Until 2026-11-09 it pointed to `louditude.com/discord` (owner: the site, not Discord).

| Control | Where | Gate |
|---|---|---|
| **Import CDLC** (start screen card, a `.psarc` dropped on it) | `IntroModal.vue` (`light` → `intro.cdlc` card), `App.openImportPsarc` / `onDropPsarc`, `EditLyrics.vue` `pickPsarcFile` (Full only) | `requireFullVersion(FULL_FEATURES.cdlcImport)` ("CDLC import") before the modal / file dialog; was `psarcImport` until 2026-11-22 (owner 2026-10-23: "close PSARC import in Light like Songsterr") |
| **Import Online** (start screen card) | `IntroModal.vue` (`light` → `intro.online` card), `App.openImportSongsterr` | `requireFullVersion(FULL_FEATURES.onlineImport)` ("import from online services") before the modal; was `songsterrImport` until 2026-11-22 |
| **Split mix into stems** (PSARC step 2) | `ImportPsarc.vue` `stemSplitLocked`, `onStemSplitClick` | click captured on the checkbox; `requireFullVersion(FULL_FEATURES.stemSplit)`, `preventDefault` keeps it unchecked |

`requireFullVersion(feature)` returns `true` in the Full edition (the caller goes on); in Light it opens the dialog through the reactive `fullVersionPrompt` and returns `false`. Only the controls are shown; the importers themselves (PSARC, SNG, Songsterr) are not in the Light build at all (owner 2026-11-20, game ADR 0114): the Light site is public, and the PSARC / SNG archive keys must not be served from it. Since 2026-11-22 (game ADR 0117) the Light build also names no other product: none of its texts says Rocksmith, Songsterr or PSARC, the Full-only messages are stripped from its translations (`architecture/localization.md`), its third-party notices leave out the Full-only importers (`scripts/third-party-notices.cjs` `fullOnly`), and `scripts/check-light-bundle.mjs` fails the publish on any of those words outside an identifier. "CDLC" is allowed: it is the community's word for a custom song, not a product. The debug buttons (Debug Timing / Debug Colors) are developer tools and stay hidden in Light. A Full build without the Electron bridge (`serve:full` in a browser) still hides these controls: they are not locked there, just unavailable.

Since 2026-10-29 (owner) a locked control looks like any other: **no lock icon, not dimmed, not disabled**; only the click tells (the dialog itself keeps its lock icon). New locked feature: add its name to `FULL_FEATURES`, show the control when `isFullFeatureLocked()`, keep it enabled, and call `requireFullVersion` before the feature runs (for a toggle, cancel the click so it never changes state).

> [!GOTCHA] Full-only code is left out with `process.env.VUE_APP_EDITION === "full" ? () => import(…) : null`: webpack folds the condition and never sees the `import()`. That works only when the variable is defined. Without it (the Light build before 2026-11-20) Vue CLI's `process.env` object has no `VUE_APP_EDITION`, the condition stays a run-time check, and every Full-only module still lands on the site as a lazy chunk (the Songsterr modal did in 0.3.1; the PSARC / SNG code and keys were even in `app.js`, imported statically). `vue.config.cjs` therefore always names the edition, and `scripts/check-light-bundle.mjs` fails the publish when a key shows up in the Light build. A new Full-only importer: same pattern, never a plain `import`, never an unconditional `import()`.

> [!GOTCHA] Do not lock a toggle by ignoring `update:model-value`: the model stays `false`, Vue does not re-render, and the native checkbox stays visibly ticked. Cancel the click instead (`@click.capture` + `preventDefault`, as in `ImportPsarc.vue`).

## Adapter surface (what is actually used)

| Adapter | Light | Full | Used by |
|---|---|---|---|
| `psarcImport.onAfterMainAudioImported` | no-op | no-op | `importPsarc`, `importSongsterr` |
| `psarcImport.onImportComplete` | no-op | no-op | `importPsarc` |
| `stemEngine` | unavailable (throws) | stub, `isAvailable: false` | nothing |
| `bulkQueue` | sequential loop | sequential loop | nothing |
| `fs.pickFiles` / `pickDirectory` | `<input type=file>` / `showDirectoryPicker` | stubs | nothing |

> [!GOTCHA] Only `psarcImport` hooks are called, and both are no-ops in both editions since the stem split moved after the import (2026-10-23). `stemEngine`, `bulkQueue` and `fs` are scaffolding with no callers (stem separation uses the `stems` bridge directly from `StemSplit.vue`); file dialogs use `openFileDialog` in `src/utils/domHelpers.js` in both editions.

`PsarcImportService` must never import Electron: App.vue passes `{ ...this.$platform.psarcImport, confirmStartBeatShift }` as `hooks`.

## Electron main process

Packaged, `electron/main.cjs` runs from the app pack the shell picked (`resources/app-pack` or a downloaded one in the user's app data), never from `app.asar`; every path in `electron/*.cjs` is relative to `__dirname`, so it works the same in all three places. Window: 1280×800 (min 960×600), `contextIsolation: true`, `nodeIntegration: false`, `sandbox: false`, preload `electron/preload.cjs`. Loads `ELECTRON_DEV_SERVER_URL` (dev, opens detached DevTools) when not packaged and the env var is set; otherwise `dist/index.html`. `attachContextMenu` adds a right-click menu (Electron has none by default): undo / redo / cut / copy / paste / select all in editable fields, Copy over selected text elsewhere. `setApplicationMenu` replaces Electron's default menu bar (owner, 2026-10-29): Edit (Cut / Copy / Paste / Select All), View (zoom, full screen, DevTools), Window, plus the app menu on macOS. No Undo / Redo there (they only undid typing, never a song edit, and looked like the editor's undo), no Reload (it dropped the open project), no Help (Electron's links).

`guardWindow` (since 2026-10-23; before, closing lost unsaved work without a word):
- **New / Open** ask first while a song is open (`App.confirmCloseSong`, the editor's question dialog naming the song, `architecture/ui-theme.md` § Words and dialogs): they replace it and there is no undo. The project has no "saved" state, so the question comes after a save too. Imports need no question: they start only from the start page, shown with an empty project.
- **Close** asks "Close the editor?" (native dialog) while a project is open. The renderer reports that through `setHasProject` (`App.vue` watches the audio track count).
- **Navigation** away from the editor page is blocked; an `http(s)` link opens in the browser instead (a file dropped outside the drop zones used to replace the editor with the file).
- **Renderer crash** (`render-process-gone`, e.g. out of memory on a huge PSARC) shows Reload / Quit instead of a dead window.

IPC surface (`window.musicEditorShell` → channel):

| Renderer call | Channel | Returns |
|---|---|---|
| `ping()` | `shell:ping` | `{ ok: true, message: 'pong' }` |
| `getPaths()` | `shell:get-paths` | `{ userData, isPackaged }` (`userData` = `<appData>/Louditude Editor` when packaged, pinned by the shell) |
| `readCodebook()` | `app:read-codebook` | `ArrayBuffer` of `dist/codebooks/packed_codebooks_aoTuV_603.bin`, or `null` |
| `stems.status / install / cancelInstall / openJob / probe / separate / splitGuitars / splitParts / cancel / closeJob`, `onInstallProgress`, `onJobEvent` | `stems:*` | see `architecture/stem-engine.md` § IPC |
| `songsterr.tools()` | `songsterr:tools` | `{ ok, ytDlp, ffmpeg }` (found or not) |
| `songsterr.installYtDlp()` | `songsterr:install-ytdlp` | `{ ok, file }`, the copy checked to start; progress on `songsterr:progress`. `songsterr.prepare` fetches a missing tool itself (`ensureYouTubeTools`) |
| `songsterr.installFfmpeg()` | `songsterr:install-ffmpeg` | `{ ok, file }`: FFmpeg from the pinned `imageio-ffmpeg` wheel into `~/.cache/music-editor/tools/`; progress on `songsterr:progress` |
| `songsterr.cancelPrepare()` | `songsterr:cancel-prepare` | `{ ok }`; the running `prepare` returns `{ ok: false, cancelled: true }` |
| `songsterr.overview(url)` | `songsterr:overview` | `{ ok, overview }`: song, tracks, suggested parts, clips |
| `songsterr.compareTracks(songId)` | `songsterr:compare-tracks` | `{ ok, tracks }`: the song's guitars and basses bar by bar (`flows/import-songsterr.md`, Tracks merged by bars); `{ ok: false, cancelled: true }` when a new comparison, Import or Cancel stopped it |
| `songsterr.prepare(payload)` | `songsterr:prepare` | payload `{ songId, partIds, barMerges?, videoId, audio: { source: 'youtube', cookiesFromBrowser? } \| { source: 'file' } }`; returns `{ ok, song, gpBytes, mp3Bytes, measureStarts, sync, album, cover, audioSource, clip, tracks, lyrics, warnings }`; progress on `songsterr:progress`. With `source: 'file'` nothing is downloaded and `mp3Bytes` is null: the user's own files stay in the renderer (`flows/import-songsterr.md`); `songsterr:pick-audio` was removed on 2026-11-15 |
| `songsterr.onProgress(cb)` | `songsterr:progress` (main → renderer) | unsubscribe function |
| `setHasProject(bool)` | `shell:set-has-project` (send) | — ; arms the close confirmation |
| `setLanguage(code, texts)` | `shell:set-language` (send) | — ; the main process's dialogs / menus in the editor's language, `<userData>/editor-language.json` for the update window (`architecture/localization.md`) |

`readCodebook` exists because `fetch()` of the codebook often fails under `file://` + asar; `loadCodebook` in `src/utils/wemToMp3.js` tries IPC first, then `fetch(assetUrl('codebooks/...'))`.

## Gotchas

> [!GOTCHA] Static asset URLs must go through `assetUrl()` (`src/utils/assetBaseUrl.js`). Under `file://`, `process.env.BASE_URL` is often `/`, which resolves to the drive root.

> [!GOTCHA] AlphaTab web workers and audio worklets are disabled in `vue.config.cjs` (`AlphaTabWebPackPlugin({ audioWorklets: false, webWorkers: false })`) because worker chunks break under Electron `file://`. AlphaTab uses `public/alphaTab.worker.mjs` instead.

> [!GOTCHA] `beforeunload` confirmation is skipped inside Electron (`App.vue` `mounted`): a blocking handler swallows the window close and looks like a hang. The main process asks instead (`guardWindow`).

## Extension points

- New native capability: add an `ipcMain.handle` in `registerIpc` (`electron/main.cjs`), expose it in `preload.cjs`, and call it from a platform adapter — never from services directly. It ships with the next pack; only a change that needs a newer Electron or shell raises `SHELL_VERSION` / `MIN_SHELL` (`architecture/updates.md`).
- New edition-specific behavior: add a method to `PlatformAdapters` in `types.js` and implement it in both adapters.
