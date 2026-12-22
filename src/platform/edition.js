/** @typedef {'light' | 'full'} AppEdition */

const raw = String(process.env.VUE_APP_EDITION || 'light').toLowerCase()

/** @type {AppEdition} */
export const EDITION = raw === 'full' ? 'full' : 'light'

export function isFullEdition() {
  return EDITION === 'full'
}

export function isLightEdition() {
  return EDITION === 'light'
}

/**
 * The program's name, the same in every language (game ADR 0148): "Song Editor" next to our logo, "Louditude Song Editor"
 * where the logo is not: the window, the installer.
 */
export const PRODUCT_NAME = 'Song Editor'

/**
 * The edition's name on screen (the start page). A product name: kept in Latin in every language,
 * like "Full version only" / "the Light version" in the locales.
 */
export const EDITION_NAME = EDITION === 'full' ? 'Full' : 'Light'

/** The editor's public source code (MIT, docs/open-source.md): linked from the start page. */
export const SOURCE_CODE_URL = 'https://github.com/louditude/editor'
