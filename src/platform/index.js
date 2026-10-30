import { PLATFORM_KEY, getPlatform } from './registry'

export { PLATFORM_KEY, initPlatform, getPlatform } from './registry'
export { EDITION, isFullEdition, isLightEdition } from './edition'
export { usePlatform } from './usePlatform'

/**
 * Optional: attach platform to a Vue app (globalProperties + provide).
 *
 * @param {import('vue').App} app
 */
export function installPlatformOnApp(app) {
  const platform = getPlatform()
  app.config.globalProperties.$platform = platform
  app.provide(PLATFORM_KEY, platform)
}
