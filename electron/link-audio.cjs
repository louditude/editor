'use strict'

/**
 * The sound of a YouTube video for an importer (game ADR 0145), Full only. An importer names a video and nothing else;
 * the page asks the player first (src/components/Importers/LinkAudioDialog.vue). The editor installs the programs and
 * writes every argument here: yt-dlp's own options can run commands, read logins and write anywhere.
 */

const fsPromises = require('fs/promises')
const os = require('os')
const path = require('path')
const { pathToFileURL } = require('url')

const VIDEO_ID = /^[\w-]{11}$/
/** Browsers yt-dlp can take the YouTube login from; the list on screen is in LinkAudioDialog.vue. */
const COOKIE_BROWSERS = new Set(['firefox', 'chrome', 'edge', 'brave', 'opera', 'vivaldi', 'chromium', 'safari'])

/** Downloads are kept a week, so importing a song again does not download it again. */
const KEEP_MS = 7 * 24 * 3600 * 1000
const cacheRoot = () => path.join(os.tmpdir(), 'louditude-link-audio')

const loadAudioTools = () => import(pathToFileURL(path.join(__dirname, '..', 'src', 'audioTools', 'audioTools.js')).href)

/** The downloads on their way, by the number the page gave them. @type {Map<string, AbortController>} */
const running = new Map()

async function sweepOldDownloads() {
  for (const name of await fsPromises.readdir(cacheRoot()).catch(() => [])) {
    const folder = path.join(cacheRoot(), name)
    const stat = await fsPromises.stat(folder).catch(() => null)
    if (stat && Date.now() - stat.mtimeMs > KEEP_MS) await fsPromises.rm(folder, { recursive: true, force: true }).catch(() => {})
  }
}

function failure(error) {
  const coded = typeof error?.code === 'string' && error.code.includes('.')
  return { ok: false, error: error?.message ?? String(error), ...(coded ? { code: error.code, params: error.params } : {}) }
}

/** A step for the page, which words it: `{ code }`, with `percent` for the download itself; null = nothing to say. */
function stepOf(message, coded) {
  const percent = /^\[download\]\s+([\d.]+)%/.exec(message)
  if (percent) return { code: 'downloading', percent: Math.floor(Number(percent[1])) }
  if (message.startsWith('[ExtractAudio]')) return { code: 'converting' }
  return ['installingYtDlp', 'updatingYtDlp', 'installingFfmpeg'].includes(coded?.code) ? { code: coded.code } : null
}

/** @param {import('electron').IpcMain} ipcMain */
function registerLinkAudioIpc(ipcMain) {
  sweepOldDownloads()

  /** The programs a download has to install first. */
  ipcMain.handle('link-audio:missing', async () => {
    try {
      const { resolveYtDlp, resolveFfmpeg } = await loadAudioTools()
      const [ytDlp, ffmpeg] = await Promise.all([resolveYtDlp(), resolveFfmpeg()])
      return { ok: true, missing: [!ytDlp && 'yt-dlp', !ffmpeg && 'FFmpeg'].filter(Boolean) }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('link-audio:download', async (event, payload) => {
    const id = String(payload?.id)
    const controller = new AbortController()
    running.set(id, controller)
    const { signal } = controller
    const onProgress = (message, coded) => {
      const step = stepOf(message, coded)
      if (step && !event.sender.isDestroyed()) event.sender.send('link-audio:progress', { id, ...step })
    }
    try {
      const { videoId, cookiesFromBrowser } = payload
      if (!VIDEO_ID.test(videoId)) throw new Error('Not a YouTube video')
      const { ensureYouTubeTools, downloadYouTubeAudio } = await loadAudioTools()
      await ensureYouTubeTools({ onProgress, signal })
      const { file } = await downloadYouTubeAudio({
        videoId,
        outDir: path.join(cacheRoot(), videoId),
        cookiesFromBrowser: COOKIE_BROWSERS.has(cookiesFromBrowser) ? cookiesFromBrowser : undefined,
        onProgress,
        signal,
      })
      return { ok: true, mp3: new Uint8Array(await fsPromises.readFile(file)) }
    } catch (error) {
      return signal.aborted ? { ok: false, cancelled: true } : failure(error)
    } finally {
      running.delete(id)
    }
  })

  ipcMain.on('link-audio:cancel', (_event, id) => running.get(String(id))?.abort())
}

module.exports = { registerLinkAudioIpc }
