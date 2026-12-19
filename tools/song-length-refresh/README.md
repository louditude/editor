# song-length-refresh

Writes `manifestMeta.seconds` = the length of the audio (the longest `audio{i}`, decoded to the end by ffmpeg) into
existing `.sngzip` songs, the value an editor save writes since 2026-10-28 (game `T-259`: Songsterr imports had the
clip's last bar point there, so the game ended songs early or played ~50 s of silence). It also prints what the save
warns about: unreadable tracks, tracks of different lengths, notes after the end of the audio. Full description:
`docs/flows/export.md`; the field: `docs/formats/sngzip.md`.

```
node music-editor/tools/song-length-refresh/cli.mjs                  # dry run over the game's Mods/ (nothing written)
node music-editor/tools/song-length-refresh/cli.mjs --apply          # write; backup in Saved/ModsBackup/song-length-<date>/
node music-editor/tools/song-length-refresh/cli.mjs --apply "C:/path/Song v1.sngzip"   # one file, no hash aliases
```

Options: `--mods <folder>` or song paths (Windows-style paths from Git Bash: `C:/…`, not `/c/…`), `--backup <dir>`,
`--aliases <file>` / `--no-aliases` (default `<mods>/song-hash-aliases.json`), `--min-change <s>` (default 0.5: songs
whose stored length is that close are left alone), `--ffmpeg <path>` (default: the editor's ffmpeg lookup,
`resolveFfmpeg` in `src/audioTools/audioTools.js`).

Songs received from friends (`Mods/Downloads`) are not refreshed: the game never changes them, and it ends every song
with its longest decoded stem anyway.
