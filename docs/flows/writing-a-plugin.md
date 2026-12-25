---
title: Writing an import plugin
type: flow
status: ready
related:
  - reference/plugin-api.md
  - architecture/importers.md
  - flows/batch-import.md
last_verified: 2026-12-25 (uncommitted: MIDI Import, plugin-api.md)
---

# Writing an import plugin

A step-by-step guide for building an import plugin for the Louditude Song Editor. The example here reads a `.abc` file; the same structure works for any format.

## What you need

- Node.js 18+
- The editor repository (for the build toolkit)
- A file format to read

## 1. Create the folder

Under `importers/`, make a folder for your plugin:

```
importers/my-format/
  manifest.json
  importer.js
  build.mjs
  LICENSE
  README.md
  locales/
    en.json
    de.json   (empty {} if not translated yet)
    …         (one per language in src/locales/)
```

## 2. Write the manifest

`manifest.json` describes what your plugin is and what it imports.

```json
{
  "id": "you.my-format-import"
  "version": "1.0.0"
  "api": 1
  "name": "My Format Import"
  "author": "Your Name"
  "description": "Opens .xyz files as songs in the editor."
  "editions": ["full", "light"]
  "imports": [
    {
      "id": "xyz"
      "title": "XYZ file"
      "description": "A song in the XYZ format"
      "icon": "mdi-file-music"
      "extensions": [".xyz"]
    }
  ]
  "main": "importer.js"
}
```

- `id` follows the pattern `author.name` in lowercase. It never changes.
- `editions`: `["full", "light"]` for plugins that need no internet; `["full"]` for plugins that do.
- `icon`: any [Material Design Icons](https://pictogrammers.com/library/mdi/) name.
- `extensions`: file endings this import handles. Leave empty if the plugin asks for the file itself.
- `startsWith`: first letters of files without an extension (3–16 ASCII chars), for formats that have no extension.
- `batch`: a title for the "many files" tile; see `flows/batch-import.md`.

## 3. Write the importer

`importer.js` registers a handler that reads a file and returns a song draft.

```js
/* global louditude */

louditude.onImport(async ({ file, ask, dialog, progress }) => {
  // 1. Read the file
  const text = await file.text();
  //    or: const bytes = new Uint8Array(await file.arrayBuffer());

  // 2. Parse it
  const song = parseMyFormat(text);
  if (!song.notes.length) throw new Error("No notes found");

  // 3. Ask the player (optional)
  const { tempo } = await ask({
    title: song.title
    text: `${song.bars} bars`
    fields: [{ id: "tempo", type: "number", label: "Tempo", value: 120, min: 30, max: 300 }]
    confirm: "Import"
  });

  // 4. Build the score
  progress("Building the score");
  const scoreBlob = buildScore(song, tempo); // GP, MusicXML or alphaTex

  // 5. Build or accept audio
  const audioBlob = renderAudio(song, tempo); // or the player's own file via dialog

  // 6. Return the song draft
  return {
    title: song.title
    artist: song.artist
    author: "My Format Import"
    audio: [{ name: "Full song", file: audioBlob }]
    score: { name: "score.gp", file: scoreBlob }
    parts: [{ name: "Guitar", type: "guitar", tracks: [0] }]
    barStarts: song.barStarts
  };
});
```

### What the handler can return

A **song draft** — the editor validates it and builds a project from it. Required fields: `audio` (at least one `{ name, file }`), `score` (`{ name, file }`) and `parts` (at least one `{ name, type, tracks }`). The full list is in `reference/plugin-api.md`.

Returning `null` cancels the import. A thrown error is shown to the player.

### No DOM, no Web Audio

The code runs in a sandboxed worker. There is no `document`, no `window`, no `AudioContext`. To render audio, write samples to a `Float32Array` and encode them as WAV yourself — see the ABC example. `OffscreenCanvas` and `WebAssembly` work.

### Dialogs

For more than a few fields, use `dialog()`:

```js
const result = await dialog((data, { close }) => ({
  title: "Pick tracks"
  content: [
    {
      type: "table"
      columns: [{ title: "", width: 48 }, "Track", { title: "Type", width: 140 }]
      rows: data.tracks.map((t) => [
        { type: "switch", bind: [t, "on"] }
        t.name
        { type: "select", bind: [t, "type"], options: typeOptions }
      ])
    }
  ]
  buttons: [{
    label: "Import", primary: true
    disabled: !data.tracks.some((t) => t.on)
    click: () => close(data)
  }]
}), { tracks: parsedTracks });
```

The `view` function is called after every player action. It only describes what to show — the editor draws it. See `reference/plugin-api.md` § dialog for the full element list.

## 4. Write the build script

`build.mjs` bundles the importer into a signed `.ltimporter` package.

```js
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildImporter as build, readTexts, runBuild } from "../../tools/importer-kit/build.mjs";

const folder = path.dirname(fileURLToPath(import.meta.url));
const define = () => ({ TEXTS: readTexts(folder, () => ({})) });

export const buildImporter = (options) => build({ folder, define, ...options });
await runBuild(import.meta.url, buildImporter);
```

If the importer uses shared editor strings (from `src/locales/`), read them in the `pick` callback of `readTexts`:

```js
const define = () => ({ TEXTS: readTexts(folder, (read) => ({ common: read("common") })) });
```

## 5. Add locale files

Create `locales/en.json` with every string the importer shows. For each other language in `src/locales/`, create an empty `{}` file: `de.json`, `es.json`, `fr.json`, etc.

```json
{
  "myImport.progress.reading": "Reading the file"
  "myImport.import": "Import"
}
```

Use them as `TEXTS[language]["myImport.progress.reading"]` or `TEXTS.en["myImport.progress.reading"]`.

## 6. Register in home.json

Add your plugin's repository to `importers/home.json`:

```json
{
  "repositories": {
    "you.my-format-import": "https://github.com/you/my-format-import"
  }
}
```

This is where the editor looks for updates and where the catalogue finds the plugin.

## 7. Build and test

```sh
# Build with a throwaway key (for testing)
node importers/my-format/build.mjs

# The package appears at .pack/importers/my-format/you.my-format-import.ltimporter
```

To test: open the Song Editor, go to **Import** → **Add importer**, and drop the `.ltimporter` file. Try importing a file of your format.

```sh
# Build with your signing key (for publishing)
node importers/my-format/build.mjs --key path/to/key.pem
```

## 8. Publish

Push the output folder to your repository. The repository needs `louditude-importer.json` in its root (the build writes it):

```json
{
  "id": "you.my-format-import"
  "version": "1.0.0"
  "package": "you.my-format-import.ltimporter"
}
```

The package file must be in the repository, not in a release: the editor's web reader can reach `raw.githubusercontent.com` and GitLab's files API, but not GitHub release files.

Players install by pasting the repository address into the editor. Updates are found when they press **Check for updates**.

## Tips

- **Keep it simple.** The importer reads a file and returns a song draft. The editor does the rest.
- **Shared modules.** `importers/shared/notation.js` writes a Guitar Pro file from notes in ticks. `importers/shared/midi.js` reads a Standard MIDI File. Both are bundled at build time.
- **Score formats.** The editor reads GP3–GP8, MusicXML and alphaTex. Pick whichever fits your data best.
- **Audio.** For formats without audio, render a simple synth (see ABC or MIDI importers) and let the player drop their own recording via `audioFiles`.
- **Batch import.** To handle many files at once, add `"batch": "Many files"` to your import and handle the `batch` context. See `flows/batch-import.md`.
- **Testing.** The ABC example at `importers/abc/` is a complete, minimal importer. The MIDI importer at `importers/midi/` shows a dialog with a track table.

## Examples

| Plugin | Format | Dialog | Audio | Shared modules |
|---|---|---|---|---|
| `importers/abc/` | ABC notation | `ask()` | Synth | — |
| `importers/midi/` | Standard MIDI | `dialog()` with table | Synth or user file | `shared/midi.js`, `shared/notation.js` |
| `importers/feedpak/` | FeedPak | `dialog()` | From package | `shared/notation.js` |
| `importers/conpack/` | Rock Band CON | `dialog()` | From package | `shared/midi.js`, `shared/notation.js` |
