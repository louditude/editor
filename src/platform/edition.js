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
 * The edition's name on screen (the start page). A product name: kept in Latin in every language,
 * like "Full version only" / "the Light version" in the locales.
 */
export const EDITION_NAME = EDITION === 'full' ? 'Full' : 'Light'
