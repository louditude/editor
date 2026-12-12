---
title: Localization (the editor's languages)
type: system
status: in-progress
code:
  - src/i18n/index.js
  - src/i18n/languages.js
  - src/i18n/t.js
  - src/i18n/errors.js
  - src/locales/
  - scripts/light-locales.cjs
  - src/components/LanguageMenu.vue
  - electron/shell-texts.cjs
  - shell/locales/
  - tools/i18n/check-locales.mjs
related:
  - architecture/ui-theme.md
  - architecture/process-model.md
  - architecture/updates.md
  - architecture/stem-engine.md
last_verified: 2026-12-11 @ 16f0e8f (+ uncommitted game T-418: extended range imports, settings and package checks); before: 2026-12-08 @ 16f0e8f (+ uncommitted: Split on any track, Merge into, Move a fragment; part note speed)
---

# Localization (the editor's languages)

Since 2026-10-29 (game `T-263`, owner; expanded 2026-11-11 and 2026-11-19) the editor speaks the game's fourteen languages: English (the source), Spanish, German, French, Italian, Ukrainian, Polish, Turkish, Portuguese, Japanese, Korean, Simplified Chinese, Traditional Chinese and Russian, in both editions (the Light site and the Full desktop app). The rules are the game's (game repo `Docs/Systems/Localization.md`: interface translated normally, song data in Latin, musician jargon the way musicians say it, brands untouched); uk / ru address the user with the formal, capitalised "Vy" (owner 2026-10-29), de "du", es / it "tu", pl "ty", tr "siz", fr "vous", ko polite without 당신, zh-Hant 您, like the game. Translations are AI-made (first pass 2026-10-29), not yet reviewed by native speakers.

## Nine-language source expansion (2026-11-11)

Shared order: English, Spanish, German, French, Ukrainian, Portuguese, Japanese, Simplified Chinese, Russian (`en`, `es`, `de`, `fr`, `uk`, `pt`, `ja`, `zh-Hans`, `ru`). The new three contain all 813 English messages and 14 updater messages. Machine-translated drafts were corrected for notation/score, parts/tracks, stems, effect terminology and guitar techniques; native review is still needed. Portuguese uses neutral Brazilian wording, Japanese polite instructions, Chinese Simplified characters.

The loader accepts script-tag directories (`zh-Hans`). System-language mapping accepts Simplified Chinese tags and (until 2026-11-19, § Five more languages) excluded explicit Traditional Chinese tags; regional Portuguese/Japanese tags use their base language. Vuetify includes pt/ja/zhHans. The shell uses the same list and loads its new JSON dictionaries. Only source files changed: no build, package, publish or Electron UI verification. The installed shell picks these up with a later installer. Game pending check #350 and T-327 cover font fallback/layout; `check:i18n -- --strict --no-fonts` passed (syntax, keys, placeholders, plurals), with font coverage explicitly skipped. The normal check still checks actual Oswald glyph coverage and will report CJK gaps until fallback-font validation is implemented.

## Five more languages (2026-11-19)

Italian, Polish, Turkish, Korean and Traditional Chinese (game ADR 0113, owner: "more languages, by AI"). Shared order now `en`, `es`, `de`, `fr`, `it`, `uk`, `pl`, `tr`, `pt`, `ja`, `ko`, `zh-Hans`, `zh-Hant`, `ru` (`src/i18n/languages.js`, `shell/main.cjs`, `check-locales.mjs`). Each new language has all 905 messages in 42 namespaces, the 14 updater texts (`shell/locales/<lang>.json`) and an editor glossary (`tools/i18n/glossary.<lang>.md`), translated by one AI agent per language against the game's new glossary. Plurals: it / tr `one | other`, pl `one | few | many` (the `slavic` rule), ko / zh-Hant one form. Vuetify's own `it`, `pl`, `tr`, `ko` and `zhHant` (registered as `zh-Hant`). System language: `zh-Hant`, `zh-TW`, `zh-HK`, `zh-MO` → `zh-Hant` (before: English), other Chinese → `zh-Hans`, in the renderer (`supportedLanguage`) and the installed shell. Korean wraps between words (`:lang(ko) { word-break: keep-all }` in `src/styles/louditude.css`: the start page broke "가져오기" between syllables). `check-locales.mjs` no longer looks for CJK and Hangul characters in Oswald (`SYSTEM_FONT_RANGES`): the font stack ends in `sans-serif`, so the system's CJK font draws them, as it did for ja / zh-Hans.

Checked 2026-11-20: `node tools/i18n/check-locales.mjs` complete for all fourteen (only the 28 known "▶" lines of `presetChain.keysHint`, two per language, English included); `npx eslint --no-fix` on the changed files; the dev server's start page in ko, pl, zh-Hant, tr, it in headless Chrome (no page error, `<html lang>` follows). Not run: the main screen and dialogs in the new languages, the Electron shell and its update window, a native reader.

Proofread 2026-11-20: an AI reviewer per language read every message next to the English (60 fixes, see the changelog). With one plural form (ko, zh-Hant, ja, zh-Hans) the sentence must also read right for 1: no "all {count}" or "they" bound to the number. Stale English notes to fix in `src/locales/context`: `errors.ytDlp.missing` (no command in the text), `editPart.hands.help` (the game translates "Play a Song"; use its name), `checklist.items.lights.hint` ("Cues" not in the text).

## Language choice

| When | Language |
|---|---|
| First start | The first system / browser language the editor has (`navigator.languages`; in Electron the system's), else English (`initialLanguage`, `src/i18n/languages.js`) |
| Picked | The header's language button (`LanguageMenu.vue`, each language named in its own language), also in the start page's top-right corner. Kept in `localStorage` `louditude-editor.language` (read in a `try`: blocked storage follows the system again) |
| Desktop shell | The main process gets the pick over `shell:set-language` (its own texts) and writes `<userData>/editor-language.json`, which the installed shell's update window reads at the next start (§ Main process and updater) |

The switch is live: every text comes from `$t` in templates or computed properties; nothing is rebuilt.

## Messages

- `src/locales/<lang>/<namespace>.json`, each holding `{ "<namespace>": { ... } }` (namespaces per area: `header`, `transport`, `lanes`, `checklist`, `editPart`, `pianoPart`, `importSongsterr`, `newSong`, `partTracks`, `stems`, `mergeTracks`, `splitByNotes`, `chords`, `errors`, …; `common` for shared words). `src/i18n/index.js` merges them per language (`import.meta.webpackContext`: the package is an ES module, so webpack's `require.context` is not defined). English: 932 messages (2026-12-07: Split on any track, Merge into, Move a fragment; `splitByNotes.title` / `.start` gone with its dialog; 2026-12-08: `editPart.noteSpeed` / `noteSpeedHelp`).
- **Full-only messages never reach the Light build** (since 2026-11-22, game ADR 0117: the public site names no other product). Whole namespaces (`importPsarc`, `psarc`, `importSongsterr`, `songsterr`, `shell`) are left out of the Light `webpackContext` in `src/i18n/index.js`; single keys of shared namespaces (`intro.psarc`, `lyrics.empty`, `errors.songsterr`, …) are deleted per file by the webpack loader `scripts/light-locales.cjs` (`FULL_ONLY_NAMESPACES`, `FULL_ONLY_KEYS`; `vue.config.cjs` applies it to every non-Full build). Where Light still needs the text, it has its own neutral key next to the Full one: `intro.cdlc` / `intro.online`, `intro.dropHintLight` / `intro.dropOverlayLight`, `lyrics.emptyLight`, `checklist.items.lyrics.hintLight`; `fullVersion.features.cdlcImport` / `onlineImport` replace `psarcImport` / `songsterrImport`. A new Full-only text: add its key or namespace to the lists (and the namespace to the `index.js` regular expression); never list a key Light code reads, or Light shows the key path. `scripts/check-light-bundle.mjs` proves the built site.
- `src/locales/context/<namespace>.json`: translator notes, same keys (where a text shows, what a word means, tight places). Not loaded by the app.
- vue-i18n 11, composition mode with `$t` injected. A key missing in a language shows English (`fallbackLocale`, no console warning).
- **Plurals**: forms are the language's CLDR categories in order, `one | other` for en / de / es / fr / it / pt / tr (es / fr / it "many" → other), `one | few | many` for uk / ru / pl (`pluralRule`); ja / ko / zh-Hans / zh-Hant use one `other` branch; `$t(key, n)` or `$t(key, { n, name }, n)`.
- **Syntax**: `{name}` placeholders; a literal `@ { } | $` is written `{'@'}`. Inline markup in a sentence uses `<i18n-t keypath scope="global">` with named slots.
- **Numbers**: `formatNumber(value, digits)` and `decimalSeparator()` (`src/i18n/index.js`) for decimals on screen (the transport time `m:ss.s`, lyric times, knob values, lengths): a comma in uk / de / es / fr / ru.
- **Vuetify's own texts** (close buttons, "No data") switch with it (`vuetify/locale`, `src/plugins/vuetify.js`).

The `extendedRange` messages cover the read-only Strings field and the count label shown beside an extended part. The namespace ships in both editions.

## Code outside components

- Services, stores and utils: `t()` from `src/i18n/t.js`, dependency-free, wired to vue-i18n at start; it returns the key until then and in Node tests.
- **Node-side code** (`src/songsterr`, `src/stemEngine`, `src/psarc`, `src/sng`: Electron's main process and the CLIs import it, `scripts/pack-files.mjs` `NODE_ENTRIES`) has no translator. An error that can reach the screen carries a code: `Object.assign(new Error("English for logs"), { code: "songsterr.badLink", params })`; over IPC the main process answers `{ ok: false, code, params, error }` (`failure()` in `electron/songsterr-ipc.cjs`, `electron/stem-engine-ipc.cjs`). The renderer shows `errors.<code>` with the params (`errorText`, `resultError`, `localizeError` in `src/i18n/errors.js`); an error without a known code shows its English message. Stem engine install progress sends a `step` + `params` (`stemEngine.install.<step>`); Songsterr progress lines are translated in the main process (`shellText`, `songsterr*` keys).
- `songLength.js` (shared with `tools/song-length-refresh`) falls back to its built-in English when `t` returns the key.

## Never translated

Anything written into the song or compared in code stays English or a code: default names (`Preset N`, `Audio N`, `Lyrics N`, `Track N`, part type names from `INSTRUMENT_TYPE_NAME`, PSARC lyrics names), stem and role names, lighting source / speed values (`puls`, `audio_channel`: only their labels are translated), the "Custom" tuning value, manifest fields, file names. The game shows these to other players. Also song data on screen (part, track, section and tuning preset names), brands and formats, effect / knob / category names from the effects registry, debug UI (`DebugScoreTiming`, `DebugColorExtractor`, the header's debug menu), console logs, low-level decoder errors (`src/wem`), the release notes in the update window (written by the publisher), `document.title`.

## Main process and updater

- `electron/shell-texts.cjs`: the main process's dialogs (close with a song open, the page crashed), the menu bar and the right-click menu (role items get explicit labels), Songsterr progress. English defaults there must equal `src/locales/en/shell.json`; the renderer sends the current language's `shell` messages on start and on every switch (`sendShellLanguage`, `src/platform/electronShell.js`) and the main process rebuilds its menu. Placeholders only: no plurals there.
- The installed shell (`shell/main.cjs`, `shell/update.html`) runs before the editor: its texts are `shell/locales/<lang>.json` (flat keys), the language from `<userData>/editor-language.json`, else `app.getLocale()`, else English; passed to the update window as the `texts` query parameter. A shell change reaches users only with a new installer (`architecture/updates.md`).

## Header fit

Labels differ in length per language: `AppHeader` measures itself and, when the buttons overflow, shows them as icons with the label as a tooltip (Save keeps its label); it measures again on every language switch and resize.

## Tools and checks

| Check | How |
|---|---|
| No English left in a template, no missing key | ESLint `@intlify/vue-i18n/no-raw-text` and `no-missing-keys` (package.json; `npx eslint --no-fix --ext .js,.vue src`). Debug components are exempt |
| Translations | `npm run check:i18n` (`tools/i18n/check-locales.mjs`): same keys as English (missing ones listed; `--strict` fails on them), placeholders kept, plural form counts, every message compiles, every character in Oswald Medium / Bold (CJK and Hangul skipped: the system font draws them), `shell-texts.cjs` = `en/shell.json`, updater files, context notes point at real keys |
| Glossaries | `tools/i18n/glossary.<lang>.md`: the editor's own terms (part, audio track, sync point, lane, stems, checklist, sheet…); the game's `tools/localization/glossary.<lang>.md` wins where both speak |

**Adding text**: put the English into the namespace file (and a context note when it is short or ambiguous), use `$t` / `t()`, then translate the new keys for all thirteen non-English languages against the glossaries and run `npm run check:i18n`.

## Gotchas

> [!GOTCHA] Text put in `data()` or a module constant never follows a language switch. Use a computed property, translate in the template, or (for item lists another component keeps) a getter.

> [!GOTCHA] `vue-cli-service lint` auto-fixes the whole repo. Use `npx eslint --no-fix`.

> [!GOTCHA] Oswald has no arrows (→): the checker fails on them. Write words or ">" instead.

## Status

- 2026-10-29: infrastructure, all components and services extracted (614 English messages, 15 updater texts), translations uk / de / es / fr / ru by AI agents against the game's glossaries (`npm run check:i18n --strict`: complete, 0 problems). Checked in headless Chrome on the dev server (Full mode, no Electron): start page, main screen, Song info, Lights, Part, Audio track, Lyrics in all six languages, no page errors, no key shown instead of text; header fit at 1440 / 1280 / 1100 / 1024 / 960 px. Not run: the Electron menus, dialogs and update window in another language; the Songsterr / PSARC / stems dialogs were not opened. The owner has not seen it.
- Translator choices to confirm (owner / native speakers): uk / ru "Tochka synkhr." for Add sync (no short verb), "Minusovka" / "Pleitru" for YouTube clip kinds, "Bypass" in Cyrillic; de "Part", "Sync setzen", "Hoerprobe" for the preview; es "sincro" in tight buttons, "Lista de pasos" for the checklist; fr "Synchroniser", "Extrait" for the preview, `%` with a no-break space. Lists: each `tools/i18n/glossary.<lang>.md`.
