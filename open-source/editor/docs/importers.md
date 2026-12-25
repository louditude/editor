# Importers

An importer turns a file or a service the editor does not know into a song. It is a separate, signed package, `*.ltimporter`, that a player installs in the editor's **Import** window. The editor itself comes with none.

A complete example is in [`importers/abc/`](../importers/abc): it reads a tune in ABC notation and makes a piano part with a simple recording. The same one as a repository of its own, to copy: [importer-example](https://github.com/louditude/importer-example).

## A first importer

Two files in a folder.

`manifest.json`:

```json
{
  "id": "yourname.tune-import",
  "version": "1.0.0",
  "api": 1,
  "name": "Tune Import",
  "author": "Your Name",
  "description": "Reads .tune files.",
  "editions": ["full", "light"],
  "imports": [
    { "id": "tune", "title": "Tune", "description": "A .tune file", "icon": "mdi-music", "extensions": [".tune"] }
  ],
  "main": "importer.js"
}
```

`importer.js`:

```js
louditude.onImport(async ({ file, ask, progress }) => {
  const { tempo } = await ask({ title: "Import a tune", text: file.name, confirm: "Import",
    fields: [{ id: "tempo", type: "number", label: "Tempo", value: 120, min: 30, max: 300 }] });
  progress("Reading the notes");
  const { title, recording, score, barStarts } = readTune(await file.text(), tempo); // your code
  return {
    title,
    audio: [{ name: "Full song", file: recording }],
    score: { name: "score.musicxml", file: score },
    parts: [{ name: "Piano", type: "piano", tracks: [0] }],
    barStarts,
  };
});
```

Make a key once, then pack:

```bash
node tools/importer-kit/pack.mjs keygen ../tune-import.pem
node tools/importer-kit/pack.mjs pack my-importer --key ../tune-import.pem
```

The second command writes `yourname.tune-import.ltimporter` and `louditude-importer.json`. Drop the first one on the editor's start page to try it.

Keep the key private, outside the repository, and backed up. An update signed with another key is refused, so without the key your importer can never be updated again.

## The manifest

| Field | Meaning |
|---|---|
| `id` | `author.name`, lowercase. Never changes |
| `version` | `x.y.z` |
| `api` | The version of the contract on this page, now `1` |
| `name`, `author`, `description` | Shown to the player before installing |
| `editions` | `["full"]` or `["full", "light"]` |
| `internet` | `true`: it may connect to any site. Full edition only; the player is told before installing. Leave it out otherwise |
| `imports` | One tile in the window each: `id`, `title`, `description`, `icon` (a [Material Design icon](https://pictogrammers.com/library/mdi/), `mdi-…`), `extensions`. For files without an ending, `startsWith` names the first letters inside them, 3 to 16 ASCII characters: `["CON "]` (after Song Editor 1.0.2). Without both, the importer asks for what it needs itself. `batch`: the title of a second tile when it can take many files, see below |
| `updates` | Up to five https addresses that are asked for a newer version, besides the one it was installed from |
| `main` | The script's file name |

## Publishing and updates

Put both packed files into the root of a public repository on GitHub or GitLab, not into a release: a web page may not read release files. Players paste the repository's address into **Add importer**. Any other https address of a `louditude-importer.json` or an `.ltimporter` file works too.

For an update, raise `version`, pack and push. The editor looks for updates when the player presses **Check for updates**. If the repository moves, leave a `louditude-importer.json` with `{ "movedTo": "<new address>" }` in the old place.

## Where the script runs

In a worker inside a sandboxed frame. It has no page, no DOM, no Web Audio and nothing of the editor. `OffscreenCanvas`, WebAssembly and workers of its own work. It must be one classic script with one `onImport` call; bundle several modules into one file first.

`onImport` gets:

| | |
|---|---|
| `importId` | Which tile the player picked (`imports[].id`) |
| `file` | The file, or `null` for an import without `extensions` and `startsWith` |
| `batch` | `null`, or `{ song, options }` when players import many files, see below |
| `language`, `edition` | The editor's language (`"en"`, `"de"` …), `"full"` or `"light"` |
| `ask(…)`, `dialog(…)` | Windows, see below |
| `progress(text)` | A line under the progress bar |
| `decodeAudio(blob, { sampleRate })` | A recording as samples: `{ sampleRate, duration, channels: [Float32Array] }`, 44100 Hz by default, 300 MB at most |
| `audioFromLink(url)` | Full only. The sound of one YouTube video as an MP3 `Blob`, or `null` when the player says no. The editor asks the player every time |

Return the song, or `null` when there is nothing to import. A thrown error is shown to the player. The player can cancel at any moment, which ends the worker.

### Internet

With `"internet": true`, `fetch()` works in the Full edition as on a page, to any https site on the usual port:

- No cookies or logins of the player go out, and `Set-Cookie` does not come back.
- An IP address and `localhost` are refused.
- An answer comes whole, 300 MB at most. A request body may have 32 MB. `AbortSignal` works.

In Light there is no internet: a web page may read another site only when that site allows it.

## Windows

`ask({ title, text, fields, confirm })` is the short way: fields, one button, and the values by the fields' `id`.

`dialog(view, data)` is a window of your own. You describe it, and the editor draws it with its own controls. `view(data, { close, draw })` returns what to show and is called again after everything the player does.

```js
const picked = await dialog((data, { close }) => ({
  title: data.song?.title ?? "Find a song",
  wide: Boolean(data.song),
  content: [
    !data.song && { type: "text", bind: "link", label: "Link" },
    data.song && { type: "table", columns: ["", "Track"], rows: data.song.tracks.map((track) => [{ type: "switch", bind: [track, "on"] }, track.name]) },
  ],
  buttons: [data.song
    ? { label: "Import", primary: true, click: () => close(data) }
    : { label: "Find", primary: true, disabled: !data.link, click: async () => { data.song = await load(data.link); } }],
}), { link: "", song: null });
```

| Part | Meaning |
|---|---|
| `bind` | A key of `data`, or `[object, key]`: the field shows it and writes it. `change(value)` runs after that |
| `click` | A button's function. While its promise runs, the buttons are off. An error it throws is shown in the window, which stays open |
| `close(value)` | Ends the window; `dialog()` resolves with the value |
| `draw()` | Shows the window again after something that did not come from the player |
| `false`, `null` | Leave a gap. Keep the gaps: the place in the list is how the editor knows a field again |

| Elements | |
|---|---|
| Texts | a plain string, `heading`, `note`, `alert` (`kind`), `steps`, `progress`, `divider` |
| Layout | `row`, `column`, `box`, `group` (folds), `table`; `grow` and `width` on anything |
| Media | `image` (a `Blob`; `click` gets `{ x, y }` from 0 to 1), `player` (a `Blob`) |
| Fields | `text`, `number`, `slider`, `switch`, `select`, `choice` (one of a list), `choices` (several), `files`, `audioFiles` (names, lengths and order), `stems` |

Options of a list are `{ value, label, note, icon, image }` or a plain text.

`{ type: "stems", bind: "stems", guitars: ["Lead", "Rhythm"] }` shows the editor's own options for splitting the recording. Start with `null` and return the value as `stems`.

There are no links and no picture addresses on purpose: an address could carry the player's data out of the sandbox.

## The song

| Field | Meaning |
|---|---|
| `title`, `artist`, `album`, `year`, `credits` | Texts |
| `findAlbum` | `true`: without an album and a cover, the editor looks them up by title and artist |
| `cover`, `preview` | An image and an MP3, as blobs. Without a preview the editor makes one |
| `audio` | `[{ name, file }]`, at least one, 1 GB together |
| `score` | `{ name, file }`: Guitar Pro 3 to 8, MusicXML or alphaTex; the extension says which |
| `parts` | `[{ name, type, tracks, hands, capo, presets }]`. `type`: `guitar`, `bass`, `piano` or `drums`. `tracks`: numbers of the score's tracks, several are merged. `hands`: `"R"` or `"L"` per track, for keys. `capo`: only when the score does not say it |
| `barStarts` | Where each bar starts in the recording, in seconds. Without them the song keeps the score's own tempo |
| `a4` | The tuning of A4 in Hz, 440 without it |
| `lyrics` | Lyrics tracks, as in `lyrics.json` of a song file (`src/services/LyricsService.js`) |
| `stems` | What the `stems` element gave |
| `notice` | A sentence for the author, 200 characters at most, shown for a moment when the song is open. Say here what you decided by yourself |
| `songs` | How many songs the file holds, 1 without it |
| `broken` | What is wrong with the file, 200 characters at most, when the song will not be right |

The editor checks every field (`src/importers/songDraft.js`) and says which one is wrong.

## Many files

With `"batch": "Many songs"` in an import of the manifest, a second tile with that title takes a folder or many files at once, and the editor saves each song by itself.

Your function is first called once without a file, with `batch.song` = `null`. Open a window with the options that are worth setting for all songs and return what was chosen, as plain data. The editor puts the window's content among its own settings and presses its `primary` button when the player starts. Without such options return `null`.

Then it is called once per song. `batch.song` is the number of the song in the file, from 0; return `songs` when there are more, and the editor asks for the others. `batch.options` is what you returned before.

- Take those options and open no window for them. Whether songs are split into stems is the editor's own setting here.
- Open a window only for a question about this song that you cannot answer. The editor puts the song aside and calls you again at the end, when the player is asked. Give the window a usable choice and a `primary` button: the player can take the default for all songs that are left.
- Return `broken` instead of showing a warning. The player says beforehand whether such songs are wanted.

`notice` and `broken` are shown in the report at the end.

## What stays the same

A field or a function of `api: 1` keeps its meaning. New ones may be added. A window element the editor does not know stops the import with its name.

## What the sandbox does not protect from

An importer sees the file it is given and everything the player types into its window. One with internet access can send that anywhere. Install importers only from people you trust.
