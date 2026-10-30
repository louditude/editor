import { inject } from 'vue'
import { PLATFORM_KEY, getPlatform } from './registry'

/**
 * @returns {import('./types.js').PlatformAdapters}
 */
export function usePlatform() {
  return inject(PLATFORM_KEY, null) ?? getPlatform()
}
