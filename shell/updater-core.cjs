'use strict'

/**
 * Editor updates without Electron: signed manifests, mirrors, pack choice, delta download, crash guard.
 *
 * A pack is a folder that mirrors the repo layout (dist/, electron/, src/…, demucs-sidecar/)
 * plus `pack.json`, the signed manifest it was published with. Downloaded packs live in
 * `<packsDir>/<serial>`; the installer's built-in pack is a fallback with its own serial.
 * shell/main.cjs drives this; scripts/test-updater.mjs tests it with a local server.
 * Docs: docs/architecture/updates.md.
 */

const crypto = require('crypto')
const fs = require('fs')
const fsp = require('fs/promises')
const path = require('path')

const FORMAT = 1
const PRODUCT = 'louditude-editor'
const STATE_FILE = 'state.json'
const PACK_FILE = 'pack.json'
/** Launches that never loaded the editor window before a pack is given up. */
const MAX_LAUNCH_FAILURES = 2

// ── Manifest ────────────────────────────────────────────────────────────────

/** `{ body: "<json>", sig: "<base64 Ed25519 of body>" }` signed with `privateKeyPem`. */
function signManifest(body, privateKeyPem) {
  const text = JSON.stringify(body)
  const sig = crypto.sign(null, Buffer.from(text, 'utf8'), crypto.createPrivateKey(privateKeyPem))
  return JSON.stringify({ body: text, sig: sig.toString('base64') })
}

/** Rejects anything that could write outside the pack folder. */
function isSafePackPath(p) {
  if (typeof p !== 'string' || !p || p.length > 400) return false
  if (p.includes('\\') || p.includes('\0') || p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return false
  return p.split('/').every((part) => part && part !== '.' && part !== '..')
}

/**
 * The manifest body if `text` is a manifest signed by one of `publicKeys` for `channel`;
 * throws otherwise.
 */
function parseManifest(text, publicKeys, channel) {
  let outer
  try {
    outer = JSON.parse(text)
  } catch {
    throw new Error('manifest is not JSON')
  }
  if (!outer || typeof outer.body !== 'string' || typeof outer.sig !== 'string') throw new Error('manifest has no body / sig')
  const data = Buffer.from(outer.body, 'utf8')
  const sig = Buffer.from(outer.sig, 'base64')
  const signed = publicKeys.some((pem) => {
    try {
      return crypto.verify(null, data, crypto.createPublicKey(pem), sig)
    } catch {
      return false
    }
  })
  if (!signed) throw new Error('manifest signature does not match')
  // product, channel, serial, version and format keep their names and meaning in every future manifest.
  const body = JSON.parse(outer.body)
  if (body.product !== PRODUCT) throw new Error('manifest is for something else')
  if (channel && body.channel !== channel) throw new Error(`manifest is for channel "${body.channel}", not "${channel}"`)
  if (!Number.isSafeInteger(body.serial) || body.serial <= 0) throw new Error('manifest serial is invalid')
  if (body.format > FORMAT) {
    const error = new Error(`manifest format ${body.format} is newer than this app`)
    error.tooNew = { serial: body.serial, version: String(body.version || '') }
    throw error
  }
  if (body.format !== FORMAT) throw new Error('manifest is for something else')
  if (!Array.isArray(body.files) || !body.files.length) throw new Error('manifest lists no files')
  for (const file of body.files) {
    if (!isSafePackPath(file.path) || file.path === PACK_FILE) throw new Error(`manifest path not allowed: ${file.path}`)
    if (!Number.isSafeInteger(file.size) || file.size < 0 || !/^[0-9a-f]{64}$/.test(file.sha256)) {
      throw new Error(`manifest entry is invalid: ${file.path}`)
    }
  }
  return body
}

/** Fetches and checks the channel manifest; `{ body, text }` or throws. */
async function fetchManifest({ baseUrl, channel, publicKeys, fetchImpl, timeoutMs = 4000 }) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(`${baseUrl}/${channel}/manifest.json?t=${Date.now()}`, {
      signal: controller.signal,
      cache: 'no-store',
    })
    if (!response.ok) throw new Error(`manifest: HTTP ${response.status}`)
    const text = await response.text()
    return { body: parseManifest(text, publicKeys, channel), text }
  } finally {
    clearTimeout(timer)
  }
}

// ── Mirrors ─────────────────────────────────────────────────────────────────
//
// The editor's files live on a host of their own (game ADR 0117), and that host may change. The shell
// asks the game site for the current list, then tries the last address that worked, then its built-in
// list. A list needs no signature: every manifest and file is checked against our keys, so a wrong
// address can only fail to serve (and an old manifest is refused by its serial, `decide`).

const MAX_MIRRORS = 8

/** `url` as a mirror base (no trailing slash), or null when it is not a plain http(s) address. */
function mirrorUrl(url) {
  if (typeof url !== 'string' || !url || url.length > 300) return null
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) return null
  return url.replace(/\/+$/, '')
}

/** The mirrors of the site's answer `{ "mirrors": [...] }`, valid ones only, at most MAX_MIRRORS. */
function parseMirrorList(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return []
  }
  if (!data || !Array.isArray(data.mirrors)) return []
  return data.mirrors.map(mirrorUrl).filter(Boolean).slice(0, MAX_MIRRORS)
}

/** The site's mirror list, or [] when the site does not answer in time or answers nonsense. */
async function fetchSiteMirrors({ url, fetchImpl, timeoutMs = 3000 }) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(`${url}?t=${Date.now()}`, { signal: controller.signal, cache: 'no-store' })
    if (!response.ok) return []
    return parseMirrorList(await response.text())
  } catch {
    return []
  } finally {
    clearTimeout(timer)
  }
}

/** The order to try: the site's list, the last mirror that worked, the built-in list; each once. */
function mirrorOrder({ site = [], remembered = null, builtin = [] }) {
  const order = []
  for (const url of [...site, remembered, ...builtin]) {
    const base = mirrorUrl(url)
    if (base && !order.includes(base)) order.push(base)
  }
  return order
}

/**
 * The channel manifest from the first mirror that serves a valid one: `{ body, text, baseUrl }`.
 * A manifest older than `minSerial` (the newest this install has seen) counts as a failure too: that
 * mirror no longer gets new versions, so the next one is asked. `onError(baseUrl, error)` hears each
 * mirror that failed; throws when none worked. The error's `tooNew` ({ serial, version }) says that a
 * mirror has a signed manifest in a format only a newer app can read.
 */
async function fetchManifestFromMirrors({ mirrors, channel, publicKeys, fetchImpl, timeoutMs = 4000, minSerial = 0, onError = () => {} }) {
  const errors = []
  let tooNew = null
  for (const baseUrl of mirrors) {
    try {
      const { body, text } = await fetchManifest({ baseUrl, channel, publicKeys, fetchImpl, timeoutMs })
      if (body.serial < minSerial) throw new Error(`stale manifest ${body.serial} (seen ${minSerial})`)
      return { body, text, baseUrl }
    } catch (error) {
      onError(baseUrl, error)
      if (error.tooNew && error.tooNew.serial > (tooNew ? tooNew.serial : 0)) tooNew = error.tooNew
      errors.push(`${baseUrl}: ${error.name === 'AbortError' ? 'timed out' : error.message}`)
    }
  }
  const failure = new Error(mirrors.length ? `no mirror answered (${errors.join('; ')})` : 'no mirror to ask')
  if (tooNew) failure.tooNew = tooNew
  throw failure
}

// ── Local packs and state ───────────────────────────────────────────────────

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * `{ dir, serial, version, channel }` of a pack folder, or null when it is not a pack. A pack
 * without `pack.json` (a local build that was never published) counts as serial 0, channel null.
 */
function readPack(dir) {
  if (!dir || !fs.existsSync(path.join(dir, 'electron', 'main.cjs'))) return null
  const signed = readJson(path.join(dir, PACK_FILE))
  if (signed && typeof signed.body === 'string') {
    try {
      const body = JSON.parse(signed.body)
      return { dir, serial: body.serial, version: body.version, channel: body.channel || null }
    } catch {
      // fall through to the stub package.json
    }
  }
  const stub = readJson(path.join(dir, 'package.json'))
  return { dir, serial: 0, version: (stub && stub.version) || '0.0.0', channel: null }
}

function readState(packsDir) {
  const state = readJson(path.join(packsDir, STATE_FILE)) || {}
  const seen = state.seen && typeof state.seen === 'object' ? { ...state.seen } : {}
  // 0.2.0 / 0.2.1 kept one number for every channel.
  if (Number.isSafeInteger(state.seenSerial) && !Number.isSafeInteger(seen.full)) seen.full = state.seenSerial
  return {
    seen,
    bad: Array.isArray(state.bad) ? state.bad.filter(Number.isSafeInteger) : [],
    launch: state.launch && Number.isSafeInteger(state.launch.serial) ? state.launch : null,
    // The mirror the last manifest came from (shell 2).
    mirror: mirrorUrl(state.mirror),
  }
}

async function renameWithRetry(from, to) {
  // Windows: antivirus scanners hold freshly written files for a moment.
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(from, to)
      return
    } catch (error) {
      if (attempt >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }
}

function writeState(packsDir, state) {
  fs.mkdirSync(packsDir, { recursive: true })
  const file = path.join(packsDir, STATE_FILE)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2))
  fs.renameSync(tmp, file)
}

/** Downloaded packs, highest serial first. */
function downloadedPacks(packsDir) {
  let names = []
  try {
    names = fs.readdirSync(packsDir)
  } catch {
    return []
  }
  return names
    .filter((name) => /^\d+$/.test(name))
    .map((name) => readPack(path.join(packsDir, name)))
    .filter((pack) => pack && String(pack.serial) === path.basename(pack.dir))
    .sort((a, b) => b.serial - a.serial)
}

/**
 * Every usable pack, best first: the built-in one and the downloaded ones of `channel` (a test
 * pack never replaces the released one), bad ones left out.
 */
function candidatePacks({ builtinDir, packsDir, state, channel }) {
  const packs = downloadedPacks(packsDir).filter((pack) => !channel || pack.channel === channel)
  const builtin = readPack(builtinDir)
  if (builtin) packs.push(builtin)
  packs.sort((a, b) => b.serial - a.serial)
  const good = packs.filter((pack) => !state.bad.includes(pack.serial))
  // Never end up with nothing: a bad built-in pack is still better than no editor.
  return good.length ? good : packs
}

/**
 * Counts a launch that never got to the editor window. The second one in a row marks the
 * pack bad, so the next choice falls back to the previous pack and skips that serial.
 */
function recordUnfinishedLaunch(state) {
  const launch = state.launch
  if (!launch || !launch.pending) return state
  const failures = (launch.failures || 0) + 1
  if (failures >= MAX_LAUNCH_FAILURES) {
    return { ...state, bad: [...new Set([...state.bad, launch.serial])], launch: null }
  }
  return { ...state, launch: { ...launch, failures } }
}

function beginLaunch(state, serial) {
  const failures = state.launch && state.launch.serial === serial ? state.launch.failures || 0 : 0
  return { ...state, launch: { serial, pending: true, failures } }
}

function finishLaunch(state, serial) {
  return { ...state, launch: { serial, pending: false, failures: 0 } }
}

/** 'none', 'update' or 'installer' (the pack needs a newer shell). */
function decide({ local, body, state, shellVersion }) {
  const seen = (state.seen && state.seen[body.channel]) || 0
  if (body.serial <= local.serial || body.serial < seen || state.bad.includes(body.serial)) return 'none'
  if ((body.minShell || 1) > shellVersion) return 'installer'
  return 'update'
}

/** Keeps the running pack and the best one below it; removes other downloaded packs and leftovers. */
async function prunePacks(packsDir, runningSerial) {
  let names = []
  try {
    names = await fsp.readdir(packsDir)
  } catch {
    return
  }
  const keep = new Set([String(runningSerial)])
  const below = downloadedPacks(packsDir).find((pack) => pack.serial < runningSerial)
  if (below) keep.add(String(below.serial))
  for (const name of names) {
    if (name === STATE_FILE || keep.has(name)) continue
    if (/^\d+(\.part)?$/.test(name)) await fsp.rm(path.join(packsDir, name), { recursive: true, force: true }).catch(() => {})
  }
}

// ── Download ────────────────────────────────────────────────────────────────

async function sha256File(file) {
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

/** A local copy of `entry` from one of `localDirs` (same path, size and hash), or null. */
async function findLocal(entry, localDirs) {
  for (const dir of localDirs) {
    const file = path.join(dir, ...entry.path.split('/'))
    try {
      if ((await fsp.stat(file)).size !== entry.size) continue
      if ((await sha256File(file)) === entry.sha256) return file
    } catch {
      // not there
    }
  }
  return null
}

async function downloadBlob({ url, dest, entry, fetchImpl, signal, stallMs, onBytes }) {
  // A file handle, not a write stream: every write answers for itself, so a full disk fails the update here.
  const out = await fsp.open(dest, 'w')
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal) {
    if (signal.aborted) abort()
    signal.addEventListener('abort', abort, { once: true })
  }
  let stall = setTimeout(abort, stallMs)
  const hash = crypto.createHash('sha256')
  let size = 0
  try {
    const response = await fetchImpl(url, { signal: controller.signal, cache: 'no-store' })
    if (!response.ok) throw new Error(`${entry.path}: HTTP ${response.status}`)
    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      clearTimeout(stall)
      stall = setTimeout(abort, stallMs)
      const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
      hash.update(chunk)
      size += chunk.length
      await out.writeFile(chunk)
      onBytes(chunk.length)
    }
  } catch (error) {
    if (controller.signal.aborted && !(signal && signal.aborted)) throw new Error(`${entry.path}: download stalled`)
    throw error
  } finally {
    clearTimeout(stall)
    if (signal) signal.removeEventListener('abort', abort)
    await out.close()
  }
  if (size !== entry.size || hash.digest('hex') !== entry.sha256) throw new Error(`${entry.path}: download does not match the manifest`)
}

/**
 * Builds the pack of `body` in `<packsDir>/<serial>`: files already present in `localDirs`
 * are copied, the rest downloaded from `<baseUrl>/files/<sha256>`. Returns the pack.
 * `onProgress({ done, total })` counts downloaded bytes only.
 */
async function installPack({ body, text, baseUrl, packsDir, localDirs, fetchImpl, signal, onProgress = () => {}, stallMs = 20000 }) {
  const target = path.join(packsDir, String(body.serial))
  if (readPack(target)) return readPack(target)
  const staging = `${target}.part`
  await fsp.rm(staging, { recursive: true, force: true })
  await fsp.mkdir(staging, { recursive: true })
  try {
    const plan = []
    for (const entry of body.files) {
      plan.push({ entry, local: await findLocal(entry, localDirs) })
    }
    const total = plan.filter((item) => !item.local).reduce((sum, item) => sum + item.entry.size, 0)
    let done = 0
    onProgress({ done, total })
    for (const { entry, local } of plan) {
      if (signal && signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
      const dest = path.join(staging, ...entry.path.split('/'))
      await fsp.mkdir(path.dirname(dest), { recursive: true })
      if (local) {
        await fsp.copyFile(local, dest)
        if ((await sha256File(dest)) === entry.sha256) continue
      }
      await downloadBlob({
        url: `${baseUrl}/files/${entry.sha256}`,
        dest,
        entry,
        fetchImpl,
        signal,
        stallMs,
        onBytes: (bytes) => {
          done += bytes
          onProgress({ done, total })
        },
      })
    }
    await fsp.writeFile(path.join(staging, PACK_FILE), text)
    await renameWithRetry(staging, target)
  } catch (error) {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {})
    throw error
  }
  return readPack(target)
}

module.exports = {
  FORMAT,
  PRODUCT,
  PACK_FILE,
  signManifest,
  parseManifest,
  isSafePackPath,
  fetchManifest,
  mirrorUrl,
  parseMirrorList,
  fetchSiteMirrors,
  mirrorOrder,
  fetchManifestFromMirrors,
  readPack,
  readState,
  writeState,
  downloadedPacks,
  candidatePacks,
  recordUnfinishedLaunch,
  beginLaunch,
  finishLaunch,
  decide,
  prunePacks,
  installPack,
  sha256File,
}
