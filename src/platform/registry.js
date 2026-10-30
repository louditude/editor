import { isFullEdition } from './edition'
import { createWebAdapters } from './adapters/web'
import { createDesktopAdapters } from './adapters/desktop'

/** @type {import('./types.js').PlatformAdapters | null} */
let _platform = null

/** Injection key for Vue `provide` / `inject`. */
export const PLATFORM_KEY = Symbol('platform')

/**
 * Creates and registers platform adapters for the current build edition.
 * Call once before mounting the app (see main.js).
 *
 * @returns {import('./types.js').PlatformAdapters}
 */
export function initPlatform() {
  _platform = isFullEdition() ? createDesktopAdapters() : createWebAdapters()
  return _platform
}

/**
 * @returns {import('./types.js').PlatformAdapters}
 */
export function getPlatform() {
  if (!_platform) {
    throw new Error('Platform adapters are not initialized; call initPlatform() first.')
  }
  return _platform
}
