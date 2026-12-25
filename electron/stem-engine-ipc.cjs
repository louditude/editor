'use strict'

/**
 * Stem separation — main-process half (Full edition only).
 *
 * The renderer (src/components/StemSplit.vue through window.musicEditorShell.stems) opens a
 * job with the song's mix, asks for a speed probe, then for the separation with the model it
 * picked. The engine itself (download on demand, Python sidecar) is the shared ESM module
 * src/stemEngine/engine.js, loaded lazily with dynamic import().
 * Packaging: the app pack (scripts/pack-files.mjs) carries src/stemEngine and
 * demucs-sidecar/{demucs_sidecar,locks} next to electron/, as in the repo.
 */

const path = require('path')
const os = require('os')
const fsPromises = require('fs/promises')
const { app } = require('electron')
const { pathToFileURL } = require('url')

/** @type {Promise<{ engine: any, audio: any }> | null} */
let modulesPromise = null

function loadModules() {
  if (!modulesPromise) {
    const src = path.join(__dirname, '..', 'src')
    const load = (...parts) => import(pathToFileURL(path.join(src, ...parts)).href)
    modulesPromise = Promise.all([load('stemEngine', 'engine.js'), load('audioTools', 'audioTools.js')]).then(([engine, audio]) => ({
      engine,
      audio,
    }))
    modulesPromise.catch(() => {
      modulesPromise = null
    })
  }
  return modulesPromise
}

/** Python package + lock files: in the running pack (built-in or downloaded), or the repo in dev. */
function sidecarDir() {
  return path.join(__dirname, '..', 'demucs-sidecar')
}

/** Tests: `MUSIC_EDITOR_STEM_AUTO_LIMIT_SECONDS=0` shows the choice dialog on a fast computer too. */
function autoLimitOverride() {
  const value = process.env.MUSIC_EDITOR_STEM_AUTO_LIMIT_SECONDS;
  return value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function isAbort(error) {
  return error && error.name === 'AbortError'
}

/** An error the renderer translates as errors.<code> (src/i18n/errors.js); the message stays for logs. */
function codedError(message, code, params) {
  return Object.assign(new Error(message), { code, params })
}

/**
 * A failed call's result. `code` / `params` (src/stemEngine/engine.js's coded errors, or ours) let
 * src/components/StemSplit.vue show it in the editor's language; `error` stays the English text, which the
 * dialog also reads for its out-of-memory advice. Node's own codes (`ENOENT`) have no dot and are not passed.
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

/** A failure of ours, without an Error. */
function codedFailure(message, code, params) {
  return failure(codedError(message, code, params))
}

/** @type {Map<string, { dir: string, input: string, controller: AbortController | null, owner: number }>} */
const jobs = new Map()
/** webContents ids whose reload / crash / close already closes their jobs. */
const watchedOwners = new Set()
let nextJobId = 1
/** @type {AbortController | null} */
let installController = null
/** One separation at a time: two models on one GPU would only slow each other down. */
let separationQueue = Promise.resolve()
let separationsInFlight = 0

async function ffmpegPath(audio) {
  const ffmpeg = await audio.resolveFfmpeg()
  if (!ffmpeg) throw codedError('FFmpeg was not found. Install it and make sure `ffmpeg` is on PATH.', 'stemEngine.noFfmpeg')
  return ffmpeg
}

async function closeJob(jobId) {
  const job = jobs.get(jobId)
  if (!job) return
  job.controller?.abort()
  jobs.delete(jobId)
  await fsPromises.rm(job.dir, { recursive: true, force: true }).catch(() => {})
}

/**
 * A window that reloads (Ctrl+R), crashes or closes takes its jobs with it: otherwise the Python split would
 * run on with nobody to receive it, hold the queue and leave its folder in the temp dir.
 * @param {import('electron').WebContents} sender
 */
function watchOwner(sender) {
  if (watchedOwners.has(sender.id)) return
  watchedOwners.add(sender.id)
  const id = sender.id
  const drop = () => {
    for (const [jobId, job] of jobs) if (job.owner === id) closeJob(jobId)
  }
  sender.on('render-process-gone', drop)
  sender.once('destroyed', () => {
    drop()
    watchedOwners.delete(id)
  })
  // Electron 34 passes the details on the event (isMainFrame / isSameDocument); older: positional.
  sender.on('did-start-navigation', (details, _url, isInPlace, isMainFrame) => {
    const mainFrame = typeof details?.isMainFrame === 'boolean' ? details.isMainFrame : isMainFrame
    const sameDocument = typeof details?.isSameDocument === 'boolean' ? details.isSameDocument : isInPlace
    if (mainFrame && !sameDocument) drop()
  })
}

/** Job folders of earlier runs (a crash, a quit before the cleanup finished). One editor runs at a time. */
async function sweepOldJobFolders() {
  const tmp = os.tmpdir()
  const names = await fsPromises.readdir(tmp).catch(() => [])
  for (const name of names) {
    const match = /^me-stems-(\d+)-\d+$/.exec(name)
    if (match && Number(match[1]) !== process.pid) {
      await fsPromises.rm(path.join(tmp, name), { recursive: true, force: true }).catch(() => {})
    }
  }
}

/**
 * @param {import('electron').IpcMain} ipcMain
 */
function registerStemEngineIpc(ipcMain) {
  sweepOldJobFolders()

  ipcMain.handle('stems:status', async () => {
    try {
      const { engine, audio } = await loadModules()
      const status = await engine.engineStatus(sidecarDir())
      return {
        ok: true,
        status: { ...status, ffmpeg: Boolean(await audio.resolveFfmpeg()), installing: Boolean(installController), autoLimitSeconds: autoLimitOverride() },
      }
    } catch (error) {
      return failure(error)
    }
  })

  ipcMain.handle('stems:install', async (event) => {
    if (installController) return codedFailure('The stem engine is already being installed.', 'stemEngine.alreadyInstalling')
    installController = new AbortController()
    try {
      const { engine } = await loadModules()
      const status = await engine.installEngine(sidecarDir(), {
        signal: installController.signal,
        onProgress: (progress) => {
          if (!event.sender.isDestroyed()) event.sender.send('stems:install-progress', progress)
        },
      })
      return { ok: true, status }
    } catch (error) {
      return failure(error, { cancelled: isAbort(error) })
    } finally {
      installController = null
    }
  })

  ipcMain.handle('stems:cancel-install', async () => {
    installController?.abort()
    return { ok: true }
  })

  ipcMain.handle('stems:open-job', async (event, payload) => {
    const mixAb = payload?.mixAb
    if (!(mixAb instanceof ArrayBuffer)) return codedFailure('Invalid audio buffer', 'stemEngine.invalidAudio')
    const jobId = `${process.pid}-${nextJobId++}`
    const dir = path.join(os.tmpdir(), `me-stems-${jobId}`)
    await fsPromises.mkdir(dir, { recursive: true })
    // The extension comes from the renderer: letters / digits only, so the file stays in the job folder.
    const extension = /^[a-z0-9]{1,5}$/i.test(String(payload.extension || '')) ? payload.extension : 'mp3'
    const input = path.join(dir, `mix.${extension}`)
    await fsPromises.writeFile(input, Buffer.from(mixAb))
    jobs.set(jobId, { dir, input, controller: null, owner: event.sender.id })
    watchOwner(event.sender)
    return { ok: true, jobId }
  })

  ipcMain.handle('stems:probe', async (event, payload) => {
    const job = jobs.get(payload?.jobId)
    if (!job) return codedFailure('Unknown stem job', 'stemEngine.unknownJob')
    job.controller = new AbortController()
    try {
      const { engine, audio } = await loadModules()
      const probe = await engine.probeSong(sidecarDir(), {
        input: job.input,
        outDir: path.join(job.dir, 'probe'),
        ffmpeg: await ffmpegPath(audio),
        signal: job.controller.signal,
        onEvent: (e) => {
          if (!event.sender.isDestroyed()) event.sender.send('stems:job-event', { jobId: payload.jobId, ...e })
        },
      })
      const previews = {}
      for (const [model, info] of Object.entries(probe.models || {})) {
        previews[model] = new Uint8Array(await fsPromises.readFile(info.guitarPreview))
      }
      return { ok: true, probe, previews }
    } catch (error) {
      return failure(error, { cancelled: isAbort(error) })
    } finally {
      job.controller = null
    }
  })

  ipcMain.handle('stems:separate', async (event, payload) => {
    const job = jobs.get(payload?.jobId)
    if (!job) return codedFailure('Unknown stem job', 'stemEngine.unknownJob')
    const controller = new AbortController()
    job.controller = controller
    const send = (e) => {
      if (!event.sender.isDestroyed()) event.sender.send('stems:job-event', { jobId: payload.jobId, ...e })
    }
    if (separationsInFlight > 0) send({ event: 'stage', stage: 'queued' })
    separationsInFlight++
    const turn = separationQueue.then(async () => {
      if (controller.signal.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' })
      const { engine, audio } = await loadModules()
      send({ event: 'stage', stage: 'start' })
      const manifest = await engine.separateSong(sidecarDir(), {
        input: job.input,
        outDir: path.join(job.dir, 'stems'),
        model: payload.model,
        moves: payload.stemMoves || {},
        ffmpeg: await ffmpegPath(audio),
        signal: controller.signal,
        onEvent: send,
      })
      const stems = {}
      for (const [name, file] of Object.entries(manifest.stems || {})) {
        stems[name] = new Uint8Array(await fsPromises.readFile(file))
      }
      job.stemFiles = manifest.stems || {}
      return { manifest, stems }
    })
    separationQueue = turn.catch(() => {})
    try {
      const { manifest, stems } = await turn
      return { ok: true, manifest, stems }
    } catch (error) {
      return failure(error, { cancelled: isAbort(error) })
    } finally {
      separationsInFlight--
      if (job.controller === controller) job.controller = null
    }
  })

  // After stems:separate of the same job: the guitar stem → one track per guitar part.
  ipcMain.handle('stems:split-guitars', async (event, payload) => {
    const job = jobs.get(payload?.jobId)
    if (!job) return codedFailure('Unknown stem job', 'stemEngine.unknownJob')
    if (!job.stemFiles?.guitar) return codedFailure('Split the song into stems first', 'stemEngine.stemsFirst')
    if (!Array.isArray(payload.parts) || payload.parts.length < 2) {
      return codedFailure('Splitting the guitar needs at least two guitar parts', 'stemEngine.twoGuitarParts')
    }
    const controller = new AbortController()
    job.controller = controller
    const send = (e) => {
      if (!event.sender.isDestroyed()) event.sender.send('stems:job-event', { jobId: payload.jobId, ...e })
    }
    try {
      const { engine, audio } = await loadModules()
      const manifest = await engine.splitGuitars(sidecarDir(), {
        input: job.stemFiles.guitar,
        outDir: path.join(job.dir, 'guitars'),
        parts: payload.parts,
        maxTracks: Math.max(1, Number(payload.maxTracks) || 1),
        other: job.stemFiles.other,
        ffmpeg: await ffmpegPath(audio),
        signal: controller.signal,
        onEvent: send,
      })
      const read = async (file) => (file ? new Uint8Array(await fsPromises.readFile(file)) : null)
      const tracks = []
      for (const track of manifest.tracks || []) tracks.push({ name: track.name, bytes: await read(track.file) })
      return {
        ok: true,
        manifest,
        tracks,
        guitarOther: manifest.remainder?.mode === 'track' ? await read(manifest.remainder.file) : null,
        other: await read(manifest.other),
      }
    } catch (error) {
      return failure(error, { cancelled: isAbort(error) })
    } finally {
      if (job.controller === controller) job.controller = null
    }
  })

  // Split by notes: the job's own audio (any track of the song) → one track per part, from the parts' notes. The
  // same sidecar command as the guitar split, without an Other stem to take the remainder: it becomes a track of its
  // own when there is room, else it is shared out among the tracks (guitar_parts.py).
  ipcMain.handle('stems:split-parts', async (event, payload) => {
    const job = jobs.get(payload?.jobId)
    if (!job) return codedFailure('Unknown stem job', 'stemEngine.unknownJob')
    if (!Array.isArray(payload.parts) || payload.parts.length < 2) {
      return codedFailure('Splitting by notes needs at least two parts', 'stemEngine.twoParts')
    }
    const controller = new AbortController()
    job.controller = controller
    const send = (e) => {
      if (!event.sender.isDestroyed()) event.sender.send('stems:job-event', { jobId: payload.jobId, ...e })
    }
    try {
      const { engine, audio } = await loadModules()
      const manifest = await engine.splitGuitars(sidecarDir(), {
        input: job.input,
        outDir: path.join(job.dir, 'parts'),
        parts: payload.parts,
        maxTracks: Math.max(1, Number(payload.maxTracks) || 1),
        ffmpeg: await ffmpegPath(audio),
        signal: controller.signal,
        onEvent: send,
      })
      const read = async (file) => (file ? new Uint8Array(await fsPromises.readFile(file)) : null)
      const tracks = []
      for (const track of manifest.tracks || []) tracks.push({ name: track.name, bytes: await read(track.file) })
      return {
        ok: true,
        manifest,
        tracks,
        remainder: manifest.remainder?.mode === 'track' ? await read(manifest.remainder.file) : null,
      }
    } catch (error) {
      return failure(error, { cancelled: isAbort(error) })
    } finally {
      if (job.controller === controller) job.controller = null
    }
  })

  // The tracks of a job as the song file wants them. The page can do it too, one after another and many times slower
  // (src/utils/stemEncoding.js); the batch import has a queue of songs waiting for it.
  ipcMain.handle('stems:encode', async (_event, payload) => {
    const job = jobs.get(payload?.jobId)
    if (!job) return codedFailure('Unknown stem job', 'stemEngine.unknownJob')
    const controller = new AbortController()
    job.controller = controller
    try {
      const { engine } = await loadModules()
      const dir = path.join(job.dir, 'encoded')
      await fsPromises.mkdir(dir, { recursive: true })
      const files = payload.tracks.map((_, i) => ({ input: path.join(dir, `${i}.in`), output: path.join(dir, `${i}.ogg`) }))
      await Promise.all(files.map((file, i) => fsPromises.writeFile(file.input, payload.tracks[i])))
      await engine.encodeVorbis(files, { signal: controller.signal })
      return { ok: true, tracks: await Promise.all(files.map(async (file) => new Uint8Array(await fsPromises.readFile(file.output)))) }
    } catch (error) {
      return failure(error, { cancelled: isAbort(error) })
    } finally {
      if (job.controller === controller) job.controller = null
    }
  })

  ipcMain.handle('stems:cancel', async (_event, payload) => {
    jobs.get(payload?.jobId)?.controller?.abort()
    return { ok: true }
  })

  ipcMain.handle('stems:close-job', async (_event, payload) => {
    await closeJob(payload?.jobId)
    return { ok: true }
  })

  app.on('will-quit', () => {
    installController?.abort()
    for (const jobId of [...jobs.keys()]) closeJob(jobId)
  })
}

module.exports = { registerStemEngineIpc }
