'use strict'

// Bridge for shell/update.html (sandboxed): progress events in, button clicks out.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('updater', {
  on: (channel, callback) => {
    if (!['updater:progress', 'updater:done', 'updater:failed'].includes(channel)) return
    ipcRenderer.on(channel, (_event, payload) => callback(payload))
  },
  skip: () => ipcRenderer.send('updater:skip'),
  continue: () => ipcRenderer.send('updater:continue'),
  openInstaller: () => ipcRenderer.send('updater:open-installer'),
})
