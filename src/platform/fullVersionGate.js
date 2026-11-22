import { reactive } from 'vue'
import { isLightEdition } from './edition'

/**
 * Full-edition features stay visible in the Light (browser) build and look like any other control
 * (no lock, not disabled — owner, 2026-10-29): using one opens
 * the "Full version only" dialog (`FullVersionOnly.vue`, rendered once by App.vue) that
 * points to the download page on the main site. Only the control is shown — the feature's code stays
 * out of the Light bundle.
 */

/**
 * The locked features. Each value is the feature's message key under `fullVersion.features`: the
 * dialog names it in the current language (src/locales/en/fullVersion.json).
 */
export const FULL_FEATURES = {
  // The PSARC and Songsterr imports, named without the product names ("CDLC", "online services"): the
  // Light edition never names them (game ADR 0117; scripts/check-light-bundle.mjs fails a build that does).
  cdlcImport: 'cdlcImport',
  onlineImport: 'onlineImport',
  stemSplit: 'stemSplit',
}

/** Dialog state; App.vue binds `FullVersionOnly` to it. */
export const fullVersionPrompt = reactive({
  visible: false,
  feature: '',
})

/** The full editor's download page on the main site (the Light editor lives on its own subdomain). */
export const FULL_EDITOR_URL = 'https://louditude.com/full-editor'

/**
 * Light edition: the feature is locked there (the control still looks normal; a click asks).
 *
 * @returns {boolean}
 */
export function isFullFeatureLocked() {
  return isLightEdition()
}

/**
 * Call when the user tries to use a Full-edition feature. Light edition: opens the dialog and
 * returns `false` (the caller must stop). Full edition: returns `true`.
 *
 * @param {string} feature One of `FULL_FEATURES`.
 * @returns {boolean}
 */
export function requireFullVersion(feature) {
  if (!isFullFeatureLocked()) return true
  fullVersionPrompt.feature = feature
  fullVersionPrompt.visible = true
  return false
}
