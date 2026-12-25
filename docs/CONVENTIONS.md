---
title: Documentation Conventions (Song Editor)
type: meta
status: stable
last_verified: 2026-09-25 @ 1dd2d47
---

# Documentation Conventions (Song Editor)

This repo follows the **same conventions as the game repo's `Docs/CONVENTIONS.md`** (parent folder: `../Docs/CONVENTIONS.md`), including its page templates in `../Docs/_Templates/`. Read that file first. Below are only the editor-specific differences and the mandatory rules.

## Source of truth

1. Code (`src/`, `electron/`, `scripts/`, `tools/`, `demucs-sidecar/`, `package.json`) always wins.
2. `docs/` — verified description of the code. A page that contradicts the code is fixed in the same task.
3. `docs/_Deprecated/` — frozen history (old Russian docs, task notes). Never cite as current; never edit except `INDEX.md`.

## Editor-specific rules

- **Frontmatter `code:` paths are relative to the song-editor repo root** (`src/store/project.js`, not `song-editor/src/...`). No `assets:` key (no UE assets here).
- **`last_verified`** = `YYYY-MM-DD @ <short hash>` of **this** repo: `git -C song-editor rev-parse --short HEAD` (not the game repo hash).
- Layout: `overview.md`, `getting-started.md`, `architecture/`, `formats/`, `flows/`, `integration/`, `testing/`, `reference/`. Page types map to the game templates: architecture = System, formats/integration/reference = Reference, flows/testing/getting-started = Workflow.
- `formats/*` describe files **from the producer side**. Anything the game reads must also be reflected in `integration/game-contract.md` and stay consistent with the game repo's `Docs/Reference/*.md` and its parser (`Source/Louditude/Private/SongData/SongDataParser.cpp`).
- `docs/effects.json` is code data, not docs. Moving it breaks imports.
- Reference symbols, not line numbers. ≤ 400 lines per page. Callouts: `> [!GOTCHA]`, `> [!UNVERIFIED]`, `> [!PLANNED]`.

## Mandatory maintenance (every change)

In the **same task** as any code/config change that alters behavior or structure:

1. Update every page whose `code:` covers the changed files (`grep -rl "src/services/" docs --include=*.md`). Bump `last_verified`.
2. New module/format/flow → new page, linked from `docs/README.md` and from neighbors' `related:`.
3. Changed a field the game reads → update `formats/*`, `integration/game-contract.md`, and flag it for the game repo docs.
4. Add one line to `docs/CHANGELOG.md`: `- YYYY-MM-DD [Area] What changed — pages updated`.
5. Removed code → remove or rewrite its docs.

Pure refactors with no behavioral change skip page updates but still get a CHANGELOG line if files moved or were renamed.

## Name

The product is **Song Editor**, in full **Louditude Song Editor**, never translated (game ADR 0148). The app takes it from `PRODUCT_NAME` (`src/platform/edition.js`). The directory is `song-editor/`; npm name `louditude-song-editor`; the Electron shell identifier stays `musicEditorShell` (users have settings under that name).

## Language

**English only** — docs, code comments, console/log messages, UI strings. When touching a file that still contains Russian/Ukrainian text, translate it in the same change. Check: `LC_ALL=C.UTF-8 grep -rnP "[\x{0400}-\x{04FF}]" src electron scripts tests tools` must print nothing.
