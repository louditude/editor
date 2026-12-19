'use strict'

/**
 * The installed app: Electron plus this loader. At start it asks a mirror for the editor's channel
 * manifest (the game site's mirror list, then the last mirror that worked, then BUILTIN_MIRRORS);
 * when a newer pack is published it shows the update window, builds the pack (local copies + blobs
 * from the same mirror, every file checked against the signed manifest), then runs the best pack's
 * `electron/main.cjs`. Offline or on any error it runs what it has.
 *
 * Dev (`electron .` from the repo) skips all of this and runs ../electron/main.cjs, unless
 * LOUDITUDE_EDITOR_UPDATE_URL or LOUDITUDE_EDITOR_MIRRORS_URL is set (then the built-in pack is
 * .pack/app-pack). Test switches: LOUDITUDE_EDITOR_CHANNEL (full | test), LOUDITUDE_EDITOR_UPDATE_URL
 * (this one mirror only, no list), LOUDITUDE_EDITOR_MIRRORS_URL (another mirror list),
 * LOUDITUDE_EDITOR_DATA_DIR (userData + packs in one scratch folder). Signatures are always checked.
 * Docs: docs/architecture/updates.md.
 */

const { app, BrowserWindow, dialog, ipcMain, session, shell } = require('electron')
const fs = require('fs')
const path = require('path')
const core = require('./updater-core.cjs')
const { PUBLIC_KEYS } = require('./keys.cjs')

/** Bump when a pack needs something only a newer shell has (new Electron, loader change). 2 = mirrors, 3 = Electron 45. */
const SHELL_VERSION = 3
const PRODUCT_NAME = 'Louditude Editor'
/** Where the editor's files are when the site's list and the remembered mirror both fail: ours, then its spare (game ADR 0146). */
const BUILTIN_MIRRORS = ['https://dl.louditude.com/editor', 'https://louditude-editor.b-cdn.net/editor']
/** The game site's current list, `{ "mirrors": [...] }`. */
const MIRRORS_URL = process.env.LOUDITUDE_EDITOR_MIRRORS_URL || 'https://louditude.com/api/editor/mirrors'
/** Where the reinstall window's Download goes when the manifest names no installer: a page of the site that stays. */
const DOWNLOAD_PAGE = 'https://louditude.com/full-editor'
const UPDATE_URL = process.env.LOUDITUDE_EDITOR_UPDATE_URL ? core.mirrorUrl(process.env.LOUDITUDE_EDITOR_UPDATE_URL) : null
const TEST_SWITCHES = ['LOUDITUDE_EDITOR_UPDATE_URL', 'LOUDITUDE_EDITOR_MIRRORS_URL', 'LOUDITUDE_EDITOR_CHANNEL']
const CHANNEL = process.env.LOUDITUDE_EDITOR_CHANNEL || 'full'
const IPC_CHANNELS = ['updater:skip', 'updater:continue', 'updater:open-installer']

/** The editor's languages (src/i18n/languages.js); the shell's own texts are in shell/locales/<code>.json. */
const LANGUAGES = ['en', 'es', 'de', 'fr', 'it', 'uk', 'pl', 'tr', 'pt', 'ja', 'ko', 'zh-Hans', 'zh-Hant', 'ru']

/** @type {BrowserWindow | null} */
let updateWindow = null
let logFile = null
/** @type {Record<string, string> | null} */
let texts = null

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * The language picked in the editor (electron/main.cjs writes `<userData>/editor-language.json`),
 * else the system's, else English. Call after `app` is ready (getLocale).
 */
function shellLanguage() {
  const picked = readJson(path.join(app.getPath('userData'), 'editor-language.json'))?.language
  if (LANGUAGES.includes(picked)) return picked
  const tag = String(app.getLocale() || '').toLowerCase().replaceAll('_', '-')
  if (tag.split('-')[0] === 'zh') {
    if (tag.includes('-hans')) return 'zh-Hans'
    return tag.includes('-hant') || /-(tw|hk|mo)(-|$)/.test(tag) ? 'zh-Hant' : 'zh-Hans'
  }
  const system = tag.split('-')[0]
  return LANGUAGES.includes(system) ? system : 'en'
}

/** The shell's texts in its language over the English ones: a missing file or key shows English. */
function shellTexts() {
  if (!texts) {
    let language = 'en'
    try {
      language = shellLanguage()
    } catch {
      // Not ready yet (an early error): English.
    }
    const english = readJson(path.join(__dirname, 'locales', 'en.json')) || {}
    const translated = language === 'en' ? {} : readJson(path.join(__dirname, 'locales', `${language}.json`)) || {}
    texts = { ...english, ...translated, language }
  }
  return texts
}

/** A shell text with its `{name}` placeholders filled. */
function shellText(key, params = {}) {
  const template = shellTexts()[key] || key
  return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
}

function log(message) {
  const line = `${new Date().toISOString()} ${message}`
  console.log(`[updater] ${message}`)
  if (!logFile) return
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 200 * 1024) fs.renameSync(logFile, `${logFile}.old`)
    fs.appendFileSync(logFile, `${line}\n`)
  } catch {
    // logging must never stop the editor
  }
}

function updaterFetch() {
  // In-memory session: no HTTP cache can hand back an old manifest.
  const ses = session.fromPartition('louditude-updater')
  return (url, options) => ses.fetch(url, options)
}

function openUpdateWindow(query) {
  updateWindow = new BrowserWindow({
    width: 500,
    height: query.mode === 'installer' ? 290 : 230,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    title: PRODUCT_NAME,
    backgroundColor: '#0e0b0a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'update-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  updateWindow.once('ready-to-show', () => updateWindow && updateWindow.show())
  updateWindow.on('closed', () => {
    updateWindow = null
  })
  // The texts ride along like version and notes: update.html is sandboxed and has no file access.
  updateWindow.loadFile(path.join(__dirname, 'update.html'), { query: { ...query, texts: JSON.stringify(shellTexts()) } })
  return updateWindow
}

function send(win, channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

/** Shows the update window while the pack is built; resolves with the new pack, or null. */
function runUpdate({ body, text, baseUrl, packsDir, localDirs }) {
  return new Promise((resolve) => {
    const controller = new AbortController()
    let finished = false
    const finish = (pack) => {
      if (finished) return
      finished = true
      resolve(pack)
    }
    const win = openUpdateWindow({ mode: 'update', version: body.version, notes: body.notes || '' })
    // Closing the window mid-update quits; the next start tries again.
    win.on('closed', () => {
      if (!finished) {
        controller.abort()
        app.quit()
      }
    })
    ipcMain.on('updater:skip', () => {
      log(`update to ${body.version} skipped`)
      controller.abort()
      finish(null)
    })
    win.webContents.once('did-finish-load', () => {
      core
        .installPack({
          body,
          text,
          baseUrl,
          packsDir,
          localDirs,
          fetchImpl: updaterFetch(),
          signal: controller.signal,
          onProgress: (progress) => send(win, 'updater:progress', progress),
        })
        .then((pack) => {
          log(`installed ${body.version} (${body.serial})`)
          send(win, 'updater:done')
          finish(pack)
        })
        .catch((error) => {
          if (finished) return
          log(`update to ${body.version} failed: ${error.message}`)
          send(win, 'updater:failed', error.message)
          setTimeout(() => finish(null), 2500)
        })
    })
  })
}

/** The installer link of the manifest: since shell 2 a path next to the manifest's mirror ("installers/…"). Else the page. */
function installerLink(body, baseUrl) {
  const link = (body.installers || {})[{ darwin: 'mac', linux: 'linux' }[process.platform] || 'win']
  try {
    return link ? new URL(link, `${baseUrl}/`).href : DOWNLOAD_PAGE
  } catch {
    return DOWNLOAD_PAGE
  }
}

/**
 * This app cannot update itself to the published version (the pack needs a newer shell, or the manifest a newer
 * reader): say so and offer the download, then go on with the current pack.
 */
function askForInstaller(body, baseUrl) {
  return new Promise((resolve) => {
    let finished = false
    const link = installerLink(body, baseUrl)
    const win = openUpdateWindow({ mode: 'installer', version: body.version, notes: body.notes || '', link })
    win.on('closed', () => {
      if (!finished) app.quit()
    })
    ipcMain.on('updater:open-installer', () => {
      if (/^https:\/\//.test(link)) shell.openExternal(link)
    })
    ipcMain.on('updater:continue', () => {
      finished = true
      resolve()
    })
  })
}

function markBad(packsDir, serial) {
  const state = core.readState(packsDir)
  core.writeState(packsDir, { ...state, bad: [...new Set([...state.bad, serial])], launch: null })
}

/** Hands the process to the pack's main; the update window closes when the editor window opens. */
function launch(pack, candidates, packsDir, state) {
  core.writeState(packsDir, core.beginLaunch(state, pack.serial))
  for (const channel of IPC_CHANNELS) ipcMain.removeAllListeners(channel)
  app.once('browser-window-created', (_event, win) => {
    if (updateWindow && !updateWindow.isDestroyed()) updateWindow.destroy()
    win.webContents.once('did-finish-load', () => {
      core.writeState(packsDir, core.finishLaunch(core.readState(packsDir), pack.serial))
      core.prunePacks(packsDir, pack.serial).catch((error) => log(`prune: ${error.message}`))
    })
  })
  log(`starting ${pack.version} (${pack.serial}) from ${pack.dir}`)
  try {
    require(path.join(pack.dir, 'electron', 'main.cjs'))
  } catch (error) {
    log(`pack ${pack.serial} failed to start: ${error && error.stack}`)
    markBad(packsDir, pack.serial)
    if (candidates.some((other) => other.serial !== pack.serial)) {
      app.relaunch()
      app.exit(1)
    } else {
      dialog.showErrorBox(PRODUCT_NAME, shellText('couldNotStart', { message: error && error.message }))
      app.exit(1)
    }
  }
}

async function start({ packsDir, builtinDir }) {
  let state = core.recordUnfinishedLaunch(core.readState(packsDir))
  const candidates = core.candidatePacks({ builtinDir, packsDir, state, channel: CHANNEL })
  let pack = candidates[0]
  if (!pack) {
    log(`no pack to run (built-in ${builtinDir})`)
    dialog.showErrorBox(PRODUCT_NAME, shellText('filesMissing'))
    app.exit(1)
    return
  }
  // A local build (electron:pack:*, never published) runs its own code; only a published
  // installer updates, or a test run that names its server, mirror list or channel.
  const localBuild = !core.readPack(builtinDir)?.channel
  if (localBuild && !TEST_SWITCHES.some((name) => process.env[name])) {
    log(`local build ${pack.version}: no update check`)
    launch(pack, candidates, packsDir, state)
    return
  }
  try {
    const fetchImpl = updaterFetch()
    const mirrors = UPDATE_URL
      ? [UPDATE_URL]
      : core.mirrorOrder({
          site: await core.fetchSiteMirrors({ url: MIRRORS_URL, fetchImpl }),
          remembered: state.mirror,
          builtin: BUILTIN_MIRRORS,
        })
    const { body, text, baseUrl } = await core.fetchManifestFromMirrors({
      mirrors,
      channel: CHANNEL,
      publicKeys: PUBLIC_KEYS,
      fetchImpl,
      minSerial: state.seen[CHANNEL] || 0,
      onError: (mirror, error) => log(`mirror ${mirror}: ${error.name === 'AbortError' ? 'timed out' : error.message}`),
    })
    const decision = core.decide({ local: pack, body, state, shellVersion: SHELL_VERSION })
    log(`running ${pack.version} (${pack.serial}); ${CHANNEL} at ${baseUrl} has ${body.version} (${body.serial}): ${decision}`)
    state = { ...state, mirror: baseUrl, seen: { ...state.seen, [CHANNEL]: Math.max(state.seen[CHANNEL] || 0, body.serial) } }
    if (decision === 'update') {
      pack = (await runUpdate({ body, text, baseUrl, packsDir, localDirs: candidates.map((p) => p.dir) })) || pack
    } else if (decision === 'installer') {
      await askForInstaller(body, baseUrl)
    }
  } catch (error) {
    log(`no update check: ${error.message}`)
    if (error.tooNew && error.tooNew.serial > pack.serial) await askForInstaller({ version: error.tooNew.version }, '')
  }
  launch(pack, core.candidatePacks({ builtinDir, packsDir, state, channel: CHANNEL }), packsDir, state)
}

function runShell() {
  const dataDir = process.env.LOUDITUDE_EDITOR_DATA_DIR
  if (dataDir) app.setPath('userData', dataDir)
  else if (app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), PRODUCT_NAME))
  let packsDir = path.join(app.getPath('userData'), 'app-packs')
  if (!dataDir && process.platform === 'win32' && process.env.LOCALAPPDATA) {
    packsDir = path.join(process.env.LOCALAPPDATA, PRODUCT_NAME, 'app-packs')
  }
  const builtinDir = app.isPackaged ? path.join(process.resourcesPath, 'app-pack') : path.join(__dirname, '..', '.pack', 'app-pack')

  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  // Closing the update window must not end the app before the editor window exists.
  app.on('window-all-closed', () => {})

  fs.mkdirSync(packsDir, { recursive: true })
  logFile = path.join(packsDir, 'updater.log')
  log(`shell ${SHELL_VERSION}, ${app.getVersion()}, ${process.platform}-${process.arch}, channel ${CHANNEL}`)
  app
    .whenReady()
    .then(() => start({ packsDir, builtinDir }))
    .catch((error) => {
      log(`shell error: ${error && error.stack}`)
      dialog.showErrorBox(PRODUCT_NAME, shellText('couldNotStart', { message: error && error.message }))
      app.exit(1)
    })
}

if (!app.isPackaged && !process.env.LOUDITUDE_EDITOR_UPDATE_URL && !process.env.LOUDITUDE_EDITOR_MIRRORS_URL) {
  require('../electron/main.cjs')
} else {
  runShell()
}
