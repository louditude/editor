/**
 * Browser (Light) platform adapters: file pickers, sequential bulk helper, no stem engine.
 */

/**
 * @param {{ accept?: string, multiple?: boolean }} [opts]
 * @returns {Promise<File[]>}
 */
function pickFilesWithInput({ accept = '*/*', multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple

    const done = (files) => {
      cleanup()
      resolve(files)
    }

    const cleanup = () => {
      input.removeEventListener('change', onChange)
      if (input.parentNode) {
        input.parentNode.removeChild(input)
      }
    }

    const onChange = (event) => {
      const list = event.target?.files
      done(list && list.length ? Array.from(list) : [])
    }

    input.addEventListener('change', onChange)
    input.style.display = 'none'
    document.body.appendChild(input)
    input.click()
  })
}

/**
 * @returns {import('../types.js').StemEngine}
 */
export function createWebStemEngine() {
  return {
    isAvailable: false,
    async separate() {
      throw new Error('Stem separation is not available in the web edition.')
    },
  }
}

/**
 * @returns {import('../types.js').BulkQueue}
 */
export function createWebBulkQueue() {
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
export function createWebFsAdapter() {
  return {
    edition: 'light',

    async pickFiles(options = {}) {
      const files = await pickFilesWithInput(options)
      return { kind: 'browser', files }
    },

    async pickDirectory() {
      if (typeof window.showDirectoryPicker === 'function') {
        try {
          const handle = await window.showDirectoryPicker()
          return { kind: 'browser', directoryHandle: handle }
        } catch (e) {
          if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) {
            return null
          }
          throw e
        }
      }
      return null
    },
  }
}

/**
 * Web (Light): PSARC import runs entirely in the renderer; no native follow-up.
 *
 * @returns {import('../types.js').PsarcImportHooks}
 */
export function createWebPsarcImportHooks() {
  return {
    async onAfterMainAudioImported() {},
    async onImportComplete() {},
  }
}

export function createWebAdapters() {
  return {
    stemEngine: createWebStemEngine(),
    bulkQueue: createWebBulkQueue(),
    fs: createWebFsAdapter(),
    psarcImport: createWebPsarcImportHooks(),
  }
}
