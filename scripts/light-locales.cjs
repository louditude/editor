/**
 * Webpack loader for the Light (browser) build: drops the Full-only messages from the translation files,
 * so the public editor.louditude.com carries no text that names the desktop imports' sources (game ADR 0117).
 *
 * - Whole Full-only namespaces never reach the Light bundle at all: `src/i18n/index.js` leaves their files
 *   out of the Light context (keep its regular expression in step with FULL_ONLY_NAMESPACES).
 * - The Full-only keys of the shared namespaces are deleted here, per file, before webpack parses the JSON.
 *   A key used by Light code must never be listed: Light would show the key path.
 *
 * vue.config.cjs applies the loader to `src/locales/<lang>/*.json` of every non-Full build;
 * scripts/check-light-bundle.mjs proves the result on the built files.
 */
'use strict'

/** Namespaces only the Full edition uses (the PSARC and Songsterr dialogs and services, the desktop shell's texts). */
const FULL_ONLY_NAMESPACES = ['importPsarc', 'psarc', 'importSongsterr', 'songsterr', 'shell']

/** Full-only keys of shared namespaces (a path deletes the whole subtree). */
const FULL_ONLY_KEYS = [
  'app.errors.songsterrImportFailed',
  'app.errors.psarcImportFailed',
  'checklist.items.lyrics.hint',
  'errors.songsterr',
  'errors.psarc',
  'errors.ffmpeg',
  'errors.ytDlp',
  'intro.psarc',
  'intro.songsterr',
  'intro.dropHint',
  'intro.dropOverlay',
  'lyrics.import.fromPsarc',
  'lyrics.empty',
  'lyrics.psarcTimingNotice',
  'lyrics.errors.psarcRead',
]

function deletePath(object, keys) {
  let node = object
  for (let i = 0; i < keys.length - 1; i++) {
    node = node && node[keys[i]]
    if (!node || typeof node !== 'object') return
  }
  if (node) delete node[keys[keys.length - 1]]
}

/** The JSON of one translation file without its Full-only keys. */
function stripFullOnly(source) {
  const data = JSON.parse(source)
  const [namespace] = Object.keys(data)
  if (FULL_ONLY_NAMESPACES.includes(namespace)) return JSON.stringify({ [namespace]: {} })
  for (const key of FULL_ONLY_KEYS) {
    const [first, ...rest] = key.split('.')
    if (first === namespace) deletePath(data[namespace], rest)
  }
  return JSON.stringify(data)
}

module.exports = function lightLocales(source) {
  return stripFullOnly(source)
}
module.exports.FULL_ONLY_NAMESPACES = FULL_ONLY_NAMESPACES
module.exports.FULL_ONLY_KEYS = FULL_ONLY_KEYS
module.exports.stripFullOnly = stripFullOnly
