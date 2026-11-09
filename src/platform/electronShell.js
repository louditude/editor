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
 * Songsterr import bridge (electron/songsterr-ipc.cjs). Absent in the browser
 * build and in plain Chrome, so the import button stays hidden there.
 *
 * @returns {boolean}
 */
export function isElectronSongsterrAvailable() {
  return (
    typeof window !== 'undefined' &&
    typeof window.musicEditorShell?.songsterr?.overview === 'function'
  )
}

/**
 * @returns {null | {
 *   tools: () => Promise<{ ok: boolean, ytDlp?: boolean, ffmpeg?: boolean, error?: string }>,
 *   installYtDlp: () => Promise<{ ok: boolean, file?: string, error?: string }>,
 *   pickAudioFile: () => Promise<{ ok: boolean, file?: string | null, name?: string, error?: string }>,
 *   overview: (url: string) => Promise<{ ok: boolean, overview?: object, error?: string }>,
 *   compareTracks: (songId: number) => Promise<{ ok: boolean, tracks?: Array<object>, cancelled?: boolean, error?: string }>,
 *   prepare: (payload: object) => Promise<object>,
 *   onProgress: (callback: (message: string) => void) => () => void,
 * }}
 */
export function getSongsterrBridge() {
  return isElectronSongsterrAvailable() ? window.musicEditorShell.songsterr : null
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
