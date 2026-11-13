'use strict'

const { contextBridge, ipcRenderer } = require('electron')

/**
 * Minimal, whitelisted IPC surface for the Vue renderer (Full edition).
 * Extend with invoke channels as desktop features land (Demucs, native fs, etc.).
 */
contextBridge.exposeInMainWorld('musicEditorShell', {
  ping: () => ipcRenderer.invoke('shell:ping'),
  getPaths: () => ipcRenderer.invoke('shell:get-paths'),
  /** A song is open: closing the window asks first (electron/main.cjs guardWindow). */
  setHasProject: (value) => ipcRenderer.send('shell:set-has-project', Boolean(value)),
  setLanguage: (language, texts) => ipcRenderer.send('shell:set-language', { language, texts }),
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
    cancel: (jobId) => ipcRenderer.invoke('stems:cancel', { jobId }),
    closeJob: (jobId) => ipcRenderer.invoke('stems:close-job', { jobId }),
    /** @returns {() => void} unsubscribe */
    onJobEvent: (callback) => {
      const handler = (_event, data) => callback(data)
      ipcRenderer.on('stems:job-event', handler)
      return () => ipcRenderer.removeListener('stems:job-event', handler)
    },
  },
  /** @returns {Promise<ArrayBuffer | null>} */
  readCodebook: () => ipcRenderer.invoke('app:read-codebook'),
  /** Songsterr import (Full edition); implementation in electron/songsterr-ipc.cjs. */
  songsterr: {
    tools: () => ipcRenderer.invoke('songsterr:tools'),
    installYtDlp: () => ipcRenderer.invoke('songsterr:install-ytdlp'),
    installFfmpeg: () => ipcRenderer.invoke('songsterr:install-ffmpeg'),
    cancelPrepare: () => ipcRenderer.invoke('songsterr:cancel-prepare'),
    /** Native open dialog for the "use my audio file" option. */
    pickAudioFile: () => ipcRenderer.invoke('songsterr:pick-audio'),
    overview: (url) => ipcRenderer.invoke('songsterr:overview', { url }),
    compareTracks: (songId) => ipcRenderer.invoke('songsterr:compare-tracks', { songId }),
    prepare: (payload) => ipcRenderer.invoke('songsterr:prepare', payload),
    /** @returns {() => void} unsubscribe */
    onProgress: (callback) => {
      const handler = (_event, data) => callback(data?.message ?? '')
      ipcRenderer.on('songsterr:progress', handler)
      return () => ipcRenderer.removeListener('songsterr:progress', handler)
    },
  },
})
