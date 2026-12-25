---
title: Restructuring plan
type: decision
status: planned
related:
  - architecture/importers.md
  - reference/plugin-api.md
  - flows/writing-a-plugin.md
last_verified: 2026-12-25 (uncommitted)
---

# Song Editor — Restructuring Plan

Separating the editor from third-party plugin code. December 2026.

Full rendered version: https://claude.ai/artifact/BBz5LjYjVMKPkhDrxNHZs7

## Goal

The Song Editor repository holds only Louditude's own code. Third-party plugin code (the source format/CDLC, Rock Band/CON, the tab site) lives in its own repositories on GitLab (Insomnia). A plugin author builds a plugin without cloning the editor — they install `@louditude/importer-kit` and `@louditude/importer-utils` from npm.

## The rule

**Zero references to the source format, CDLC, note format, encoded audio, or the tab site** anywhere in the Louditude tree — not in code, not in comments, not in data files (including tone mappings), not in documentation, not in test fixtures, not in git history. `check-bundle.mjs` is extended to scan the entire source tree, not just the bundle. CDLC alone is allowed (game ADR 0145).

## Two phases

**Phase A** — Ship the editor:
1. Fix entanglements (2 tests, train.py, ~8 comment-only refs)
2. Create `packages/` (importer-kit, importer-utils)
3. Remove third-party code
4. Extend source-tree check
5. Update documentation
6. Clean git history (`git-filter-repo`)
7. ~~Rename `music-editor` → `song-editor`~~ done
8. Publish editor version + npm packages + open-source export

**Phase B** — The next day, after the editor release is live:
9. Create third-party repos on GitLab (cdlc-import, con-import, online-tab-import)
10. Verify standalone builds, sign and publish `.ltimporter` packages

## What leaves cleanly

See the full list in the rendered plan. Summary:
- `src/import/`, `src/import/`, `src/import/` → cdlc-import
- `src/tones/` → online-tab-import
- `importers/cdlc/`, `importers/conpack/`, `importers/online-tab/` → their repos
- All RS/the tab site tools and tests → their repos
- `docs/rocksmith_*.json`, the tone converter, the CDLC lyrics module → cdlc-import

## What stays

- `docs/effects.json` — the game's own DSP definitions, not RS
- `src/utils/effectsRegistry.js` — editor preset chain UI
- `src/tones/` — the game's own tone system, no RS references
- `importers/shared/` — clean, also published as `@louditude/importer-utils`
- `tools/importer-kit/` → `packages/importer-kit/`, published as `@louditude/importer-kit`

## Entanglements to fix first

| File | Problem | Fix |
|---|---|---|
| `tests/extended-range.js` | Imports from `src/import/` and `src/tones/` | Standalone test GP5 builder or extract GP5 writer to shared |
| `tests/score-repeats.js` | Imports `songsterrLyricsTrack` | Inline minimal lyrics builder |
| `tools/difficulty/train.py` | Names RS/the tab site data sources | Abstract the names |
| ~8 files | Comment-only references | Remove/rewrite comments |

## Git history

`git-filter-repo` removes deleted paths from every commit + `--replace-text` scrubs remaining mentions from commit messages and surviving files. Force-push, fresh clone.
