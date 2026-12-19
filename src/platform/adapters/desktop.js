/**
 * Desktop (Full) platform adapters. Stubs: the app does not use them yet. Stems run through
 * electron/stem-engine-ipc.cjs, files through electron/preload.cjs.
 */

/**
 * @returns {import('../types.js').StemEngine}
 */
export function createDesktopStemEngine() {
  return {
    isAvailable: false,
    async separate() {
      throw new Error('Not used: stems run through electron/stem-engine-ipc.cjs.')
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

export function createDesktopAdapters() {
  return {
    stemEngine: createDesktopStemEngine(),
    bulkQueue: createDesktopBulkQueue(),
    fs: createDesktopFsAdapter(),
  }
}
