---
title: Preset Refresh Tools
type: workflow
status: stable
code:
  - tools/preset-refresh/
  - tools/psarc-tone-refresh/
  - tools/preset-loudness-refresh/
  - src/utils/presetLoudness.js
  - src/tones/templates.js
  - src/psarc/tone-presets.js
related:
  - flows/import-songsterr.md
  - flows/import-psarc.md
  - formats/preset-chain.md
  - testing/psarc-verify.md
  - testing/bend-refresh.md
  - testing/psarc-tone-stats.md
last_verified: 2026-12-19 @ 29b6274 (+ uncommitted: the run for templates version 6); before: 2026-12-19 @ 6fd5704 (+ uncommitted: the built-in imports are gone, importers replace them)
---

# Preset Refresh Tools

Three tools bring the presets of existing `.sngzip` packages up to the current editor without a re-import (game `T-162`, owner decisions Q26 and Q27b of 2026-10-02; preset loudness 2026-10-03). All change only `manifest.json`: `notes{i}.json` stays byte-identical, so the game's arrangement hashes (profile stats, preset overrides) stay; the song hash (MD5 of the file) changes, `--aliases` adds old → new to the game's `Mods/song-hash-aliases.json`.

## preset-refresh (Songsterr template presets)

**When:** a guitar or bass template chain changed and its version was bumped. Since 2026-12-14 (game `T-438`) both live in the game repo's `tools/tone-templates/templates.json`; its `build.py` writes `src/tones/toneTemplates.js`, which `templates.js` turns into `TEMPLATES` and `TEMPLATES_VERSION`.
**Prerequisites:** `npm install`.

```
node tools/preset-refresh/cli.mjs ../Mods --dry-run
node tools/preset-refresh/cli.mjs ../Mods --adopt --backup ../Saved/ModsBackup/presets-<date> --aliases ../Mods/song-hash-aliases.json
```

1. A preset with a template link (`template`, `templateVersion`, `templatePedals`, `templateHash`) and an older `templateVersion` gets the current chain (`buildTemplateCode` with the same pedals) **only when unedited**: the hash of its `code` must still be `templateHash`. Edited presets are kept and counted (`edited kept`). A preset still named after its template is renamed with it.
2. `--adopt`: a preset without a link whose `code` is exactly a current template (+ the pedals named after ` + ` in its name) gets the link. Songsterr songs imported before 2026-10-02 join later refreshes this way; run it **before** the templates change.

## psarc-tone-refresh (Rocksmith tones)

**When:** the PSARC tone import changed (`src/psarc/tone-presets.js`, `src/utils/rocksmithGearToPresetChain.js`, `docs/rocksmith_effects_mapping.json`) and songs imported earlier should get the current chains.
**Prerequisites:** `npm install`; the PSARC folder (owner: `M:\Games\Steam\steamapps\common\___Rocksmith2014\dlc`).

```
node --import ./tests/alias-register.mjs tools/psarc-tone-refresh/cli.mjs ../Mods --psarc <dlc folder> --dry-run
node --import ./tests/alias-register.mjs tools/psarc-tone-refresh/cli.mjs ../Mods --psarc <dlc folder> --backup ../Saved/ModsBackup/tones-<date> --aliases ../Mods/song-hash-aliases.json
```

1. Indexes every PSARC of the folder by artist + title (manifest attributes). Packages keep no PSARC path; songs with a `_source` (Songsterr) or without a match are skipped silently.
2. Each part is matched to an arrangement by its name (`Lead`, `Rhythm 2`, `Bass`, `Combo` → `lead`, `rhythm2`, `bass`, `combo`) and gets the presets of `collectToneScheduleAndPresetsFromSng`.
3. Times: the import may have cut the silent intro, so the shift is the median difference of the non-zero switch times of tones with the same name; times within 2 ms of the old ones keep the old value (float rounding).
4. Applied only when the part has the **same tones** as at its import (names and number of switches per tone). Otherwise the folder holds another version of the song (`other`, not changed).
5. **Edited presets are kept** (game `T-171`, owner): a preset's chain is refreshed only when its current `code` is a chain an import wrote, i.e. equals what one of the committed converter × mapping versions produces for that tone (`tools/psarc-tone-refresh/legacy-chains.mjs` loads every version from git into the git-ignored `.legacy/`). A chain changed in the Part dialog or saved from the game (`Save into a Song File`, game `T-155`) matches none and keeps its chain and times; so does a chain written by a version that was never committed. The summary counts `refreshed` and `edited preset(s) kept`; `--verbose` prints each preset's status (`current`, `import code (refresh)`, `EDITED (kept)`, `other tone`).

## preset-loudness-refresh (presets[].loudness)

**When:** packages saved before 2026-10-03, or after a change of the measurement (`src/utils/presetLoudness.js`): writes `presets[].loudness` like an editor save does (`formats/sngzip.md`).
**Prerequisites:** `npm install`; ffmpeg on `PATH` or at `C:/Program Files (x86)/ffmpeg/bin/ffmpeg.exe` (`--ffmpeg <path>`).

From the game root (the tool finds `Mods/` and `Saved/` from its own location, so the working directory does not matter):

```
node music-editor/tools/preset-loudness-refresh/cli.mjs                 # dry run over Mods/ (default)
node music-editor/tools/preset-loudness-refresh/cli.mjs --zones         # + the loudness of every zone
node music-editor/tools/preset-loudness-refresh/cli.mjs --apply         # write (backup + hash aliases)
```

1. **Dry run by default**: prints per song / instrument / preset the value, `(was …)` when it changes, and why a value is missing (`no stem (no audioIds)`, `no block in its zones`, `decode failed`). Default folder: the game's `Mods/` (from the script location; `--mods <folder>` or song paths instead).
2. Each instrument's own audio (`audioIds`, since 2026-10-23 like the editor; before: `loudnessCurveSource`) entries (`audio{id}.ogg` / `.mp3`) are decoded by ffmpeg to f32le mono 48 kHz with `-ac 1 -rematrix_maxval 1.0`, the editor's 0.5 · (L + R) downmix (plain `-ac 1` mixes 0.707 · (L + R) into float, 3 dB louder), summed, then measured by the same `computePresetLoudness` as the editor.
3. `--apply`: songs whose values changed are copied to `--backup` (default: the game's `Saved/ModsBackup/preset-loudness-<date>/`) and rewritten; every other entry keeps its compressed bytes (stems stay stored). Old → new song hash goes into `<mods>/song-hash-aliases.json` (`--aliases <file>`, `--no-aliases`).

## Verify

- `--dry-run` first. `preset-refresh` prints `refreshed / adopted / edited kept` per song; `psarc-tone-refresh` prints `same`, `other` or `would` with `chains` / `times` per part.
- Run of 2026-10-02 on the game's `Mods/` (owner OK, Q26): `preset-refresh --adopt` would link 48 presets of 15 songs (not applied yet: nothing to refresh at template version 1); `psarc-tone-refresh` updated 4 songs (Arctic Monkeys: Do Me A Favour, Evil Twin, Katy on a Mission, Stop the World: the plate reverb from gear slot 4 was missing), 5 were the same, 3 kept as another version (Do I Wanna Know, I Bet You Look Good On The Dancefloor, My Propeller); originals in the game's `Saved/ModsBackup/tones-2026-10-02/`. The `--adopt` links were then applied (`Saved/ModsBackup/presets-2026-10-02/`), and after the owner's templates (version 2) `preset-refresh` refreshed all 48 presets of the 15 songs, none edited (`Saved/ModsBackup/presets-v2-2026-10-02/`).
- Templates **v4** (2026-10-04: the owner retuned Clean, Clean (neck) and Drive): dry run 48 presets of 15 songs, none edited; the owner applies with the command above (backup `Saved/ModsBackup/presets-v4-2026-10-04/`).
- Run of 2026-12-19 (templates **v6**, game `T-462`, after the owner approved the new factory presets): 23 presets of 7 songs refreshed, 2 edited ones kept (You Don't Cool Me); backup `Saved/ModsBackup/presets-v6-2026-12-19/`.
- Run of 2026-10-02 (evening, templates **v3**: the owner retuned Fuzz and Tremolo on the reworked DSP of game T-168): 48 presets of 15 songs moved to v3, none edited; no library song uses the Fuzz or Tremolo template yet, so only the version changed (backup `Saved/ModsBackup/presets-v3-2026-10-02/`).
- Run of 2026-10-03 (`psarc-tone-refresh`, calibrated mapping of game T-171 steps 2–3, owner OK, run by the owner): 8 songs changed, 26 chains refreshed, 5 edited presets kept; 3 songs with other tones than their first import left alone (Do I Wanna Know, I Bet You Look Good On The Dancefloor, My Propeller); backup `Saved/ModsBackup/tones-v2-2026-10-03/`.
- Run of 2026-10-03 (second, pedal Tone / Gain curves of game T-171, run by the owner): 5 songs changed, 10 chains refreshed (Evil Twin: Lead Fuzz + Drive, Rhythm Fuzz), 11 edited presets kept; backup `Saved/ModsBackup/tones-v3-2026-10-03/`.
- Dry run of 2026-10-03 (`preset-loudness-refresh`, not applied): 13 of 26 songs would get 56 values; the others have no presets or no stem behind the curve (empty `loudnessCurveSource`: the six Songsterr imports, My Propeller, older full-mix songs; Auto Pilot's curve is the mix fallback). The values match the game agent's Python reference within 0.15 LU (Evil Twin Lead: Fuzz −19.78, Drive −15.69; Katy on a Mission Lead: Clean −24.24, Drive −20.80), and the editor's Web Audio decode (Electron, `decodeKWeightedMono`) gives the same numbers.
- A refreshed preset takes the template choice of a fresh import (`resolveTemplate`): a clean preset with the Tremolo pedal becomes the Tremolo template.

## Pitfalls

> [!GOTCHA] A re-imported part may get its presets in another order or count. The game keys preset overrides by arrangement hash + preset index, so an override of such a song can point to another preset. The same-tones rule of `psarc-tone-refresh` avoids it for the songs it changes.

> [!GOTCHA] `templateHash` is the hash of `code` as written. Any edit of the chain in the Part dialog, even a revert to the same values with another key order, counts as edited and is kept. Picking a template in the Part dialog's **Sound** list (since 2026-11-18, `formats/preset-chain.md`) writes a fresh link (current `TEMPLATES_VERSION`, no pedals, the new hash), so such a preset is refreshed like an imported one until it is edited.
