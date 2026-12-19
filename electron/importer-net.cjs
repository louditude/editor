'use strict'

/**
 * The internet for importers (game ADR 0145), Full only: an importer's code has no network of its own, its fetch()
 * ends here. Only the sites its manifest names (shown to the player before installing), also after a redirect; https
 * only, so the certificate proves the name and an address inside the player's own network cannot answer for one.
 *
 * The requests use a session of their own, kept in memory: no cookies or logins of the player, nothing on disk.
 */

const { net, session } = require('electron')

/** The session's name; tests/importer-sandbox.cjs answers for it. */
const PARTITION = 'importers'
const MAX_ANSWER_BYTES = 300 * 1024 * 1024
const MAX_REQUEST_BYTES = 32 * 1024 * 1024
/** Without a byte for this long the site counts as silent. */
const SILENCE_MS = 45000
const MAX_REDIRECTS = 5
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'])
/** Headers the browser or the network layer owns; a page may not set them either. */
const OWN_HEADER = /^(?:accept-encoding|connection|content-length|cookie2?|date|expect|host|keep-alive|origin|referer|te|trailer|transfer-encoding|upgrade|via|proxy-.*|sec-.*)$/i

/** @type {Map<string, Electron.ClientRequest>} */
const running = new Map()

/** @returns {URL | null} */
function allowedUrl(address, hosts) {
  try {
    const url = new URL(address)
    const plain = url.protocol === 'https:' && !url.port && !url.username && !url.password
    return plain && hosts.includes(url.hostname) ? url : null
  } catch {
    return null
  }
}

/** An error the window shows in the editor's language: errors.<code> (src/i18n/errors.js). */
function netError(code, message, params) {
  return Object.assign(new Error(message), { code: `importers.${code}`, params })
}

const hostOf = (address) => {
  try {
    return new URL(address).hostname || String(address).slice(0, 100)
  } catch {
    return String(address).slice(0, 100)
  }
}

/** Why an address was refused: a site the player was not told about, or a mistake of the importer's author. */
function refused(address, hosts) {
  const host = hostOf(address)
  if (hosts.includes(host)) return new Error(`Importers connect only over https on its usual port, not to ${String(address).slice(0, 200)}`)
  return netError('otherSite', `The importer may not connect to ${host}`, { host })
}

/**
 * @param {{ id: string, hosts: string[], url: string, method: string, headers: Array<[string, string]>, body: ArrayBuffer | null }} request
 * @returns {Promise<{ status: number, headers: Array<[string, string]>, body: Uint8Array, url: string }>}
 */
function request({ id, hosts, url, method, headers, body }) {
  return new Promise((resolve, reject) => {
    let address = allowedUrl(url, hosts)
    if (!address) throw refused(url, hosts)
    if (!METHODS.has(method)) throw new Error(`The method ${method} is not supported`)
    if (body && body.byteLength > MAX_REQUEST_BYTES) throw new Error('The request is too big')

    const host = address.hostname
    const client = net.request({ url: address.href, method, session: session.fromPartition(PARTITION), credentials: 'omit', redirect: 'manual' })
    let timer = null
    let redirects = 0
    const finish = (settle, value) => {
      clearTimeout(timer)
      running.delete(id)
      settle(value)
    }
    const fail = (error) => {
      finish(reject, error)
      client.abort()
    }
    const heard = () => {
      clearTimeout(timer)
      timer = setTimeout(() => fail(netError('unreachable', `${host} does not answer`, { host })), SILENCE_MS)
    }
    running.set(id, client)
    heard()

    for (const [name, value] of headers) if (!OWN_HEADER.test(name)) client.setHeader(name, value)
    client.on('redirect', (_status, _method, target) => {
      const next = allowedUrl(target, hosts)
      redirects += 1
      if (!next) fail(refused(target, hosts))
      else if (redirects > MAX_REDIRECTS) fail(new Error(`${host} redirects too often`))
      else {
        address = next
        client.followRedirect()
      }
    })
    client.on('response', (response) => {
      const chunks = []
      let size = 0
      response.on('data', (chunk) => {
        heard()
        size += chunk.length
        if (size > MAX_ANSWER_BYTES) fail(new Error(`The answer from ${host} is too big`))
        else chunks.push(chunk)
      })
      response.on('end', () => finish(resolve, {
        status: response.statusCode,
        headers: Object.entries(response.headers).filter(([name]) => !/^set-cookie2?$/i.test(name)).map(([name, value]) => [name, [].concat(value).join(', ')]),
        body: new Uint8Array(Buffer.concat(chunks)),
        url: address.href,
      }))
      response.on('error', () => fail(netError('unreachable', `${host} does not answer`, { host })))
    })
    client.on('error', () => fail(netError('unreachable', `${host} does not answer`, { host })))
    client.on('abort', () => finish(reject, new Error('Cancelled')))
    client.end(body ? Buffer.from(body) : undefined)
  })
}

/** @param {import('electron').IpcMain} ipcMain */
function registerImporterNetIpc(ipcMain) {
  ipcMain.handle('importers:fetch', async (_event, payload) => {
    try {
      return { ok: true, response: await request(payload) }
    } catch (error) {
      return { ok: false, error: error.message, code: error.code, params: error.params }
    }
  })
  ipcMain.on('importers:cancel-fetch', (_event, id) => running.get(id)?.abort())
}

module.exports = { registerImporterNetIpc, PARTITION }
