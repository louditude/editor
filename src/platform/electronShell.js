/**
 * Renderer-side detection for the Electron preload bridge (Full app window only).
 */

/**
 * Stem separation bridge (electron/stem-engine-ipc.cjs).
 *
 * @returns {boolean}
 */
export function isElectronStemSplitAvailable() {
  return (
    typeof window !== 'undefined' &&
    typeof window.musicEditorShell?.stems?.openJob === 'function'
  )
}

/**
 * @returns {null | {
 *   status: () => Promise<{ ok: boolean, status?: object, error?: string }>,
 *   install: () => Promise<{ ok: boolean, status?: object, cancelled?: boolean, error?: string }>,
 *   cancelInstall: () => Promise<{ ok: boolean }>,
 *   onInstallProgress: (callback: (progress: { phase: string, label: string, done: number, total: number }) => void) => () => void,
 *   openJob: (mixAb: ArrayBuffer, extension?: string) => Promise<{ ok: boolean, jobId?: string, error?: string }>,
 *   probe: (jobId: string) => Promise<{ ok: boolean, probe?: object, previews?: Record<string, Uint8Array>, cancelled?: boolean, error?: string }>,
 *   separate: (jobId: string, model: string, stemMoves?: Record<string, string>) => Promise<{ ok: boolean, manifest?: object, stems?: Record<string, Uint8Array>, cancelled?: boolean, error?: string }>,
 *   cancel: (jobId: string) => Promise<{ ok: boolean }>,
 *   closeJob: (jobId: string) => Promise<{ ok: boolean }>,
 *   onJobEvent: (callback: (event: object) => void) => () => void,
 * }}
 */
export function getStemBridge() {
  return isElectronStemSplitAvailable() ? window.musicEditorShell.stems : null
}

/**
 * The internet for importers (electron/importer-net.cjs), null in a browser.
 *
 * @returns {null | {
 *   fetch: (request: { id: string, url: string, method: string, headers: Array<[string, string]>, body: ArrayBuffer | null }) =>
 *     Promise<{ ok: boolean, response?: { status: number, headers: Array<[string, string]>, body: Uint8Array, url: string }, error?: string, code?: string, params?: object }>,
 *   cancel: (id: string) => void,
 * }}
 */
export function getImporterNetBridge() {
  return (typeof window !== 'undefined' && window.musicEditorShell?.importerNet) || null
}

/**
 * The sound of a YouTube video for importers (electron/link-audio.cjs), null in a browser.
 *
 * @returns {null | {
 *   missing: () => Promise<{ ok: boolean, missing?: string[], error?: string, code?: string, params?: object }>,
 *   download: (request: { id: string, videoId: string, cookiesFromBrowser?: string }) =>
 *     Promise<{ ok: boolean, mp3?: Uint8Array, cancelled?: boolean, error?: string, code?: string, params?: object }>,
 *   cancel: (id: string) => void,
 *   onProgress: (callback: (step: { id: string, code: string, percent?: number }) => void) => () => void,
 * }}
 */
export function getLinkAudioBridge() {
  return (typeof window !== 'undefined' && window.musicEditorShell?.linkAudio) || null
}

/**
 * The folder many imported songs are saved into (electron/song-folder.cjs), null in a browser: src/platform/songFolder.js.
 *
 * @returns {null | {
 *   current: () => Promise<{ ok: boolean, path?: string | null, error?: string }>,
 *   choose: () => Promise<{ ok: boolean, path?: string | null, error?: string }>,
 *   files: () => Promise<{ ok: boolean, names?: string[], error?: string }>,
 *   read: (name: string) => Promise<{ ok: boolean, text?: string | null, error?: string }>,
 *   song: (name: string) => Promise<{ ok: boolean, bytes?: Uint8Array, error?: string, code?: string }>,
 *   write: (name: string, bytes: ArrayBuffer | string) => Promise<{ ok: boolean, error?: string, code?: string }>,
 *   open: () => Promise<{ ok: boolean, error?: string }>,
 * }}
 */
export function getSongFolderBridge() {
  return (typeof window !== 'undefined' && window.musicEditorShell?.songFolder) || null
}

/**
 * How the download of `url` ends (electron/main.cjs reportDownloads): ask before starting it. A browser does not tell.
 *
 * @param {string} url
 * @returns {Promise<'completed' | 'cancelled' | 'interrupted' | 'unknown'>}
 */
export function downloadResult(url) {
  const onDone = typeof window !== 'undefined' && window.musicEditorShell?.onDownloadDone
  if (typeof onDone !== 'function') return Promise.resolve('unknown')
  return new Promise((resolve) => {
    const stop = onDone((download) => {
      if (download.url !== url) return
      stop()
      resolve(download.state)
    })
  })
}

/**
 * The editor's language for the main process's own texts (dialogs, menus; electron/shell-texts.cjs).
 * No-op in the browser.
 *
 * @param {string} language
 * @param {Record<string, string>} texts  the `shell` messages of that language
 */
export function sendShellLanguage(language, texts) {
  if (typeof window !== 'undefined' && typeof window.musicEditorShell?.setLanguage === 'function') {
    window.musicEditorShell.setLanguage(language, texts)
  }
}
