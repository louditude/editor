# preset-loudness-refresh

Writes `instruments[].presets[].loudness` (integrated loudness in LUFS of the instrument's stem over the zones where
the preset is active) into existing `.sngzip` songs, the same value an editor save writes
(`src/utils/presetLoudness.js`). Full description: `docs/testing/preset-tools.md`; the field: `docs/formats/sngzip.md`.

```
node music-editor/tools/preset-loudness-refresh/cli.mjs            # dry run over the game's Mods/ (nothing written)
node music-editor/tools/preset-loudness-refresh/cli.mjs --zones    # + every zone's loudness
node music-editor/tools/preset-loudness-refresh/cli.mjs --apply    # write; backup in Saved/ModsBackup/preset-loudness-<date>/
```

Options: `--mods <folder>` or song paths, `--backup <dir>`, `--aliases <file>` / `--no-aliases` (default
`<mods>/song-hash-aliases.json`), `--ffmpeg <path>` (default: `ffmpeg` on PATH, else
`C:/Program Files (x86)/ffmpeg/bin/ffmpeg.exe`).
