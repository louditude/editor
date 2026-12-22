---
title: Importers (import plugins)
type: system
status: in-progress
code:
  - src/importers/
  - src/components/Modals/ImportHub.vue
  - src/components/Importers/
  - src/components/Modals/IntroModal.vue
  - src/App.vue
  - src/locales/en/importers.json
  - public/index.html
  - electron/main.cjs
  - electron/importer-net.cjs
  - electron/link-audio.cjs
  - src/audioTools/audioTools.js
  - importers/
  - tools/importer-kit/
  - scripts/third-party-notices.cjs
  - scripts/check-bundle.mjs
  - scripts/make-pack.mjs
related:
  - open-source.md
  - architecture/process-model.md
  - flows/import-psarc.md
  - flows/import-songsterr.md
  - testing/test-scripts.md
last_verified: 2026-12-23 @ 5c4ae0d (+ the catalogue without versions); before: 2026-12-22 @ d359bda (+ uncommitted: the catalogue has its own assets); before: 2026-12-21 @ d359bda (+ uncommitted: barPlan.js and soundPresets.js shared); before: 2026-12-21 @ 3d76227 (+ uncommitted: lyrics and preset changes on every pass of a repeat); before: 2026-12-20 @ 3d76227 (+ uncommitted: the fixes of the bug hunt); before: 2026-12-20 @ 2db74d5 (+ uncommitted: the public copy for GitHub); before: 2026-12-20 @ a5e3770 (+ uncommitted: fewer starts of yt-dlp, one question at a time); before: 2026-12-19 @ af9670c (+ uncommitted: yt-dlp's JavaScript engine); before: 2026-12-19 @ af9670c (+ uncommitted: the other tracks in the score); before: 2026-12-19 @ af9670c (+ uncommitted: importers without a list of sites); before: 2026-12-19 @ 2fa9895 (0.5.0)
---

# Importers (import plugins)

An importer turns a foreign file into a song. It is a separate, signed package that a player installs; the editor itself names none and ships none (game ADR 0145, task `T-464`). Both editions have the window, and an importer states which of them it runs in. Everything that is not `.sngzip`, Guitar Pro, MusicXML or audio comes in this way: the editor has no archive code, no keys and no site of another company, and names none (§ What the editor may not carry).

Built: the Import window, installing and updating, the sandbox, windows of the importers' own, internet access (desktop app), the song draft, an example (ABC notation), audio from a link (desktop app), the CDLC importer (`importers/cdlc/`), the Songsterr importer (`importers/songsterr/`, Songsterr Import) and the catalogue page (`importers/catalogue/`). Both importers (CDLC Import 1.0.1, and Songsterr Import 1.0.0 under its first name Online Tab Import) and the catalogue are published since 2026-12-19; the editor with the window is not. The built-in **Import PSARC** and **Import Songsterr** of the desktop app are gone from the working copy since the same day: the next release has neither.

## The window (`ImportHub.vue`)

Start page → **Import** ("CDLC and other formats and services"). From top to bottom: a tile per import that the installed importers bring; the installed importers with **Check for updates**, Update and Remove; **Add importer** (drop a `.ltimporter`, choose the file, or paste an address); **Plugin catalogue** (the page on Bunny, `louditude-editor.b-cdn.net/importers/index.html`, opened in the browser; the address is `VUE_APP_CATALOGUE_URL` in `.env`, and a build without it has no such button; it becomes `https://louditude.com/plugins` when the new site has that page).

- Any file dropped on the start page that is not a `.sngzip` opens the window. An importer is offered for installing. A song goes to the importer that takes its extension; with several, the tiles show those and the player picks; with none, the window says so.
- Before installing, the window shows the author ("not checked"), the author's own description in quotes, where the package came from, which hosts are asked for updates, and what an importer can reach: only the file it is given, or also the internet.
- While an import runs, the window shows its progress text or the importer's own window. The importer's name stays at the bottom left, and Cancel (ours, always there) ends it at once.

## Package (`packageFormat.js`)

A `.ltimporter` file is JSON: `{ louditudeImporter: 1, manifest: "<JSON text>", code: "<script text>", publicKey, signature }`. At most 16 MB.

| Manifest field | Meaning |
|---|---|
| `id` | `author.name`, lowercase; never changes |
| `version` | `x.y.z` |
| `api` | The contract version, now `1`; a higher one asks for a newer editor |
| `name`, `author`, `description` | Shown to the player; no product names of other companies in ours (game ADR 0117) |
| `editions` | `["full"]` or `["full", "light"]`; refused in the other edition |
| `internet` | `true` = it may connect to any site, Full only; the player is told before installing. Missing = no internet |
| `imports` | One tile each: `id`, `title`, `description`, `icon` (`mdi-…`), `extensions` (`[".abc"]`; empty = asks by itself, no file) |
| `updates` | Up to five https addresses asked for a newer version besides the one it was installed from |

Signature: ECDSA P-256 / SHA-256 over the exact manifest and code text (chosen when Full ran on Electron 34, which had no Ed25519 in WebCrypto). It proves that an update comes from the maker of the installed version. It says nothing about who that is or whether the importer is good. An update with another key is refused.

Packages are kept in the browser's IndexedDB (`louditude-importers`) on the player's computer and checked again at every start (`importerStore.js`).

## Addresses and updates (`repository.js`)

A repository page on GitHub or GitLab, a file in it, or any https address. The repository keeps `louditude-importer.json` in its root: `{ "id", "version", "package": "file.ltimporter" }`. `{ "movedTo": "<address>" }` points to a new home (one step, no chains).

- The package must sit in the repository, not in a release: a web page may read `raw.githubusercontent.com` and GitLab's files API, but not GitHub release files or GitLab's `/-/raw/` (measured 2026-12-19).
- **Check for updates** asks the first place that answers with this importer's id, the repository before the catalogue (§ Known limits). Nothing is asked by itself.
- Reading stops at 64 KB for `louditude-importer.json` and 16 MB for a package, whatever the server says about the size; https only, also after a redirect. An escaped slash or `..` in an address is refused: it could lead to another repository than the one shown.

## Sandbox (`frame.js`, `runImporter.js`)

The code runs in a worker inside a hidden frame with `sandbox="allow-scripts"`:

- The frame has an origin of its own (no editor page, storage or `musicEditorShell`) and a policy without any network. The importer's `fetch()` is ours: it asks the editor (below).
- The editor page's `frame-src 'none'` (`public/index.html`) keeps a frame from navigating away with data. The frame itself is a `srcdoc`, which that rule does not cover.
- The worker has no page. A busy importer does not freeze the editor, and removing the frame ends it.
- In the desktop app the system's own sandbox is on (`sandbox: true`, `electron/main.cjs`).

> [!GOTCHA] Never run importer code in the frame itself. Code with a page can open a nested frame and send data out over WebRTC: Chromium has no policy against it (the `webrtc` directive is unknown to it), and deleting `RTCPeerConnection` does not reach the nested frame. Measured 2026-12-19. In a worker there is no WebRTC.

> [!GOTCHA] The scripts in `frame.js` are texts. A function turned into text breaks after the build (renamed variables, helpers outside it).

## Internet (`electron/importer-net.cjs`, desktop app only)

`fetch()` works as on a page, for an importer with `internet: true`, to any site: `await fetch("https://api.example.com/song/7")` gives a normal `Response`. The request goes worker → editor page (`runImporter.js`) → `musicEditorShell.importerNet` → main process, which checks it:

- https on the usual port only, to a site's name, also after a redirect (five at most). An IP address or `localhost` is refused, and the certificate has to fit the name, so an importer does not reach the player's own network.
- A session of its own, in memory: no cookies or logins of the player, and `Set-Cookie` is not passed on. Headers that belong to the browser (`Cookie`, `Origin`, `Referer`, `Sec-…`) are dropped; `User-Agent` may be set.
- An answer comes whole, 300 MB at most; a request body 32 MB. A site silent for 45 s counts as not answering. `AbortSignal` works. Cancel stops everything on the way.

> [!GOTCHA] Chromium's `Request` drops a `User-Agent` header without a word. `frame.js` carries it separately.

In a browser there is no such bridge: a web page may read another site only when that site allows it. That is why `internet` and the Light edition exclude each other.

**No list of sites** (owner, 2026-12-19: "let's remove this check by domains, we only make more trouble for ourselves"). Until 0.5.0 an importer reached only the hosts in its manifest. A service that moved its files would have needed a new version of the importer, and the list protected little: its author wrote it.

## Audio from a link (`electron/link-audio.cjs`, desktop app only)

`await audioFromLink("https://youtu.be/…")` gives the sound of a YouTube video as an MP3 `Blob`, or `null` when the player says no. The importer passes the link and nothing else:

- `linkAudio.js` takes only a link to one YouTube video (`videoLink.js`) and keeps its 11-character id. Anything else is an error, before any question.
- `LinkAudioDialog.vue` asks the player each time: the importer's name, the address, and that yt-dlp or FFmpeg will be installed when one is missing. Progress, an error with **Try again**, and **Cancel** are in the same window. Cancel during a download ends the program and goes back to the question.
- The main process checks the id again, builds the address and every argument itself, installs yt-dlp when it is missing (`src/audioTools/audioTools.js`, shared with the command-line import) and returns the file. Sounds stay a week in `<temp>/louditude-link-audio/<video id>/`.
- **YouTube cookies** (under Advanced) is the player's setting, kept in `localStorage` (`louditude-editor.link-audio.cookies`), one of a fixed list of browsers. Importers do not see it. The section opens by itself when YouTube refuses. On Windows the list holds only Firefox (`cookieBrowsers` in `videoLink.js`, since 2026-12-19): Chromium browsers lock their cookies and encrypt them for themselves, so yt-dlp ends with "Could not copy Chrome cookie database", running or closed (yt-dlp issue 7271). A choice saved before that is no longer in the list counts as none.
- **The JavaScript engine** (since 2026-12-19): yt-dlp needs one to read YouTube and brings none. It gets the program it was started by, `--js-runtimes node:<process.execPath>` with `ELECTRON_RUN_AS_NODE=1` for yt-dlp alone: the desktop app is Node 24 when started so, and nothing more is downloaded. A yt-dlp of the user's own that is too old for the option runs without it.
- **As few starts of yt-dlp as possible** (since 2026-12-20): the macOS program unpacks itself at every start, 24 s on the MacBook Pro 2019 and 8 s on an M1, even for `--version`, and 1.0.0 started it four times per download, five when it updated itself. Our own copy is therefore taken as it is (`installYtDlp` keeps only one that started), and it is not updated beforehand: a download that fails fetches the newest yt-dlp, at most once a day, and tries again (`renewYtDlp`). A tab with its clip: 217 s before and 64 s after on the Mac 2019, 70 s and 37 s on the M1.
- **A refusal:** a 403 is tried once more after 3 s, when there is no newer yt-dlp to fetch. Then the window says what to do, with yt-dlp's error line under it. The reason is read from the `ERROR:` line alone; a login that cannot be read is its own message (`ytDlp.cookies`).

> [!GOTCHA] Never pass text from an importer to yt-dlp. Its options can run commands, read browser cookies and write anywhere.

In Light the function ends with "only in the full version". An importer that can do without it can catch that.

## What an importer writes

```js
louditude.onImport(async ({ importId, file, language, edition, ask, dialog, decodeAudio, audioFromLink, progress }) => {
  const { tempo } = await ask({ title: "…", text: "…", confirm: "Import",
    fields: [{ id: "tempo", type: "number", label: "Tempo", value: 120, min: 30, max: 300 }] });
  progress("Reading the notes");
  return { title, artist, audio: [{ name, file }], score: { name: "score.gp5", file }, parts: [{ name, type: "guitar", tracks: [0] }], barStarts };
});
```

A classic script (bundled into one file), one `onImport` call. No DOM and no Web Audio; `OffscreenCanvas`, WebAssembly and workers of its own work. `await decodeAudio(blob, { sampleRate })` gives a recording as samples (`{ sampleRate, duration, channels: [Float32Array] }`, 44100 Hz by default): the editor decodes it, 300 MB at most. `null` = nothing to import; a thrown error is shown to the player.

### Its own window: `dialog(view, data)`

The importer describes the window, the editor draws it with its own controls (`importerWindow.js` reads the description, `ImporterWindow.vue` and `ImporterElement.vue` draw it). `view(data, { close, draw })` returns what to show; it is called again after everything the player does, so it only says how the window looks for this `data`.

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
| `click` | A button's function. While its promise runs, the buttons are off and a bar shows with the `progress()` text. An error it throws is shown in the window, which stays open |
| `close(value)` | Ends the window; `dialog()` resolves with the value |
| `draw()` | Shows the window again after something that did not come from the player (a slow comparison that was not awaited) |
| `false`, `null` | Leave a gap. Keep the gaps: the place in the list is how the editor knows a field again |

Texts: a plain string, `heading`, `note`, `alert` (`kind`), `steps`, `progress`, `divider`. Layout: `row`, `column`, `box`, `group` (folds), `table`; `grow` and `width` on anything. Media: `image` (a Blob; `click` gets `{ x, y }` from 0 to 1), `player` (a Blob). Fields: `text`, `number`, `slider`, `switch`, `select`, `choice` (one of a list), `choices` (several), `files`, `audioFiles` (names, lengths and order, as in New song), `stems` (below). Options: `{ value, label, note, icon, image }` or a plain text. An element the editor does not know stops the import with its name.

`ask({ title, text, fields, confirm })` is the short way: fields with an `id`, one button, the values by id.

`{ type: "stems", bind: "stems", guitars: ["Lead", "Rhythm"] }` shows the editor's own options for splitting the recording into stems (`StemSplitOptions.vue`): the split, the guitars by part when there are two or more, and the rows for missing stems. The importer only carries the value: start with `null`, return it as `stems` in the draft, and the editor starts the split after the import (Full; on by default there). In Light the boxes open "Full version only".

There are no links and no picture addresses on purpose: an address can carry data out of the sandbox.

> [!GOTCHA] The editor shows a typed value at once and the importer's next window repeats it. Each window carries the number of the last change it knows (`seq`), and a field ignores an older one. Without that, a slow window would undo what was typed since.

### The song draft

`songDraft.js` checks every field:

| Field | Meaning |
|---|---|
| `title`, `artist`, `album`, `year`, `credits` | Texts |
| `findAlbum` | `true`: when the draft has neither an album nor a cover, the editor looks them up by title and artist (iTunes, MusicBrainz) |
| `cover`, `preview` | Image / MP3 blobs; without a preview the editor makes one, at save when there are no `barStarts` |
| `audio` | `[{ name, file }]`, at least one, 1 GB together |
| `score` | `{ name, file }`: GP3–GP8, MusicXML or alphaTex; the extension says which. It may hold tracks that no part plays: the editor reads chord names and finds chords from all of them (`reference/chord-names.md`) |
| `parts` | `[{ name, type, tracks, hands, capo, presets }]`: `guitar` / `bass` / `piano` / `drums`, score track numbers (several = merged), `"R"` / `"L"` per track for keys. `capo`: only when the score does not say it. `presets`: `{ name, code, timestamps }` as in a song file (`formats/preset-chain.md`) |
| `barStarts` | Seconds in the recording where each bar starts, in playing order; a score with repeat signs may also give one per written bar, and the editor places the later passes by the score's tempo (`playedBarStarts`); without them the score's tempo stays, for music made from the score or a song the author syncs by hand (lyrics and preset switches then on the score's tempo too). Lyrics and preset changes stand on the same grid as `barStarts`; given per written bar (or with none), the editor puts each on every pass of its bar when it writes the repeats out (`draftTimesOnEveryPass` in `src/services/scoreRepeats.js`, since 2026-12-21): one on the first downbeat or before it (the starting sound) stays once |
| `a4` | Tuning of A4 in Hz, 440 without it |
| `lyrics` | Lyrics tracks (`formats/lyrics.md`) |
| `stems` | What the `stems` element gave: `{ split, guitars, moves }` |

`SongDraftImportService.js` builds the project from it, then comes the question about found chords, and only after its answer the stem split (`handleSongDraft` in `App.vue`): the first split on a computer opens windows of its own, which lay over the question in 1.0.0.

## What the editor may not carry

`scripts/check-bundle.mjs` fails a build that holds an archive key or one of the words Rocksmith, Songsterr, PSARC, in any case, anywhere: in a text, in a comment, inside a name of a variable, in a file name (game ADR 0114, 0117, 0145). "CDLC" is allowed. It runs at the end of `npm run pack:stage` and on both editions at a publish.

- `src/psarc/`, `src/sng/`, `src/wem/` and `src/songsterr/` stay in this repository as the importers' code (and the command-line tools'). No file of the app imports them.
- What both sides need lives outside them: `src/tones/` (tone templates, keys presets, `soundPresets.js`: a sound's template and a part's presets), `src/services/partMerge/barPlan.js` (tracks merged by bars, also used by Import parts), `src/utils/albumLookup.js`, `src/utils/loadScoreHeadless.js`, `src/audioTools/audioTools.js`.
- An importer's messages are in its own `locales/`, checked together with the editor's (`tools/i18n/check-locales.mjs`); its licences are in its own `third-party/`.

## Making one

`importers/abc/` is the example: `manifest.json` (plus `main`, the script's name) and `importer.js`.

```
node tools/importer-kit/pack.mjs keygen <key file>
node tools/importer-kit/pack.mjs pack importers/abc --key <key file>
```

An importer made of several modules, or one that reuses the editor's own code, is bundled first: `tools/importer-kit/build.mjs` (`buildImporter({ folder, define, outDir, privateKey })`, `readTexts(folder, pick)` for texts: the importer's own `locales/<language>.json` and, from the editor's `src/locales`, the keys `pick` names). The two importers below use it. It also writes everything their repositories need (next section), refuses a script that names a folder of this computer, and takes out `import.meta.url`, where webpack would write one.

The second command writes `<id>.ltimporter` and `louditude-importer.json`. The key stays private and backed up, outside every repository: without it, installed copies accept no update.

## Publishing one

The output folder of `build.mjs` is the importer's repository, to commit as it is: the package, `louditude-importer.json`, `manifest.json`, the script, `README.md` and `LICENSE` (from the importer's source folder) and `third-party-notices.txt` (the editor's own notices plugin, `others` = code in the script that is not from npm).

- **`importers/home.json`** holds the addresses: `repositories` (one per importer id) and `catalogue` (the folder of the catalogue page: `importers/` on the Bunny zone `louditude-editor`, the only thing there, game ADR 0146; `scripts/bunny-storage.mjs` uploads with the zone password from `~/.louditude/bunny-full.json`). The build puts them into the manifest's `updates`. With `--key` it stops when the importer has no repository, and warns when there is no catalogue: such a copy loses its updates if the repository goes away.

> [!GOTCHA] **CDN cache.** Out of the box the pull zone caches every file for 30 days and ignores the query string (measured 2026-11-22). Its Edge Rules (owner, Bunny dashboard: **Override Cache Time** `0` and **Override Browser Cache Time** `0` for `json`, `html`, `css`) keep the catalogue fresh. Other kinds of files stay cached for 30 days after a change or a deletion, until a **Purge**. Link to `/index.html`, not `/`.

- **Pushing:** commits carry the account's own name and GitLab's no-reply address, and no AI attribution lines (owner, 2026-12-19). The remote is `https://oauth2@gitlab.com/…`: Git Credential Manager keeps a GitLab sign-in under the name `oauth2`, so any other name in the address asks to sign in at every push.
- **Checked 2026-12-19** from the real addresses: CDLC Import installs in Full and Light, Online Tab Import in Full and is refused in Light with the reason, and Full finds CDLC Import through the catalogue.
- **Keys:** one per importer, `~/.louditude/keys/importer-<name>-p256.pem`, made 2026-12-19. A lost key means a new id and a new install for every player.
- **The catalogue:** `node importers/catalogue/build.mjs [--out <folder>] [--publish]` (the second uploads it to the zone) → `.pack/importers/catalogue/`: `index.html` with each importer's address and a Copy button (no version: the page does not follow the repositories, owner 2026-12-23) (Bootstrap 3 from its own `importers/catalogue/assets/`, the look the editor's download page had until 2026-12-22; texts in `catalogue.json`, checked for product names), and `<id>.json` with `movedTo`, the second update address. When a repository moves, change `home.json` and publish the catalogue again.

## The CDLC importer (`importers/cdlc/`)

Reads `.psarc` in both editions. `build.mjs` bundles the editor's own `src/psarc` and `src/sng` with `importer.js` into one script (texts, the Vorbis codebook `packed_codebooks_aoTuV_603.bin` inside) and packs it: `node importers/cdlc/build.mjs [--key <key file>]` → `.pack/importers/cdlc/` (ignored by git; a throwaway key without `--key`).

Its window: the song (a list when the archive holds several), splitting into stems, and under Advanced **Cut the silence before the music** (on) and **Start beat shift**. A squeezed first bar brings up a question. The rules: `src/psarc/song-timing.js`, `src/utils/leadingSilence.js`, `src/services/start-beat-shift.js`. How it reads a song: `flows/import-psarc.md`.

The archives of the game's own installation are refused in every copy signed with the importer's key (`RELEASE`, game ADR 0114); a local build follows the owner's switch in `src/psarc/game-archives.js`.

> [!GOTCHA] 1.0.0 went out without that refusal: it was built while the owner's switch was off, and the build did not look at it (found the same day). 1.0.1, published the same day, has it, and `tests/importer-cdlc.js` tests the signed build. An installed 1.0.0 is offered the update.

Compared with the built-in import it replaced, on real files, 2026-12-19: 270 songs read the same in Node, 17 songs through both imports in Electron (notes, tunings, capo, presets, beats, lyrics and cover the same, audio at the same place). With the silence cut, 14 songs (two with a squeezed first bar): the same bars left out, the sound and the first notes moved by the same amount; on 7 of them every note, beat, preset and word compared. One song takes 1 to 4 s instead of 20 to 60 s: nothing is encoded. Differences:

- The recording stays the archive's own Ogg instead of a 128 kbps MP3, so files can be larger and are mostly 44.1 kHz.
- A song without a recording is refused; the built-in import made one without audio.
- The silence is cut between two Vorbis packets (`wemToTimedOgg(wem, codebooks, cutSeconds)`), so up to 0.05 s more of it stays. Notes, bars, presets and lyrics move by what was really cut.

> [!GOTCHA] The shared WEM converter writes position 0 on every Ogg page. The built-in import never noticed, because it encoded the audio again. Kept as it is, such a file shows a wrong length (4:04 for 3:46) in the editor, and the game reads the length from the same positions. `wemAudio.js` writes the right ones.

## The Songsterr importer (`importers/songsterr/`)

Reads a Songsterr tab by its link or song id, Full only: it needs the internet and, for the recording, audio from a link. `node importers/songsterr/build.mjs [--key <key file>]` → `.pack/importers/songsterr/`. It reads `www.songsterr.com` and the host that keeps the notation, a CloudFront address. When that one fails, the importer takes the address from the song's page, which names it for the browser (`findCdnBase`, `src/songsterr/client.js`, since 1.0.1). The second, spare host of 1.0.0 refuses every file (403 on three songs, 2026-12-19) and is gone.

Its window has two steps: the link; then the tracks with type, hand and part, the tracks that fit together, conflicts by bars, the clip, YouTube or own files, splitting into stems. The rules are the editor's own modules (`src/songsterr/client.js`, `convert.js`, `barMerge.js`, `tones.js`, `lyrics.js`); `parts.js` holds the table's rules. The song draft carries no album: `findAlbum` lets the editor find it.

The site gives no bar times since 2026-12-19 at the latest, so a song comes on the tab's own tempo and is synced by hand (`flows/import-songsterr.md` § Without bar times).

Compared with the built-in import it replaced, in Electron, 2026-12-19: 4 real tabs, 5 imports of 2 to 12 parts, with an own audio file and the site's real answers; the same notes, hands, presets, beats, words, chords and A4. Two of the imports once more with made-up bar times, also the same. The only difference seen: the album's name in another case, which changes from one lookup to the next. "Bohemian Rhapsody" went through the real window in 3.4 s, with a stand-in for the download; a sync point dragged with the mouse then moved the words, presets and lights by the same distance.

## What 1.0.0 fixes

Until editor 1.0.0 nobody but us writes importers, so the contract may change without a new `api` number. From then on a field or function keeps its meaning; new ones may be added, and an importer that needs one raises `api`. Looked through for this on 2026-12-19 (owner: "now we make the best architecture"):

- **The list of sites** is gone (§ Internet).
- **Songsterr Import** is the tab importer's name, id `insomnia.songsterr-import` (owner, 2026-12-19: tab downloaders with that name live on GitHub anyway). It was Online Tab Import, `insomnia.online-tab-import`. To the editor a new id is another importer, so a copy of the old one is removed by hand. Only the importer, its repository and the catalogue say the name; the editor, its download page and its release notes still name no other product (game ADR 0117).
- **`chordSources`** is gone from the song draft. It was the chord detector's own note lists (ticks, voices, roles), so the detector could never have changed again. The tracks go into the score instead.
- What a draft still shares with the editor are formats that song files have anyway: presets (`formats/preset-chain.md`), lyrics (`formats/lyrics.md`), Guitar Pro / MusicXML.

## Known limits

- A hostile importer can waste memory and time until the player cancels; it can ask for anything in its window, under its own name.
- An importer with `internet` can send whatever the player gave it (the file, what was typed) anywhere. The line before installing is the only check.
- Audio from a link takes 25 to 65 s on a Mac, most of it yt-dlp's own start. The unpacked build of yt-dlp (`yt-dlp_macos.zip`) may start faster; not tried.
- No logins: requests carry no cookies, so a service that shows songs only to a signed-in player cannot be read.
- The editor asks for newer versions only when the user presses **Check for updates** in the Import window (owner, 2026-12-20; `checkForUpdates`). One request per importer: the address it came from, and the next one (the repository, then the catalogue) only when that does not answer or no longer has the importer. The owners of those addresses see the request; the hosts are shown before installing. A repository that still answers but hides an update is not noticed.
- GitLab answers 60 requests an hour from one network without a login, its web pages included (docs.gitlab.com, GitLab.com rate limits; hit on 2026-12-19, `429` with `Retry-After: 3600`). Installing from an address costs two, a check one per importer. Past the limit the window says "Too many requests to gitlab.com from your network" (`importers.tooManyRequests`; `Retry-After` is not readable from a page). Players behind one shared address share the 60. The first build of 1.0.0 asked twice per importer at every opening and said "does not answer".
- No lyrics from a CDLC file into a song that is already open: Lyrics → **From Rocksmith PSARC** went with the built-in import (2026-12-19). An importer makes whole songs only.
