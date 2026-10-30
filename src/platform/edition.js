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
