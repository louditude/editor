'use strict'

const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron')
const path = require('path')
const fsPromises = require('fs/promises')
const { registerStemEngineIpc } = require('./stem-engine-ipc.cjs')
const { registerImporterNetIpc } = require('./importer-net.cjs')
const { registerLinkAudioIpc } = require('./link-audio.cjs')
const { shellText, setShellTexts, shellLanguage } = require('./shell-texts.cjs')

/** @type {BrowserWindow | null} */
let mainWindow = null
/** The renderer has a song open (shell:set-has-project); closing then asks first. */
let hasProject = false

function isDevServerMode() {
  return !app.isPackaged && Boolean(process.env.ELECTRON_DEV_SERVER_URL)
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    // Reaches installed editors with the app pack: the exe's own icon comes only with a new installer
    icon: path.join(__dirname, '..', 'dist', 'favicon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // Importers run other people's code in this window's page (game ADR 0145): the system's sandbox stays on.
      sandbox: true,
    },
  })

  if (isDevServerMode()) {
    mainWindow.loadURL(process.env.ELECTRON_DEV_SERVER_URL)
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    const indexHtml = path.join(__dirname, '..', 'dist', 'index.html')
    mainWindow.loadFile(indexHtml)
  }

  attachContextMenu(mainWindow)
  guardWindow(mainWindow)

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

/**
 * The browser asks before leaving a page with a song (beforeunload); Electron skips that dialog
 * (App.vue), so the window closed silently and unsaved work was lost. Also: a file dropped outside
 * the start screen made the window navigate to it (same loss), and a crashed page left a dead window.
 *
 * @param {BrowserWindow} window
 */
function guardWindow(window) {
  window.on('close', (event) => {
    if (!hasProject) return
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question',
      buttons: [shellText('closeButton'), shellText('cancelButton')],
      defaultId: 1,
      cancelId: 1,
      message: shellText('closeConfirm'),
      detail: shellText('closeConfirmDetail'),
    })
    if (choice === 1) event.preventDefault()
    else hasProject = false
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (url === window.webContents.getURL()) return
    event.preventDefault()
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
  })
  // Links to the site open in the browser, not in a window of this app; our own files (the licences) may open here.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !(isDevServerMode() && url.startsWith(process.env.ELECTRON_DEV_SERVER_URL))) {
      shell.openExternal(url)
      return { action: 'deny' }
    }
    return { action: /^(file|https?):/i.test(url) ? 'allow' : 'deny' }
  })
  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || window.isDestroyed()) return
    hasProject = false
    const choice = dialog.showMessageBoxSync(window, {
      type: 'error',
      buttons: [shellText('reloadButton'), shellText('quitButton')],
      defaultId: 0,
      message: shellText('crashed'),
      detail: shellText('crashedDetail', { reason: details.reason }),
    })
    if (choice === 0) window.reload()
    else app.quit()
  })
}

/**
 * Electron shows no right-click menu by default, so pasting a link into an
 * input only worked with Ctrl+V. Standard edit menu for fields, Copy for
 * selected text elsewhere.
 *
 * @param {BrowserWindow} window
 */
function attachContextMenu(window) {
  window.webContents.on('context-menu', (_event, params) => {
    const flags = params.editFlags || {}
    /** @type {Electron.MenuItemConstructorOptions[]} */
    let template = []

    if (params.isEditable) {
      template = [
        { role: 'undo', label: shellText('undo'), enabled: flags.canUndo },
        { role: 'redo', label: shellText('redo'), enabled: flags.canRedo },
        { type: 'separator' },
        { role: 'cut', label: shellText('cut'), enabled: flags.canCut },
        { role: 'copy', label: shellText('copy'), enabled: flags.canCopy },
        { role: 'paste', label: shellText('paste'), enabled: flags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', label: shellText('selectAll'), enabled: flags.canSelectAll },
      ]
    } else if (params.selectionText && params.selectionText.trim()) {
      template = [{ role: 'copy', label: shellText('copy'), enabled: flags.canCopy }]
    }

    if (template.length) {
      Menu.buildFromTemplate(template).popup({ window })
    }
  })
}

/**
 * The window's menu bar. Electron's default one had Edit → Undo / Redo, which only undo typing in a text
 * field, never an edit of the song (that is the transport's undo): owner, 2026-10-29, removed. Also gone:
 * Reload (dropped the open project) and Help (Electron's own links). Cut / Copy / Paste / Select All stay
 * (macOS needs them in a menu for the shortcuts to work in text fields); typing undo stays on Ctrl+Z and
 * in the text field's right-click menu.
 */
function setApplicationMenu() {
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: shellText('menuEdit'),
      submenu: [
        { role: 'cut', label: shellText('cut') },
        { role: 'copy', label: shellText('copy') },
        { role: 'paste', label: shellText('paste') },
        { type: 'separator' },
        { role: 'selectAll', label: shellText('selectAll') },
      ],
    },
    {
      label: shellText('menuView'),
      submenu: [
        { role: 'resetZoom', label: shellText('resetZoom') },
        { role: 'zoomIn', label: shellText('zoomIn') },
        { role: 'zoomOut', label: shellText('zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: shellText('toggleFullScreen') },
        { role: 'toggleDevTools', label: shellText('toggleDevTools') },
      ],
    },
    {
      role: 'windowMenu',
      label: shellText('menuWindow'),
      submenu: [
        { role: 'minimize', label: shellText('minimize') },
        { role: 'close', label: shellText('closeWindow') },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function registerIpc() {
  ipcMain.handle('shell:ping', async () => ({ ok: true, message: 'pong' }))

  ipcMain.on('shell:set-has-project', (_event, value) => {
    hasProject = Boolean(value)
  })

  // The editor's language (src/i18n): the main process's own texts, and the file the installed shell's update
  // window reads at the next start (shell/main.cjs).
  ipcMain.on('shell:set-language', (_event, payload) => {
    const code = typeof payload?.language === 'string' ? payload.language : 'en'
    if (code === shellLanguage() && !payload?.texts) return
    setShellTexts(code, payload?.texts)
    setApplicationMenu()
    fsPromises
      .writeFile(path.join(app.getPath('userData'), 'editor-language.json'), JSON.stringify({ language: code }))
      .catch(() => {})
  })

  ipcMain.handle('shell:get-paths', async () => ({
    userData: app.getPath('userData'),
    isPackaged: app.isPackaged,
  }))

  registerStemEngineIpc(ipcMain)
  registerImporterNetIpc(ipcMain)
  registerLinkAudioIpc(ipcMain)
}

app.whenReady().then(() => {
  registerIpc()
  setApplicationMenu()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
