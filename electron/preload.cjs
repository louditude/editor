'use strict'

const { contextBridge, ipcRenderer } = require('electron')

/**
 * Minimal, whitelisted IPC surface for the Vue renderer (Full edition).
 */
contextBridge.exposeInMainWorld('musicEditorShell', {
  ping: () => ipcRenderer.invoke('shell:ping'),
  getPaths: () => ipcRenderer.invoke('shell:get-paths'),
  /** A song is open: closing the window asks first (electron/main.cjs guardWindow). */
  setHasProject: (value) => ipcRenderer.send('shell:set-has-project', Boolean(value)),
  /** A long import runs: the computer may not fall asleep. */
  keepAwake: (on) => ipcRenderer.send('shell:keep-awake', Boolean(on)),
  setLanguage: (language, texts) => ipcRenderer.send('shell:set-language', { language, texts }),
  /** @returns {() => void} unsubscribe; `callback({ url, state: 'completed' | 'cancelled' | 'interrupted' })` */
  onDownloadDone: (callback) => {
    const handler = (_event, data) => callback(data)
    ipcRenderer.on('shell:download-done', handler)
    return () => ipcRenderer.removeListener('shell:download-done', handler)
  },
  /** Stem separation (Full edition); implementation in electron/stem-engine-ipc.cjs. */
  stems: {
    status: () => ipcRenderer.invoke('stems:status'),
    install: () => ipcRenderer.invoke('stems:install'),
    cancelInstall: () => ipcRenderer.invoke('stems:cancel-install'),
    /** @returns {() => void} unsubscribe */
    onInstallProgress: (callback) => {
      const handler = (_event, data) => callback(data)
      ipcRenderer.on('stems:install-progress', handler)
      return () => ipcRenderer.removeListener('stems:install-progress', handler)
    },
    /** @param {ArrayBuffer} mixAb song mix bytes; @param {string} [extension] e.g. 'mp3' */
    openJob: (mixAb, extension) => ipcRenderer.invoke('stems:open-job', { mixAb, extension }),
    probe: (jobId) => ipcRenderer.invoke('stems:probe', { jobId }),
    separate: (jobId, model, stemMoves) => ipcRenderer.invoke('stems:separate', { jobId, model, stemMoves }),
    splitGuitars: (jobId, parts, maxTracks) => ipcRenderer.invoke('stems:split-guitars', { jobId, parts, maxTracks }),
    splitParts: (jobId, parts, maxTracks) => ipcRenderer.invoke('stems:split-parts', { jobId, parts, maxTracks }),
    /** @param {Uint8Array[]} tracks - audio files; answers with the same as Ogg Vorbis */
    encode: (jobId, tracks) => ipcRenderer.invoke('stems:encode', { jobId, tracks }),
    cancel: (jobId) => ipcRenderer.invoke('stems:cancel', { jobId }),
    closeJob: (jobId) => ipcRenderer.invoke('stems:close-job', { jobId }),
    /** @returns {() => void} unsubscribe */
    onJobEvent: (callback) => {
      const handler = (_event, data) => callback(data)
      ipcRenderer.on('stems:job-event', handler)
      return () => ipcRenderer.removeListener('stems:job-event', handler)
    },
  },
  /** The folder many imported songs are saved into; implementation in electron/song-folder.cjs. */
  songFolder: {
    current: () => ipcRenderer.invoke('song-folder:current'),
    choose: () => ipcRenderer.invoke('song-folder:choose'),
    files: () => ipcRenderer.invoke('song-folder:files'),
    read: (name) => ipcRenderer.invoke('song-folder:read', { name }),
    song: (name) => ipcRenderer.invoke('song-folder:song', { name }),
    /** @param {ArrayBuffer | string} bytes */
    write: (name, bytes) => ipcRenderer.invoke('song-folder:write', { name, bytes }),
    open: () => ipcRenderer.invoke('song-folder:open'),
  },
  /** Requests of an importer to the sites its manifest names; implementation in electron/importer-net.cjs. */
  importerNet: {
    fetch: (request) => ipcRenderer.invoke('importers:fetch', request),
    cancel: (id) => ipcRenderer.send('importers:cancel-fetch', String(id)),
  },
  /** The sound of a YouTube video for an importer; implementation in electron/link-audio.cjs. */
  linkAudio: {
    missing: () => ipcRenderer.invoke('link-audio:missing'),
    download: (request) => ipcRenderer.invoke('link-audio:download', request),
    cancel: (id) => ipcRenderer.send('link-audio:cancel', String(id)),
    /** @returns {() => void} unsubscribe */
    onProgress: (callback) => {
      const handler = (_event, step) => callback(step)
      ipcRenderer.on('link-audio:progress', handler)
      return () => ipcRenderer.removeListener('link-audio:progress', handler)
    },
  },
})
