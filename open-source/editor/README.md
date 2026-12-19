# Louditude Music Editor

The editor makes songs for [Louditude](https://louditude.com), a music game you play with a real instrument. From a recording and a score (Guitar Pro or MusicXML) it builds one `.sngzip` file: the audio, the parts with their notes in time with the recording, sheet music, lyrics, sounds and stage lights.

There are two editions, built from the same code:

| Edition | Runs in | What it adds |
|---|---|---|
| **Light** | The browser: [editor.louditude.com](https://editor.louditude.com) | |
| **Full** | Windows, macOS 13 or newer, Linux: [download](https://dl.louditude.com/editor/) | Splits a recording into drums, bass, guitar, keys and vocals on your computer. Importers can use the internet |

The editor opens `.sngzip` files, scores and audio. Anything else is read by **importers**: separate packages that a player installs, which run in a sandbox. How to write one: [docs/importers.md](docs/importers.md), with a [small example](https://github.com/louditude/importer-example) to copy.

## Build it

You need Node.js 22.12 or newer.

```bash
npm install
npm run serve              # Light edition with live reload
npm run electron:dev       # Full edition in Electron with live reload
npm run build              # Light, into dist/
npm run build:full         # Full, into dist/
```

Installers, each on its own system, into `release/`:

```bash
npm run electron:pack:win
npm run electron:pack:mac
npm run electron:pack:linux
```

A build of your own never updates itself. The official builds do: they ask `louditude.com` where the update files are and install only packs signed with our key (`shell/`).

The stem splitter needs no setup. The Full edition installs its own Python packages and models on the first split (about 1 GB; with an NVIDIA GPU 3.7 GB, on Linux 4.4 GB).

## Where things are

| Folder | What |
|---|---|
| `src/` | The app: Vue 3 and Vuetify. `components/` the screens, `services/` scores, chords, lyrics, sheets and saving, `importers/` the sandbox, `locales/` 14 languages |
| `electron/`, `shell/` | The desktop app: the window, and the loader that keeps it up to date |
| `demucs-sidecar/`, `src/stemEngine/` | The stem splitter: its Python side, and the code that installs and runs it |
| `importers/abc/` | An example importer, also used by the tests |
| `third-party/ffmpeg/` | The FFmpeg inside the installers, with its source and build scripts |
| `tests/`, `scripts/` | Tests and build scripts |

## Test it

```bash
npm test                                                        # every file of tests/*.js
node --import ./tests/alias-register.mjs tests/chord-names.js   # one of them
npm run test:updater
npm run build && npx electron tests/importer-sandbox.cjs        # importers in a real window
npm run check:i18n                                              # translations
npm run lint
```

## Take part

See [CONTRIBUTING.md](CONTRIBUTING.md). Bugs and ideas go to [Issues](https://github.com/louditude/editor/issues).

## Licence

The code is under the [MIT licence](LICENSE). Not covered by it:

- **The name and the logo.** "Louditude", the logo and the icons (`build/`, `src/assets/louditude-icon.png`, `public/favicon.ico`) belong to the Louditude authors. If you publish a changed version, give it another name and another icon.
- **Third-party code and fonts** keep their own licences. Every build lists them in `third-party-notices.txt`.
- **The models of the stem splitter** are not in this repository. The app downloads them on first use, and their terms differ: [demucs-sidecar/THIRD_PARTY_NOTICES.md](demucs-sidecar/THIRD_PARTY_NOTICES.md).
