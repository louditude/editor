const { defineConfig } = require('@vue/cli-service')
const { AlphaTabWebPackPlugin } = require('@coderline/alphatab-webpack')
const { ThirdPartyNoticesPlugin } = require('./scripts/third-party-notices.cjs')

// Electron loads `dist/index.html` via file:// — asset URLs must be relative.
// `serve --mode full` must keep `/` so the dev server resolves chunks correctly.
const isFullProdBuild =
  process.argv.includes('build') &&
  String(process.env.VUE_APP_EDITION || '').toLowerCase() === 'full'

// Every build names its edition. Without the variable webpack cannot fold
// `process.env.VUE_APP_EDITION === "full"` to a constant, keeps both branches and ships the Full-only
// imports (PSARC / SNG with their keys, Songsterr) to the Light site as lazy chunks (game ADR 0114).
process.env.VUE_APP_EDITION = process.env.VUE_APP_EDITION || 'light'

// Shown in the window title; scripts/publish-editor.mjs passes the version it publishes.
process.env.VUE_APP_VERSION = process.env.EDITOR_VERSION || require('./package.json').version

module.exports = defineConfig({
  transpileDependencies: true,

  // Not a worker per core: on a 28-core PC with Unreal open, the build ran Windows out of memory.
  parallel: 4,

  publicPath: isFullProdBuild ? './' : (process.env.EDITOR_PUBLIC_PATH || '/'),

  // No .map files next to the published builds (the Light site served the whole source, and every
  // Full app pack carried megabytes of them).
  productionSourceMap: false,

  pluginOptions: {
    vuetify: {
			// https://github.com/vuetifyjs/vuetify-loader/tree/next/packages/vuetify-loader
		}
  },
  
  configureWebpack: (config) => {
    config.plugins.push(new AlphaTabWebPackPlugin({
      // Webpack worker chunks break under Electron file:// (importScripts resolves to dist/js/js/...).
      // Use AlphaTab's standalone alphaTab.worker.mjs + scriptFile instead.
      audioWorklets: false,
      webWorkers: false,
    }))
    if (process.argv.includes('build')) config.plugins.push(new ThirdPartyNoticesPlugin())

    config.resolve = config.resolve || {}
    config.resolve.fallback = {
      ...(config.resolve.fallback || {}),
      crypto: false,
    }
  },
})
