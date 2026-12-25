---
title: Plugin API Reference
type: reference
status: ready
code:
  - src/importers/frame.js
  - src/importers/runImporter.js
  - src/importers/importerWindow.js
  - src/importers/songDraft.js
  - src/importers/SongDraftImportService.js
related:
  - architecture/importers.md
  - flows/writing-a-plugin.md
  - flows/batch-import.md
last_verified: 2026-12-25 (uncommitted: MIDI Import, song draft author/audioIds)
---

# Plugin API Reference

The import plugin API, version 1 (`api: 1` in the manifest). An importer is a classic script that calls `louditude.onImport` once; it runs in a sandboxed worker with no DOM, no Web Audio and no network access of its own.

## `louditude.onImport(handler)`

Registers the import handler. Called once at load time.

```js
louditude.onImport(async (context) => {
  // read the file, ask questions, return a song draft (or null to cancel)
});
```

### Context object

| Field | Type | Description |
|---|---|---|
| `importId` | `string` | Which import of the manifest this is (the `id` from `imports[]`) |
| `file` | `File` | The file the player dropped or picked; has `.name`, `.arrayBuffer()`, `.text()` |
| `language` | `string` | The player's language code (`en`, `de`, `uk`, …) |
| `edition` | `string` | `"full"` or `"light"` |
| `ask` | `function` | A quick dialog with fields and one button (§ ask) |
| `dialog` | `function` | A declarative dialog the importer controls (§ dialog) |
| `decodeAudio` | `function` | Decodes audio bytes into samples (§ decodeAudio) |
| `audioFromLink` | `function` | Downloads audio from a YouTube link, Full edition only (§ audioFromLink) |
| `progress` | `function` | Shows a progress message below the spinner |
| `batch` | `object \| null` | Present only in a batch import (§ batch) |

Return a song draft object, or `null` to cancel the import. A thrown error is shown to the player.

---

## `ask(options)` → `Promise<object>`

A short dialog with fields and a single button. Returns the field values keyed by `id`.

```js
const { tempo, hand } = await ask({
  title: "Import settings"
  text: "Pick a tempo and hand for the piano part."
  confirm: "Import"
  fields: [
    { id: "tempo", type: "number", label: "Tempo", value: 120, min: 30, max: 300 }
    { id: "hand", type: "select", label: "Hand", value: "both"
      options: [{ value: "both", label: "Both" }, { value: "R", label: "Right" }, { value: "L", label: "Left" }] }
  ]
});
```

| Option | Type | Description |
|---|---|---|
| `title` | `string` | Dialog title |
| `text` | `string` | Description text |
| `confirm` | `string` | Button label |
| `fields` | `array` | Each has `id`, `type`, `label`, `value`; types: `text`, `number`, `select`, `switch` |

---

## `dialog(view, initialData)` → `Promise<any>`

A reactive dialog the importer describes on every change. The editor draws it.

```js
const result = await dialog((data, { close, draw }) => ({
  title: "Pick tracks"
  wide: true
  content: [ /* elements */ ]
  buttons: [{ label: "Import", primary: true, click: () => close(data) }]
}), { link: "", tracks: [] });
```

**Parameters:**

- `view(data, helpers)` — called after every player action; returns the window description.
- `initialData` — the starting state; the dialog mutates it in place.

**Helpers:**

| Helper | Description |
|---|---|
| `close(value)` | Ends the dialog; `dialog()` resolves with the value |
| `draw()` | Redraws the dialog after something that did not come from the player |

### Window description

| Field | Type | Description |
|---|---|---|
| `title` | `string` | Window title |
| `wide` | `boolean` | Wide layout (default false) |
| `content` | `array` | The elements to show (§ Elements) |
| `buttons` | `array` | Bottom buttons, each `{ label, primary, disabled, click }` |

### Elements

A `false` or `null` in the content array leaves a gap. Keep gaps stable: the position is how the editor identifies a field.

**Text:** a plain string, or `{ type: "heading", text }`, `{ type: "note", text }`, `{ type: "alert", kind, text }` (kind: `info`, `warning`, `error`), `{ type: "steps", items }`, `{ type: "progress", value, max }`, `{ type: "divider" }`.

**Layout:** `{ type: "row", content }`, `{ type: "column", content }`, `{ type: "box", content }`, `{ type: "group", content, open }` (foldable). `grow` and `width` on any element.

**Media:** `{ type: "image", file, height, click }` (file: Blob; click gets `{ x, y }` from 0 to 1), `{ type: "player", file }` (file: Blob; starting one stops the others).

**Fields** (each has `bind`):

| Type | Value | Extra |
|---|---|---|
| `text` | `string` | `placeholder`, `icon` |
| `number` | `number` | `min`, `max`, `step` |
| `slider` | `number` | `min`, `max`, `step` |
| `switch` | `boolean` | — |
| `select` | `string` | `options`, `disabled` |
| `choice` | `string` | `options` (one of a list, shown differently) |
| `choices` | `string[]` | `options` (several of a list) |
| `files` | `File[]` | `extensions`, `multiple` |
| `audioFiles` | `array` | `max`; value is `[{ name, file, seconds }]` |
| `stems` | `object` | `guitars: string[]`; the editor's stem split options |

**Options:** `{ value, label, note, icon, image }` or a plain string.

**Table:** `{ type: "table", columns, rows }` — columns are `{ title, width }` or strings; rows are arrays of content elements or strings.

```js
{
  type: "table"
  columns: [{ title: "", width: 48 }, "Track", "Notes", { title: "Type", width: 140 }]
  rows: tracks.map((t) => [
    { type: "switch", bind: [t, "on"] }
    t.name
    String(t.notes.length)
    { type: "select", bind: [t, "type"], options: typeOptions, disabled: !t.on }
  ])
}
```

### Binding

`bind` connects a field to data:
- `bind: "key"` — reads and writes `data.key`
- `bind: [object, "key"]` — reads and writes `object.key` (for rows in a list)

---

## `decodeAudio(blob, options?)` → `Promise<object>`

Decodes an audio file (MP3, WAV, OGG, FLAC, …) into samples.

```js
const { sampleRate, duration, channels } = await decodeAudio(audioBlob, { sampleRate: 44100 });
```

| Option | Default | Description |
|---|---|---|
| `sampleRate` | `44100` | Target sample rate in Hz |

Returns `{ sampleRate, duration, channels: Float32Array[] }`. Limit: 300 MB input.

---

## `audioFromLink(url)` → `Promise<Blob | null>`

Full edition, desktop app only. Downloads the audio of a YouTube video as an MP3 Blob. The editor asks the player for permission each time. Returns `null` if the player declines.

In Light edition throws an error ("only in the full version"); an importer that works without it should catch that.

---

## `progress(text)`

Shows a message under the spinner while the import runs. Call it before long operations.

```js
progress("Reading the notes");
```

---

## `batch`

Present only in a batch import (when the manifest declares `batch`). See `flows/batch-import.md`.

| Field | Type | Description |
|---|---|---|
| `batch.song` | `number \| null` | `null` for the options pass; then 0, 1, 2, … for each song |
| `batch.options` | `any` | The data the options pass returned |

---

## Song draft

The object the handler returns. `songDraft.js` validates every field.

| Field | Type | Required | Description |
|---|---|---|---|
| `title` | `string` | — | Song title |
| `artist` | `string` | — | Artist name |
| `album` | `string` | — | Album name |
| `year` | `string` | — | Year |
| `credits` | `string` | — | Credits text |
| `author` | `string` | — | "Chart by …", up to 60 characters; set into the project's `author` metadata |
| `findAlbum` | `boolean` | — | Look up album and cover by title and artist when missing |
| `cover` | `Blob` | — | Cover image |
| `preview` | `Blob` | — | MP3 preview (at most 60 s, or the editor makes its own) |
| `audio` | `array` | yes | `[{ name, file }]`, at least one; 1 GB together |
| `score` | `object` | yes | `{ name, file }`: GP3–GP8, MusicXML or alphaTex; the extension says which |
| `parts` | `array` | yes | `[{ name, type, tracks, hands, capo, presets, audioIds }]` (§ Parts) |
| `barStarts` | `number[]` | — | Seconds where each bar starts, in playing order |
| `a4` | `number` | — | Tuning of A4 in Hz (default 440) |
| `lyrics` | `array` | — | Lyrics tracks (`formats/lyrics.md`) |
| `stems` | `object` | — | What the `stems` element gave: `{ split, guitars, moves }` |
| `notice` | `string` | — | A sentence for the author, up to 200 characters, shown once |
| `songs` | `number` | — | How many songs the file holds (default 1; for batch) |
| `broken` | `string` | — | What is wrong with the file, up to 200 characters (for batch) |

### Parts

| Field | Type | Description |
|---|---|---|
| `name` | `string` | Part name |
| `type` | `string` | `"guitar"`, `"bass"`, `"piano"` or `"drums"` |
| `tracks` | `number[]` | Score track indices (several = merged) |
| `hands` | `string[]` | `"R"` or `"L"` per track, for piano |
| `capo` | `number` | Capo fret, only when the score does not say it |
| `presets` | `array` | `{ name, code, timestamps }` as in a song file (`formats/preset-chain.md`) |
| `audioIds` | `number[]` | Indices into the `audio` array; tells the editor which audio tracks this part plays over |

---

## Manifest

The package manifest, `manifest.json`.

| Field | Type | Description |
|---|---|---|
| `id` | `string` | `author.name`, lowercase; never changes |
| `version` | `string` | `x.y.z` |
| `api` | `number` | The contract version (`1`); a higher one asks for a newer editor |
| `name` | `string` | Shown to the player |
| `author` | `string` | Shown to the player |
| `description` | `string` | Shown to the player |
| `editions` | `string[]` | `["full"]` or `["full", "light"]` |
| `internet` | `boolean` | `true` = may connect to any site (Full only) |
| `imports` | `array` | One tile each (§ Imports) |
| `updates` | `string[]` | Up to five https addresses asked for updates |

### Imports

| Field | Type | Description |
|---|---|---|
| `id` | `string` | Unique within the manifest |
| `title` | `string` | Tile title |
| `description` | `string` | Tile description |
| `icon` | `string` | Material Design Icons name (`mdi-…`) |
| `extensions` | `string[]` | File extensions (`.mid`, `.abc`); empty = asks by itself |
| `startsWith` | `string[]` | First letters of files without an extension, 3–16 ASCII characters |
| `batch` | `string` | Title of the second tile for many files; needs `extensions` or `startsWith` |

---

## Shared modules

Importers built in this repository can import shared modules from `importers/shared/`:

- **`notation.js`** — writes a Guitar Pro file from notes in ticks. `writeScore({ song, bars, parts })`.
- **`midi.js`** — reads a Standard MIDI File. `readMidi(bytes)` → `{ tracks, tempos, meters, end }`. `clockOf(chart)` → tick-to-seconds function. `barsOf(chart, end)` → bar list.

These are bundled into the importer at build time and are not available at runtime from the editor.

---

## Environment

- No DOM, no `window`, no `document`.
- No Web Audio (`AudioContext`).
- `OffscreenCanvas`, `WebAssembly` and workers of the importer's own work.
- `fetch()` works only with `internet: true` in Full edition (the editor proxies it).
- `Blob`, `File`, `TextEncoder`, `TextDecoder`, `crypto.subtle` are available.
