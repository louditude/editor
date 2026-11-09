'use strict'

/**
 * Songsterr import — main-process half (Full edition only).
 *
 * The renderer never touches Songsterr or YouTube: it asks main for an overview
 * of a song, then for a "prepared" import (GP bytes + recording + bar grid), and
 * runs the regular editor import on that (see src/services/SongsterrImportService.js).
 * Keeping the network/download code here means the web build carries none of it.
 *
 * The heavy lifting is the shared ESM code in src/songsterr/ (also used by the
 * CLI in tools/songsterr-import/), loaded lazily with dynamic import().
 * Packaging note: electron-builder must ship src/songsterr, src/services,
 * src/utils, src/constants and @coderline/alphatab for this to work outside dev.
 */

const path = require('path')
const os = require('os')
const fsPromises = require('fs/promises')
const { dialog, BrowserWindow, net } = require('electron')
const { pathToFileURL } = require('url')
const { shellText } = require('./shell-texts.cjs')

/** @type {Promise<{ client: any, convert: any, audio: any, album: any, tones: any, lyrics: any, barMerge: any }> | null} */
let modulesPromise = null

function loadModules() {
  if (!modulesPromise) {
    const root = path.join(__dirname, '..', 'src', 'songsterr')
    const load = (file) => import(pathToFileURL(path.join(root, file)).href)
    modulesPromise = Promise.all([
      load('client.js'),
      load('convert.js'),
      load('audio.js'),
      load('album-lookup.js'),
      load('tones.js'),
      load('lyrics.js'),
      load('barMerge.js'),
    ]).then(([client, convert, audio, album, tones, lyrics, barMerge]) => {
      // Chromium's network stack: Songsterr rejects Node's fetch with 403 (client.js setFetchImpl)
      client.setFetchImpl((url, init) => net.fetch(url, init))
      return {
      client,
      convert,
      audio,
      album,
      tones,
      lyrics,
      barMerge,
      }
    })
    modulesPromise.catch(() => {
      modulesPromise = null
    })
  }
  return modulesPromise
}

/**
 * Overviews the user has looked at, by songId. `prepare` reuses them so the
 * import is built from exactly the revision that was on screen.
 * @type {Map<number, object>}
 */
const overviewCache = new Map()

/**
 * Files the user picked with `songsterr:pick-audio`. `prepare` reads only these,
 * so the renderer cannot make main read an arbitrary path.
 * @type {Set<string>}
 */
const pickedAudioFiles = new Set()

const AUDIO_FILE_EXTENSIONS = ['mp3', 'wav', 'flac', 'ogg', 'opus', 'm4a', 'aac', 'wma', 'webm', 'mp4']

function workDirFor(songId) {
  return path.join(os.tmpdir(), 'songsterr-import', String(songId))
}

/** The running prepare, so Cancel can stop it. */
let prepareController = null
/** The running comparison of a song's tracks (step 2), stopped by a new one, by Import and by Cancel. */
let compareController = null

/** The notation of the song on screen: step 2's comparison, the import and its chord pass share one download. */
let trackCache = { songKey: null, map: new Map() }

function trackCacheFor(song) {
  const songKey = `${song.songId}:${song.revisionId}`
  if (trackCache.songKey !== songKey) trackCache = { songKey, map: new Map() }
  return trackCache.map
}

async function overviewOf(client, songId) {
  let song = overviewCache.get(songId)
  if (!song) {
    song = await client.loadSongOverview(songId)
    overviewCache.set(song.songId, song)
  }
  return song
}
const ALBUM_LOOKUP_TIMEOUT_MS = 20000

/** Work folders kept a week (the downloaded clip is reused by a re-import), then removed: they piled up. */
const WORK_DIR_KEEP_MS = 7 * 24 * 3600 * 1000

async function sweepOldWorkDirs() {
  const root = path.join(os.tmpdir(), 'songsterr-import')
  const names = await fsPromises.readdir(root).catch(() => [])
  for (const name of names) {
    const dir = path.join(root, name)
    const stat = await fsPromises.stat(dir).catch(() => null)
    if (stat && Date.now() - stat.mtimeMs > WORK_DIR_KEEP_MS) {
      await fsPromises.rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * A failed call's result. `code` / `params` (from src/songsterr's coded errors, or ours below) let the
 * renderer show the error in the editor's language (src/i18n/errors.js); `error` stays the English text.
 */
function failure(error, extra) {
  const coded = error && typeof error.code === 'string' && error.code.includes('.')
  return {
    ok: false,
    ...extra,
    error: errorMessage(error),
    ...(coded ? { code: error.code, params: error.params } : {}),
  }
}

/** An error the renderer translates as errors.<code> (src/locales/<lang>/errors.json). */
function codedError(message, code, params) {
  return Object.assign(new Error(message), { code, params })
}

/**
 * Progress lines go over `songsterr:progress` as plain text (electron/preload.cjs passes only the text), so
 * main words them in the editor's language (shellText). A step of src/songsterr/audio.js comes with a code:
 * `audioCached` -> shell text `songsterrAudioCached`. yt-dlp's own output lines have none and stay as they are.
 */
function progressText(message, coded) {
  if (!coded?.code) return message
  const key = `songsterr${coded.code[0].toUpperCase()}${coded.code.slice(1)}`
  const text = shellText(key, coded.params)
  return text === key ? message : text
}

/**
 * @param {import('electron').IpcMain} ipcMain
 */
function registerSongsterrIpc(ipcMain) {
  sweepOldWorkDirs()
  ipcMain.handle('songsterr:tools', async () => {
    try {
      const { audio } = await loadModules()
      const [ytDlp, ffmpeg] = await Promise.all([audio.resolveYtDlp(), audio.resolveFfmpeg()])
      return { ok: true, ytDlp: Boolean(ytDlp), ffmpeg: Boolean(ffmpeg) }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('songsterr:install-ytdlp', async (event) => {
    try {
      const { audio } = await loadModules()
      const file = await audio.installYtDlp({
        onProgress: (message) => event.sender.send('songsterr:progress', { message }),
      })
      return { ok: true, file }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('songsterr:install-ffmpeg', async (event) => {
    try {
      const { audio } = await loadModules()
      const file = await audio.installFfmpeg({
        onProgress: (message) => event.sender.send('songsterr:progress', { message }),
      })
      return { ok: true, file }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('songsterr:pick-audio', async (event) => {
    try {
      const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
        title: shellText('songsterrPickAudioTitle'),
        properties: ['openFile'],
        filters: [
          { name: shellText('songsterrAudioFiles'), extensions: AUDIO_FILE_EXTENSIONS },
          { name: shellText('songsterrAllFiles'), extensions: ['*'] },
        ],
      })
      if (result.canceled || !result.filePaths.length) return { ok: true, file: null }
      const file = result.filePaths[0]
      pickedAudioFiles.add(file)
      return { ok: true, file, name: path.basename(file) }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('songsterr:overview', async (_event, payload) => {
    try {
      const { client } = await loadModules()
      const overview = await client.loadSongOverview(payload?.url)
      overviewCache.set(overview.songId, overview)
      return { ok: true, overview }
    } catch (error) {
      return failure(error)
    }
  })

  /**
   * payload: { songId }. The song's guitars and basses bar by bar, for the merge suggestions
   * and the conflict list of step 2 (src/songsterr/barMerge.js).
   */
  ipcMain.handle('songsterr:compare-tracks', async (_event, payload) => {
    compareController?.abort()
    const controller = new AbortController()
    compareController = controller
    try {
      const { client, convert, barMerge } = await loadModules()
      const song = await overviewOf(client, Number(payload?.songId))
      const partIds = barMerge.comparableTrackIds(song.tracks)
      if (partIds.length < 2) return { ok: true, tracks: [] }
      const revisions = await convert.fetchTrackRevisions(song, partIds, {
        signal: controller.signal,
        cache: trackCacheFor(song),
      })
      return { ok: true, tracks: barMerge.compareEntries(revisions, song.tracks) }
    } catch (error) {
      if (controller.signal.aborted) return { ok: false, cancelled: true, error: 'Cancelled' }
      return failure(error)
    } finally {
      if (compareController === controller) compareController = null
    }
  })

  /**
   * payload: { songId, partIds: number[], videoId, audio?: { source: 'youtube' | 'file',
   *   file?: string, cookiesFromBrowser?: string },
   *   barMerges?: Array<{ partIds: number[], choices?: Record<number, number> }> }
   * `barMerges`: guitars / basses that become one track (first partId = the head); the part then uses the head alone.
   * Returns GP bytes (every requested track, separate unless merged by bars), the recording as mp3
   * and the clip's per-bar timestamps. The clip always gives the bar grid; with
   * `source: 'file'` the recording is the user's file (a file from
   * `songsterr:pick-audio`, the same recording as the clip) instead of the download.
   */
  ipcMain.handle('songsterr:cancel-prepare', async () => {
    prepareController?.abort()
    compareController?.abort()
    return { ok: true }
  })

  ipcMain.handle('songsterr:prepare', async (event, payload) => {
    const progress = (message) => event.sender.send('songsterr:progress', { message })
    /** A step of src/songsterr/audio.js: its English text and maybe a code (progressText). */
    const toolProgress = (message, coded) => progress(progressText(message, coded))
    // Cancel (songsterr:cancel-prepare) stops the download / conversion / lookup; before, the dialog
    // stayed locked until a stuck yt-dlp or album service gave up.
    prepareController?.abort()
    compareController?.abort()
    const controller = new AbortController()
    prepareController = controller
    const signal = controller.signal

    try {
      const { client, convert, audio, album, tones, lyrics, barMerge } = await loadModules()

      const songId = Number(payload?.songId)
      let song = overviewCache.get(songId)
      if (!song) {
        progress(shellText('songsterrReadingMetadata'))
        song = await client.loadSongOverview(songId)
        overviewCache.set(song.songId, song)
      }

      const partIds = Array.isArray(payload?.partIds) ? payload.partIds.map(Number) : []
      if (!partIds.length) throw codedError('No tracks selected', 'songsterr.noTracks')

      const clip = song.clips.find((entry) => entry.videoId === payload?.videoId)
      if (!clip) throw codedError('Clip not found in this song', 'songsterr.clipNotFound')

      progress(shellText('songsterrDownloadingNotation', { tracks: partIds.join(', ') }))
      const cache = trackCacheFor(song)
      const downloaded = await convert.fetchTrackRevisions(song, partIds, {
        signal,
        cache,
        onProgress: (done, total) => progress(shellText('songsterrDownloadingNotationCount', { done, total })),
      })
      const { revisions } = barMerge.applyBarMerges(downloaded, payload?.barMerges)

      // Notes and chord names of the tracks that are not imported, for the chord pass in the renderer
      // (src/services/chords). Never fails the import.
      let chordSources = []
      try {
        // A track merged by bars lost some of its bars: what it writes there still counts as evidence.
        chordSources = await convert.fetchChordSources(song, revisions.map((entry) => entry.partId), { signal, cache })
      } catch (error) {
        if (signal.aborted) throw error
        console.warn('[songsterr] chord sources skipped:', errorMessage(error))
      }

      progress(shellText('songsterrBuildingGuitarPro'))
      const { gpBytes, warnings, partOrder } = convert.buildGp7(song, revisions)

      const audioSource = payload?.audio?.source === 'file' ? 'file' : 'youtube'
      let mp3File
      if (audioSource === 'file') {
        const file = payload?.audio?.file
        if (!file || !pickedAudioFiles.has(file)) throw codedError('Choose the audio file again', 'songsterr.chooseFileAgain')
        if (file.toLowerCase().endsWith('.mp3')) {
          mp3File = file
        } else {
          progress(shellText('songsterrConvertingToMp3', { file: path.basename(file) }))
          mp3File = await audio.toMp3({
            input: file,
            output: path.join(workDirFor(song.songId), `${song.songId}_own.mp3`),
            signal,
          })
        }
      } else {
        const cookiesFromBrowser = payload?.audio?.cookiesFromBrowser || undefined
        await audio.ensureYouTubeTools({ onProgress: toolProgress, signal })
        progress(shellText('songsterrDownloadingAudio', { video: clip.videoId }))
        const download = await audio.downloadYouTubeAudio({
          videoId: clip.videoId,
          outDir: workDirFor(song.songId),
          fileName: `${song.songId}_${clip.videoId}`,
          cookiesFromBrowser,
          onProgress: toolProgress,
          signal,
        })
        mp3File = download.file
      }
      const mp3Bytes = new Uint8Array(await fsPromises.readFile(mp3File))

      const revisionByPartId = new Map(revisions.map((entry) => [entry.partId, entry]))

      // Bar start times on the recording, one per score bar. Points are aligned
      // from the first bar; a short tail is extrapolated, a long one dropped
      // (feasibility doc §4.2). Every Songsterr track of a song shares one grid.
      const barCount = Math.max(
        0,
        ...revisions.map((entry) => entry.revision?.measures?.length ?? 0)
      )
      const { measureStarts, covered, extrapolated } = client.pointsToMeasureStarts(
        clip.points,
        barCount
      )
      if (!measureStarts.length) throw codedError('The clip has no usable bar grid', 'songsterr.noBarGrid')

      // Lyrics from the lead vocal track (the first vocal track with text).
      // Never fails the import.
      let lyricsTrack = null
      try {
        for (const partId of lyrics.vocalTrackCandidates(song.tracks)) {
          const revision = await client.fetchTrackJson({
            songId: song.songId,
            revisionId: song.revisionId,
            image: song.image,
            partId,
          })
          if (!lyrics.lyricsEntryOf(revision)) continue
          progress(shellText('songsterrReadingLyrics'))
          const syllables = lyrics.lyricSyllablesFromRevision(revision)
          if (syllables.length) {
            lyricsTrack = { partId, name: song.tracks[partId]?.name ?? 'Vocals', syllables }
            break
          }
        }
      } catch (error) {
        console.warn('[songsterr] lyrics skipped:', errorMessage(error))
      }

      // Album, year and cover: Songsterr has none. Never fails the import.
      progress(shellText('songsterrLookingUpAlbum'))
      let albumInfo = null
      let cover = null
      try {
        // At most 20 s: a slow album service must not hold the import (it is optional).
        const lookupSignal = AbortSignal.any([signal, AbortSignal.timeout(ALBUM_LOOKUP_TIMEOUT_MS)])
        const found = await album.lookupAlbum({ artist: song.artist, title: song.title, signal: lookupSignal })
        if (found.album) {
          albumInfo = { name: found.album, year: found.year, decidedBy: found.decidedBy }
          cover = found.cover ? await album.downloadCover(found.cover, { signal: lookupSignal }) : null
        }
      } catch (error) {
        console.warn('[songsterr] album lookup failed:', errorMessage(error))
      }

      return {
        ok: true,
        song: {
          songId: song.songId,
          revisionId: song.revisionId,
          artist: song.artist,
          title: song.title,
          a4: song.a4 ?? null,
        },
        gpBytes,
        mp3Bytes,
        measureStarts,
        sync: { barCount, points: clip.barCount, covered, extrapolated },
        album: albumInfo,
        cover,
        audioSource,
        clip: {
          videoId: clip.videoId,
          feature: clip.feature,
          barCount: clip.barCount,
          endsAt: clip.endsAt,
        },
        // `sounds`: the starting sound and every switch, in recording seconds;
        // the renderer turns them into presets (src/songsterr/tones.js).
        tracks: partOrder.map((partId, scoreIndex) => {
          const entry = revisionByPartId.get(partId)
          return {
            partId,
            scoreIndex,
            name: entry?.trackMeta?.name ?? '',
            capo: Number(entry?.revision?.capo) || 0,
            sounds: barMerge.partSoundSchedule(entry, measureStarts),
          }
        }),
        lyrics: lyricsTrack,
        chordSources,
        warnings: (warnings || []).slice(0, 20).map((warning) => warning?.message ?? String(warning)),
      }
    } catch (error) {
      if (signal.aborted) return { ok: false, cancelled: true, error: 'Cancelled' }
      return failure(error, { cancelled: false })
    } finally {
      if (prepareController === controller) prepareController = null
    }
  })
}

module.exports = { registerSongsterrIpc }
