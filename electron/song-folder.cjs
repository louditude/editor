'use strict'

/**
 * The folder a batch import saves its songs into (docs/flows/batch-import.md), Full only. The page never names a path:
 * it asks for the folder window, and every file goes into the folder the player chose there. Light has the same calls on
 * top of the browser's own folder picker (src/platform/songFolder.js).
 */

const { app, BrowserWindow, dialog, powerSaveBlocker, shell } = require('electron')
const fsPromises = require('fs/promises')
const os = require('os')
const path = require('path')

/** The only files the page may read or write there: songs, and the list of what was imported (importedSongs.js). */
const FILE_NAME = /^(?!\.+$)[^\\/:*?"<>|\u0000-\u001f]{1,200}\.sngzip$/i
const LIST_NAME = '.louditude-imports.json'

const settingsFile = () => path.join(app.getPath('userData'), 'song-folder.json')

/** @type {string | null | undefined} undefined = not read from the settings yet */
let folder
/** Keeps the computer awake while an import runs. */
let blocker = null

const isFolder = async (candidate) => Boolean((await fsPromises.stat(candidate).catch(() => null))?.isDirectory())

async function currentFolder() {
  if (folder === undefined) {
    const saved = await fsPromises.readFile(settingsFile(), 'utf8').then(JSON.parse).catch(() => null)
    folder = typeof saved?.folder === 'string' ? saved.folder : null
  }
  return folder && (await isFolder(folder)) ? folder : null
}

/** Where the folder window opens the first time: the game's songs, where the launcher installs it, else Documents. */
async function suggestedFolder() {
  const roots = process.platform === 'win32'
    ? [path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs')]
    : [path.join(os.homedir(), 'Applications')]
  for (const root of roots) {
    for (const game of ['Louditude', 'Louditude Dev']) {
      const mods = path.join(root, game, 'Mods')
      if (await isFolder(mods)) return mods
    }
  }
  return app.getPath('documents')
}

function fileIn(root, name) {
  if (name !== LIST_NAME && !FILE_NAME.test(String(name))) throw new Error(`Not a song file name: ${name}`)
  return path.join(root, name)
}

/** Every answer is `{ ok, … }`: an error thrown in a handler reaches the page wrapped in Electron's own words. */
const answer = (action) => async (event, payload) => {
  try {
    return { ok: true, ...(await action(payload, event)) }
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error), code: error?.code }
  }
}

const inFolder = (action) => answer(async (payload, event) => {
  const root = await currentFolder()
  if (!root) throw Object.assign(new Error('The folder is gone'), { code: 'ENOENT' })
  return action(root, payload, event)
})

/** @param {import('electron').IpcMain} ipcMain */
function registerSongFolderIpc(ipcMain) {
  ipcMain.handle('song-folder:current', answer(async () => ({ path: await currentFolder() })))

  ipcMain.handle('song-folder:choose', answer(async (_payload, event) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: (await currentFolder()) ?? (await suggestedFolder()),
    })
    if (canceled || !filePaths[0]) return { path: null }
    folder = filePaths[0]
    await fsPromises.writeFile(settingsFile(), JSON.stringify({ folder })).catch(() => {})
    return { path: folder }
  }))

  ipcMain.handle('song-folder:files', inFolder(async (root) => ({ names: await fsPromises.readdir(root) })))

  ipcMain.handle('song-folder:read', inFolder(async (root, { name }) => ({
    text: await fsPromises.readFile(fileIn(root, name), 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return null
      throw error
    }),
  })))

  ipcMain.handle('song-folder:song', inFolder(async (root, { name }) => {
    if (name === LIST_NAME) throw new Error(`Not a song file name: ${name}`)
    return { bytes: await fsPromises.readFile(fileIn(root, name)) }
  }))

  // Through a second name: a full disk or a crash leaves no half song for the game to trip over.
  ipcMain.handle('song-folder:write', inFolder(async (root, { name, bytes }) => {
    const target = fileIn(root, name)
    const part = `${target}.part`
    try {
      await fsPromises.writeFile(part, typeof bytes === 'string' ? bytes : new Uint8Array(bytes))
      await fsPromises.rename(part, target)
    } catch (error) {
      await fsPromises.rm(part, { force: true }).catch(() => {})
      throw error
    }
  }))

  ipcMain.handle('song-folder:open', inFolder(async (root) => {
    const error = await shell.openPath(root)
    if (error) throw new Error(error)
  }))

  ipcMain.on('shell:keep-awake', (event, on) => {
    // A minimised window gets less processor time. Windows still holds it back a little by itself.
    event.sender.setBackgroundThrottling(!on)
    if (blocker !== null) powerSaveBlocker.stop(blocker)
    blocker = on ? powerSaveBlocker.start('prevent-app-suspension') : null
  })
}

module.exports = { registerSongFolderIpc }
