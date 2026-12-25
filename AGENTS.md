# AGENTS.md — Song Editor

## What this repo is

`music-editor/` is a **separate git repo** nested inside the UE game checkout (`..`). It is the content tool that writes `.sngzip` song packages the game loads from its `Mods/` folder. Vue 3 + Vuetify 3 (Vue CLI 5), AlphaTab for scores, Electron 45 for the desktop (Full) edition, and a stem engine for stem separation (Python side in `demucs-sidecar/`, installed on first use by `src/stemEngine/engine.js`). Git commands must target this repo (`git -C music-editor ...` from the game root). Remotes: **`pi`** (`ssh://pi@192.168.0.130:2222/media/pi/Huge/temp/git/music-editor`, private, complete since 2026-12-25, beside the game's repository) and `origin` (`git@gitlab.com:louditude/editor.git`, an older copy up to 2026-12-12; the owner may delete it, do not push there). History restarted on 2026-10-30 (game ADR 0062): older commit hashes and tags live in a bundle on the owner's Pi, not here.

## Read first

1. `docs/README.md` — page index. Then the page covering your area.
2. `docs/integration/game-contract.md` before changing anything that is saved into `.sngzip` — the game parses it (`../Source/Louditude/Private/SongData/SongDataParser.cpp`).
3. `docs/CONVENTIONS.md` (same rules as `../Docs/CONVENTIONS.md`).

## Run / build / test (from `package.json`)

| Task | Command |
|---|---|
| Install | `npm install` (Node ≥ 18) |
| Dev, browser (Light) | `npm run serve` |
| Dev, Electron (Full) | `npm run electron:dev` |
| Build | `npm run build` (Light), `npm run build:full` (Full) |
| Run built Electron app | `npm run electron:start` |
| Package (local test build) | `npm run electron:pack:win` / `electron:pack:mac` (on a Mac: one universal ad-hoc signed DMG, `scripts/pack-mac.mjs`); both stage the app pack first (`npm run pack:stage`). No Python bundle: the stem engine downloads itself, see `docs/architecture/stem-engine.md` |
| Release ("release the editor") | `npm run publish:editor -- --notes "…"`: needs MacBook Pro 2019 awake and a clean tree; commits the version bump, tags `editor-vX`, uploads the signed pack, both installers and the Light web editor; installed editors update at their next start. `--channel test` for trials, `--rollback X` to go back. See `docs/architecture/updates.md` |
| Lint | `npm run lint` |
| Tests | `npm run test:project-clear`, `npm run test:stem-apply`, `npm run test:stems` (installs the stem engine), `node tests/note-phrases.js`, `node tests/bend-curve.js`. `npm run check:source` checks the source tree for foreign names (game ADR 0145) — see `docs/testing/test-scripts.md` |

## Mandatory rules

- **Docs are part of every change.** In the same task, update every `docs/` page whose `code:` frontmatter covers the files you changed, bump its `last_verified` (`YYYY-MM-DD @ $(git -C music-editor rev-parse --short HEAD)`), and add one line to `docs/CHANGELOG.md`. Format changes the game reads must also update `docs/formats/*` and `docs/integration/game-contract.md`.
- **English only**: code comments, console/log messages, UI strings, docs. Translate any Russian/Ukrainian text you touch.
- **Do not commit or push** unless the user explicitly asks. A release is the owner's ask to commit (game ADR 0050): commit the pending work with a real message, then `publish:editor` commits the version bump and tags it. Never push without being asked.
- **Legal check before every commit** (owner, 2026-12-24): go through `../Docs/Workflows/LegalCheck.md` with the staged change and say the result in one line; a question stops the commit. Importers, new third-party parts and everything that becomes public are checked by a fresh read-only agent.
- Code is the source of truth.
- `docs/effects.json` is imported by code — do not move it.
- Keep `src/services/fit-to-recording.js` as the single shared sync algorithm.
- The app never reads or names another product's files: `scripts/check-bundle.mjs` fails a build that does, and `scripts/check-source.mjs` (`npm run check:source`) scans the entire source tree (game ADR 0145; `docs/architecture/importers.md`).
- Services must not import Electron; native features go through `src/platform/` adapters and `electron/preload.cjs`.
