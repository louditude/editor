/**
 * Desktop (Full) platform adapters: IPC/native wiring is added later; stubs keep a single DI surface.
 */

/**
 * @returns {import('../types.js').StemEngine}
 */
export function createDesktopStemEngine() {
  return {
    isAvailable: false,
    async separate() {
      throw new Error('Demucs sidecar is not connected yet.')
    },
  }
}

/**
 * @returns {import('../types.js').BulkQueue}
 */
export function createDesktopBulkQueue() {
  return {
    async run(items, processItem, options = {}) {
      const { onProgress, signal } = options
      const total = items.length
      for (let i = 0; i < items.length; i++) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError')
        }
        await processItem(items[i], i)
        onProgress?.({ current: i + 1, total })
      }
    },
  }
}

/**
 * @returns {import('../types.js').FsAdapter}
 */
export function createDesktopFsAdapter() {
  return {
    edition: 'full',

    async pickFiles() {
      return { kind: 'native', paths: [] }
    },

    async pickDirectory() {
      return null
    },
  }
}

/**
 * Desktop (Full): no import-time work. Stem separation runs after the import, in the background
 * (src/components/StemSplit.vue through the `stems` bridge of electron/preload.cjs).
 *
 * @returns {import('../types.js').PsarcImportHooks}
 */
export function createDesktopPsarcImportHooks() {
  return {
    async onAfterMainAudioImported() {},
    async onImportComplete() {},
  }
}

export function createDesktopAdapters() {
  return {
    stemEngine: createDesktopStemEngine(),
    bulkQueue: createDesktopBulkQueue(),
    fs: createDesktopFsAdapter(),
    psarcImport: createDesktopPsarcImportHooks(),
  }
}
