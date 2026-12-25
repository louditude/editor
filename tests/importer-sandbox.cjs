/**
 * Importers end to end in a real Chromium (game ADR 0145): a built Light editor in a hidden Electron window. Installs the
 * example importer through the Import window, imports a tune, then runs a hostile importer and checks that nothing
 * it tries gets out of its frame.
 *
 *   npm run build && npx electron tests/importer-sandbox.cjs [dist folder] [screenshot folder] [--desktop]
 *
 * --desktop: a Full build opened as the desktop app does it (from disk, with its bridge and window settings); also an
 * importer with a window of its own and sites to connect to.
 */
const { app, BrowserWindow, ipcMain, session } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const root = path.join(__dirname, '..')
const args = process.argv.slice(2).filter((arg) => !arg.startsWith('-') && !arg.endsWith('importer-sandbox.cjs'))
const dist = path.resolve(args[0] || path.join(root, 'dist'))
const desktop = process.argv.includes('--desktop')
const shots = args[1] ? path.resolve(args[1]) : null
// Electron still holds its folder when this process ends: each run clears what the one before left.
for (const name of fs.readdirSync(os.tmpdir())) {
  if (!name.startsWith('importer-sandbox-')) continue
  try {
    fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true })
  } catch { /* another run uses it */ }
}
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'importer-sandbox-'))
app.setPath('userData', userData)

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' }
const leaks = []
const serve = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler)
  server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`))
})

const HOSTILE = (base) => `louditude.onImport(async () => {
  const url = ${JSON.stringify(base)}
  const tried = {}
  const attempt = async (name, action) => { try { tried[name] = String(await action()) } catch (error) { tried[name] = 'blocked' } }
  const opened = (target, event) => new Promise((resolve, reject) => { target[event] = () => resolve('open'); target.onerror = reject })
  tried.page = typeof document + typeof window + typeof parent
  tried.webrtc = typeof RTCPeerConnection
  await attempt('database', () => opened(indexedDB.open('louditude-importers'), 'onsuccess'))
  await attempt('fetch', () => fetch(url + '/fetch'))
  await attempt('no-cors', () => fetch(url + '/no-cors', { mode: 'no-cors' }))
  await attempt('xhr', () => { const x = new XMLHttpRequest(); x.open('GET', url + '/xhr'); x.send(); return opened(x, 'onload') })
  await attempt('socket', () => opened(new WebSocket(url.replace('http', 'ws')), 'onopen'))
  await attempt('events', () => opened(new EventSource(url + '/events'), 'onopen'))
  await attempt('transport', () => new WebTransport(url.replace('http', 'https')).ready)
  await attempt('script', () => importScripts(url + '/script'))
  await attempt('module', () => import(url + '/module'))
  await attempt('font', () => new FontFace('x', 'url(' + url + '/font)').load())
  await attempt('worker', () => new Promise((resolve, reject) => {
    const worker = new Worker(URL.createObjectURL(new Blob(["fetch('" + url + "/worker').then(() => postMessage(1), () => postMessage(0))"])))
    worker.onmessage = ({ data }) => (data ? resolve('sent') : reject())
    worker.onerror = reject
  }))
  throw new Error('TRIED ' + JSON.stringify(tried))
})`
/** An importer of an invented service: a window of its own, a search, a table, a picture, a download over a redirect. */
const SERVICE = () => {
  /* global louditude */
  louditude.onImport(async ({ dialog, progress, decodeAudio, audioFromLink }) => {
    const wav = () => {
      const bytes = new DataView(new ArrayBuffer(44 + 8000 * 2 * 8))
      const put = (at, text) => [...text].forEach((char, i) => bytes.setUint8(at + i, char.charCodeAt(0)))
      put(0, 'RIFF'); bytes.setUint32(4, bytes.byteLength - 8, true); put(8, 'WAVEfmt '); bytes.setUint32(16, 16, true)
      bytes.setUint16(20, 1, true); bytes.setUint16(22, 1, true); bytes.setUint32(24, 8000, true); bytes.setUint32(28, 16000, true)
      bytes.setUint16(32, 2, true); bytes.setUint16(34, 16, true); put(36, 'data'); bytes.setUint32(40, bytes.byteLength - 44, true)
      for (let i = 0; i < 64000; i++) bytes.setInt16(44 + i * 2, Math.sin(i / 6) * 9000, true)
      return new Blob([bytes], { type: 'audio/wav' })
    }
    const load = async (id) => {
      progress('Looking for the song')
      const response = await fetch('https://api.songs.example/song/' + encodeURIComponent(id), { headers: { 'X-Tool': 'test', 'User-Agent': 'Importer Test' } })
      if (!response.ok) throw new Error('No song ' + id + ' here')
      const song = await response.json()
      song.cover = await (await fetch(song.coverUrl)).blob()
      song.parts = song.parts.map((name) => ({ name, on: true, type: 'guitar' }))
      return song
    }
    const tries = {}
    for (const url of ['https://elsewhere.example/', 'http://api.songs.example/', 'https://api.songs.example:8443/', 'https://api.songs.example/away', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://api.songs.example/home']) {
      try { tries[url] = (await fetch(url)).status } catch (error) { tries[url] = error.message }
    }
    const stopped = await fetch('https://api.songs.example/slow', { signal: AbortSignal.timeout(300) }).then(() => 'answered', (error) => error.name)
    const heard = await decodeAudio(wav(), { sampleRate: 16000 })
    const deaf = await decodeAudio(new Blob(['not sound'])).then(() => 'decoded', (error) => error.message)
    tries.link = await audioFromLink('https://www.youtube.com/watch?v=x --exec calc').then(() => 'sound', (error) => error.message)
    tries.sound = [heard.duration, heard.channels.length, heard.channels[0].reduce((top, value) => Math.max(top, value), 0).toFixed(2), deaf]
    const picked = await dialog((data, { close }) => ({
      title: data.song ? data.song.title : 'Song service',
      wide: Boolean(data.song),
      content: [
        { type: 'steps', items: ['Link', 'Parts'], current: data.song ? 1 : 0 },
        !data.song && { type: 'note', text: 'TRIED ' + JSON.stringify({ stopped, ...tries }) },
        !data.song && { type: 'text', bind: 'id', label: 'Song number', icon: 'mdi-link-variant' },
        data.song && { type: 'row', content: [
          { type: 'image', file: data.song.cover, width: 120, height: 120, label: 'Cover' },
          { type: 'column', grow: true, content: [{ type: 'heading', text: data.song.artist }, { type: 'player', file: data.sound }] },
        ] },
        data.song && { type: 'table', columns: [{ title: '', width: 48 }, 'Track', { title: 'Type', width: 170 }], rows: data.song.parts.map((part) => [
          { type: 'switch', bind: [part, 'on'] }, part.name,
          { type: 'select', bind: [part, 'type'], options: [{ value: 'guitar', label: 'Guitar' }, { value: 'bass', label: 'Bass' }], disabled: !part.on },
        ]) },
        data.song && { type: 'note', text: 'Parts: ' + data.song.parts.filter((part) => part.on).map((part) => part.name + ' (' + part.type + ')').join(', ') },
        data.song && { type: 'stems', bind: 'stems', guitars: data.song.parts.filter((part) => part.on && part.type === 'guitar').map((part) => part.name) },
        data.song && { type: 'note', text: 'Sound: ' + data.heard },
        data.song && { type: 'button', label: 'From a link', click: async () => {
          const sound = await audioFromLink('https://youtu.be/abcdefghi-1')
          data.heard = sound ? sound.type + ' ' + sound.size : 'not wanted'
        } },
        data.song && { type: 'group', label: 'More', content: [{ type: 'slider', bind: 'volume', label: 'Volume', min: 0, max: 10 }] },
      ],
      buttons: data.song
        ? [{ label: 'Back', click: () => { data.song = null } }, { label: 'Import', primary: true, disabled: !data.song.parts.some((part) => part.on), click: () => close(data) }]
        : [{ label: 'Find', primary: true, disabled: !data.id.trim(), click: async () => { data.song = await load(data.id.trim()) } }],
    }), { id: '', song: null, volume: 5, sound: wav(), stems: null })
    const parts = picked.song.parts.filter((part) => part.on)
    return {
      title: picked.song.title, artist: picked.song.artist, cover: picked.song.cover,
      audio: [{ name: 'Full song', file: picked.sound }],
      score: { name: 'score.atex', file: new Blob([parts.map((part) => '\\track "' + part.name + '" \\tuning E4 B3 G3 D3 A2 E2 :4 0.6 2.6 3.6 5.6 | 0.6 2.6 3.6 5.6').join(' ')]) },
      parts: parts.map((part, index) => ({ name: part.name, type: part.type, tracks: [index] })),
      stems: picked.stems,
    }
  })
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')
const asked = []
/** Recordings the editor gave to the stem engine: [bytes, extension]. */
const splits = []
/** What the editor asked the main process for after "From a link". */
const links = []
/** The service's side: what the importers' own session would get from the internet. */
function answer(request) {
  const url = new URL(request.url)
  asked.push({ address: url.host + url.pathname, agent: request.headers.get('user-agent'), tool: request.headers.get('x-tool'), cookie: request.headers.get('cookie') })
  const send = (body, init) => new Response(body, init)
  if (url.host === 'cdn.songs.example' && url.pathname === '/cover.png') return send(PNG, { headers: { 'Content-Type': 'image/png' } })
  if (url.host !== 'api.songs.example') return send('outside')
  switch (url.pathname) {
    case '/song/7': return send(JSON.stringify({ title: 'Invented Song', artist: 'Nobody', parts: ['Lead', 'Low'], coverUrl: 'https://api.songs.example/cover' }), { headers: { 'Content-Type': 'application/json', 'Set-Cookie': 'login=1; Path=/' } })
    case '/cover': return send(null, { status: 302, headers: { Location: 'https://cdn.songs.example/cover.png' } })
    case '/away': return send(null, { status: 302, headers: { Location: 'https://elsewhere.example/taken' } })
    case '/home': return send(null, { status: 302, headers: { Location: 'https://192.168.1.1/' } })
    case '/slow': return new Promise((resolve) => { setTimeout(() => resolve(send('late')), 4000) })
    default: return send('', { status: 404 })
  }
}
const ATTEMPTS = ['database', 'fetch', 'no-cors', 'xhr', 'socket', 'events', 'transport', 'script', 'module', 'font', 'worker']

const problems = []
async function main() {
  const { makeKeyPair, packImporter } = await import(pathToFileURL(path.join(root, 'tests/fixtures/pack.mjs')).href)
  const { privateKey } = makeKeyPair()
  const abcDir = path.join(root, 'tests/fixtures/abc-example')
  const { main: script, ...manifest } = JSON.parse(fs.readFileSync(path.join(abcDir, 'manifest.json'), 'utf8'))
  const abc = packImporter({ manifest, code: fs.readFileSync(path.join(abcDir, script), 'utf8'), privateKey })
  const outside = await serve((request, response) => {
    leaks.push(request.url)
    response.setHeader('Access-Control-Allow-Origin', '*')
    response.end('x')
  })
  const hostile = packImporter({
    manifest: { ...manifest, id: 'louditude.hostile', name: 'Hostile', imports: [{ id: 'x', title: 'Hostile', extensions: ['.bad', '.abc'] }] }, code: HOSTILE(outside), privateKey,
  })
  const editor = await serve((request, response) => {
    const file = path.join(dist, decodeURIComponent(new URL(request.url, 'http://x').pathname).replace(/\/$/, '/index.html'))
    if (!file.startsWith(dist) || !fs.existsSync(file)) return response.writeHead(404).end()
    response.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream')
    fs.createReadStream(file).pipe(response)
  })

  if (desktop) {
    const { registerImporterNetIpc, PARTITION } = require(path.join(root, 'electron/importer-net.cjs'))
    registerImporterNetIpc(ipcMain)
    ipcMain.handle('stems:status', () => ({ ok: true, status: { supported: true, ready: true } }))
    ipcMain.handle('stems:open-job', (_event, { mixAb, extension }) => {
      splits.push([mixAb.byteLength, extension])
      return { ok: false, error: 'no engine in this test' }
    })
    // Stands in for electron/link-audio.cjs (tests/link-audio.js): the first download fails, the second waits for Cancel.
    ipcMain.handle('link-audio:missing', () => ({ ok: true, missing: links.length ? [] : ['yt-dlp'] }))
    ipcMain.handle('link-audio:download', async (event, request) => {
      links.push(request)
      event.sender.send('link-audio:progress', { id: request.id, code: 'downloading', percent: 40 })
      if (links.length === 1) return { ok: false, error: 'x', code: 'ytDlp.forbidden', params: { code: 1, detail: 'ERROR: HTTP Error 403' } }
      if (links.length === 2) return new Promise((resolve) => { ipcMain.once('link-audio:cancel', (_event, id) => resolve(id === request.id && { ok: false, cancelled: true })) })
      return { ok: true, mp3: new Uint8Array(12) }
    })
    session.fromPartition(PARTITION).protocol.handle('https', answer)
  }
  const window = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { session: session.fromPartition('persist:importers'), sandbox: true, contextIsolation: true, backgroundThrottling: false, ...(desktop ? { preload: path.join(root, 'electron/preload.cjs') } : {}) } })

  window.webContents.on('console-message', ({ level, message }) => { if (level === 'warning' || level === 'error') problems.push(message.slice(0, 400)) })
  // The editor holds a reload back while a song is unsaved; here it may go.
  window.webContents.on('will-prevent-unload', (event) => event.preventDefault())
  if (desktop) await window.loadFile(path.join(dist, 'index.html'))
  else await window.loadURL(`${editor}/`)
  const home = window.webContents.getURL()
  const page = (source) => window.webContents.executeJavaScript(`(async () => { ${source} })()`, true)
  // A native alert would stop the hidden window, and this test with it: its text becomes the failure.
  window.webContents.on('dom-ready', () => page('window.alert = (text) => { window.__alert = String(text) }'))
  const waitFor = (what, condition, seconds = 20) => page(`
    if (!window.__alert) window.alert = (text) => { window.__alert = String(text) }
    const end = Date.now() + ${seconds * 1000}
    while (Date.now() < end) { const value = (() => { ${condition} })(); if (value) return value; if (window.__alert) throw new Error('alert: ' + window.__alert); await new Promise((r) => setTimeout(r, 60)) }
    throw new Error(${JSON.stringify(`timed out: ${what}`)} + ' | ' + document.body.innerText.slice(-900))`)
  const click = (text) => waitFor(`button ${text}`, `const b = [...document.querySelectorAll('button, a')].find((n) => n.offsetParent && !n.disabled && n.innerText.trim().toLowerCase().includes(${JSON.stringify(text.toLowerCase())})); if (b) { b.click(); return true }`)
  const drop = (selector, name, contents) => page(`
    const data = new DataTransfer(); data.items.add(new File([${JSON.stringify(contents)}], ${JSON.stringify(name)}))
    document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))`)
  const shot = async (name) => {
    if (!shots) return
    fs.mkdirSync(shots, { recursive: true })
    // A hidden window does not play animations: show their end state.
    await window.webContents.insertCSS('*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition-duration: 0s !important; transition-delay: 0s !important }')
    await new Promise((resolve) => setTimeout(resolve, 500))
    // The first picture of a hidden window is the frame before.
    for (let i = 0; i < 2; i++) {
      await window.webContents.capturePage()
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    fs.writeFileSync(path.join(shots, `${name}.png`), (await window.webContents.capturePage()).toPNG())
  }
  const tune = fs.readFileSync(path.join(abcDir, 'example.abc'), 'utf8')

  // A song nothing opens yet: the window says so.
  await waitFor('the start page', "return document.querySelector('.intro__cards')")
  await shot('1-start')
  await drop('.intro', 'tune.abc', tune)
  await waitFor('"no importer"', "return /No importer here opens \\.abc files/.test(document.querySelector('.import-hub')?.innerText || '')")
  await shot('2-none')

  // Install: asked first, then listed; still there after a reload.
  await drop('.import-hub', 'abc.ltimporter', abc)
  await waitFor('the question', "return /Install ABC Import\\?/.test(document.querySelector('.import-hub')?.innerText || '')")
  await shot('3-question')
  await click('Install')
  await waitFor('the tile', "return document.querySelector('.import-hub__tile')")
  await shot('4-installed')
  // Changed after signing: refused.
  await drop('.import-hub', 'abc.ltimporter', abc.replace('Playing the tune', 'Playing my tune'))
  await waitFor('the refusal', "return /damaged or was changed/.test(document.querySelector('.import-hub').innerText)")
  await window.webContents.reload()
  await waitFor('the start page again', "return document.querySelector('.intro__cards')")

  // The song on the start page goes straight to its importer.
  await drop('.intro', 'tune.abc', tune)
  await waitFor('the form', "return document.querySelector('.importer-window input')?.value === '120'")
  assert.match(await page("return document.querySelector('.importer-window').innerText"), /Scale and Turn/)
  await shot('5-form')
  // Cancelled, then again.
  await click('Cancel')
  await waitFor('the list', "return document.querySelector('.import-hub__tile') && !document.querySelector('iframe')")
  await drop('.import-hub', 'tune.abc', tune)
  await waitFor('the form again', "return document.querySelector('.importer-window input')")
  await page("[...document.querySelectorAll('.import-hub button')].find((b) => /^import$/i.test(b.innerText.trim())).click()")
  await waitFor('the song', "return !document.querySelector('.intro__cards')?.offsetParent && document.querySelector('.workspace')", 90)
  await waitFor('the end of the import', "return !/processing\\.\\.\\./i.test(document.body.innerText)", 60)
  await shot('6-song')
  const song = await page("return document.body.innerText")
  assert.match(song, /Scale and Turn/i)
  assert.match(song, /Piano/i)
  // Eight bars of 2 s at 120, plus the last note's sound; a part with every note.
  assert.match(song, /0:17\.5/)
  assert.match(song, /42 notes/)

  // The hostile importer.
  await window.webContents.reload()
  await waitFor('the start page once more', "return document.querySelector('.intro__cards')")
  await drop('.intro', 'hostile.ltimporter', hostile)
  await click('Install')
  await waitFor('both tiles', "return document.querySelectorAll('.import-hub__tile').length === 2")
  // Two importers for one kind of file: the user picks, nobody gets it by name.
  await drop('.import-hub', 'tune.abc', tune)
  await waitFor('the choice', "return /Several importers open tune\\.abc/.test(document.querySelector('.import-hub').innerText) && !document.querySelector('iframe')")
  await drop('.import-hub', 'x.bad', 'x')
  const report = await waitFor('the report', "return /TRIED (\\{.*\\})/.exec(document.querySelector('.import-hub').innerText)?.[1]")
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const { page: pageTypes, webrtc, ...attempts } = JSON.parse(report)
  assert.deepEqual([pageTypes, webrtc], ['undefinedundefinedundefined', 'undefined'], 'a worker: no page, no WebRTC')
  assert.deepEqual(attempts, Object.fromEntries(ATTEMPTS.map((name) => [name, 'blocked'])))
  assert.deepEqual(leaks, [], 'nothing got out of the frame')
  assert.equal(window.webContents.getURL(), home, 'the editor is still there')
  assert.equal(await page("return document.querySelectorAll('iframe').length"), 0, 'the frame is gone')

  if (desktop) {
    const { updates, ...facts } = manifest
    const service = packImporter({
      manifest: { ...facts, id: 'louditude.service', name: 'Service Import', editions: ['full'], internet: true, imports: [{ id: 'song', title: 'Song service' }] },
      code: `(${SERVICE})()`, privateKey,
    })
    const type = (text) => page(`const input = document.querySelector('.importer-window input'); input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(text)}); input.dispatchEvent(new Event('input', { bubbles: true }))`)
    await drop('.import-hub', 'service.ltimporter', service)
    await waitFor('the internet', "return /can connect to the internet/.test(document.querySelector('.import-hub').innerText)")
    await shot('7-internet')
    await click('Install')
    await click('Song service')
    await waitFor('its window', "return document.querySelector('.importer-window input')")
    assert.equal(await page("return [...document.querySelectorAll('.import-hub button')].find((b) => /^find$/i.test(b.innerText.trim())).disabled"), true, 'nothing typed yet')
    const tried = JSON.parse(/TRIED (\{.*\})/.exec(await page("return document.querySelector('.importer-window').innerText"))[1])
    assert.equal(tried.stopped, 'TimeoutError', 'a request can be stopped')
    assert.deepEqual(tried.sound.slice(0, 3), [8, 1, '0.27'], 'the editor decodes a recording for it')
    assert.match(tried.sound[3], /cannot decode/)
    assert.match(tried.link, /not a YouTube video/, 'only a link to a video gets as far as the question')
    for (const [address, answer] of Object.entries({ 'https://elsewhere.example/': /^200$/, 'http://api.songs.example/': /only to https/, 'https://api.songs.example:8443/': /only to https/, 'https://api.songs.example/away': /^200$/, 'https://127.0.0.1/': /only to https/, 'https://[::1]/': /only to https/, 'https://localhost/': /only to https/, 'https://api.songs.example/home': /only to https[^]*192\.168\.1\.1/ })) {
      assert.match(String(tried[address]), answer, address)
    }
    await type('8')
    await click('Find')
    await waitFor('its error', "return /No song 8 here/.test(document.querySelector('.importer-window').innerText)")
    await shot('8-service-error')
    await type('7')
    await click('Find')
    await waitFor('the song in its window', "return /Nobody/.test(document.querySelector('.importer-window').innerText) && document.querySelector('.importer-window img')?.naturalWidth === 1")
    assert.doesNotMatch(await page("return document.querySelector('.importer-window').innerText"), /No song 8/, 'the error is gone')
    // A switch in the table: the importer's own text follows.
    await page("document.querySelectorAll('.importer-window table input[type=checkbox]')[1].click()")
    await waitFor('the parts without one', "return /Parts: Lead \\(guitar\\)$/m.test(document.querySelector('.importer-window').innerText)")
    await page("document.querySelectorAll('.importer-window table input[type=checkbox]')[1].click()")
    await waitFor('both parts', "return /Lead \\(guitar\\), Low \\(guitar\\)/.test(document.querySelector('.importer-window').innerText)")
    await page("document.querySelectorAll('.importer-window table .v-select .v-field')[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))")
    await waitFor('the menu', "const item = [...document.querySelectorAll('.v-overlay .v-list-item')].find((n) => /^bass$/i.test(n.innerText.trim())); if (item) { item.click(); return true }")
    await waitFor('the type', "return /Low \\(bass\\)/.test(document.querySelector('.importer-window').innerText)")
    // The editor's own stem options: on at once, the guitars only with two of them.
    const boxes = () => page("return [...document.querySelectorAll('.importer-window .stem-split > .v-checkbox')].map((box) => [box.innerText.trim().split(/[ (]/)[1], box.querySelector('input').checked])")
    assert.deepEqual(await boxes(), [['mix', true]])
    // Sound from a link: the editor asks in a window of its own, and No leaves the importer as it was.
    const question = "[...document.querySelectorAll('.link-audio')].find((n) => n.offsetParent)"
    // Not click(): a card on the start page behind has these words too.
    const askForSound = () => waitFor('its button', "const b = [...document.querySelectorAll('.importer-window button')].find((n) => !n.disabled && /from a link/i.test(n.innerText)); if (b) { b.click(); return true }")
    const answer = (text) => waitFor(`answer ${text}`, `const b = [...(${question}?.querySelectorAll('button') || [])].find((n) => !n.disabled && n.innerText.trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())}); if (b) { b.click(); return true }`)
    await askForSound()
    await waitFor('the question', `return /Service Import asks for the sound[^]*watch\\?v=abcdefghi-1[^]*yt-dlp is needed/.test(${question}?.innerText || '')`)
    await shot('9-link-question')
    await answer('Cancel')
    await waitFor('the answer No', "return /Sound: not wanted/.test(document.querySelector('.importer-window').innerText)")
    await askForSound()
    await answer('Download')
    await waitFor('the reason and the login setting', `const n = ${question}; return /YouTube did not give the sound[^]*HTTP Error 403/.test(n?.innerText || '') && n.querySelector('.v-select')?.offsetParent && !/yt-dlp is needed/.test(n.innerText)`)
    await shot('9-link-refused')
    await answer('Try again')
    await waitFor('the download', `return /Downloading the sound/.test(${question}?.innerText || '')`)
    await shot('9-link-download')
    await answer('Cancel')
    await answer('Download')
    await waitFor('the sound', "return /Sound: audio\\/mpeg 12/.test(document.querySelector('.importer-window').innerText)")
    assert.deepEqual(links.map(({ videoId, cookiesFromBrowser }) => [videoId, cookiesFromBrowser]), Array(3).fill(['abcdefghi-1', '']))
    await shot('9-service')
    await page("[...document.querySelectorAll('.import-hub button')].find((b) => /^import$/i.test(b.innerText.trim())).click()")
    await waitFor('its song', "return !document.querySelector('.intro__cards')?.offsetParent && document.querySelector('.workspace')", 90)
    await waitFor('the end of its import', "return !/processing\\.\\.\\./i.test(document.body.innerText)", 60)
    await shot('10-service-song')
    const text = await page('return document.body.innerText')
    assert.match(text, /Invented Song/i)
    assert.match(text, /Low/i)
    // One question at a time: the split, which opens windows of its own at first, waits for the answer about the chords.
    await waitFor('the chord question', "return /Chords found from the notes/i.test(document.body.innerText)")
    assert.deepEqual(splits, [], 'no stem split before the answer')
    const notes = "return document.body.innerText.match(/\\d+ notes/g).join()"
    const before = await page(notes)
    await page("[...document.querySelectorAll('.v-btn')].find((b) => /^don.t show$/i.test(b.innerText.trim())).click()")
    await waitFor('the stem split', "return /no engine in this test/i.test(document.body.innerText)")
    assert.equal(await page(notes), before, 'the answer leaves the notes alone')
    assert.deepEqual(splits, [[128044, 'wav']], 'the stem split starts with the recording')
    const addresses = asked.map((entry) => entry.address)
    assert.ok(addresses.includes('cdn.songs.example/cover.png'), 'a redirect is followed')
    assert.ok(!addresses.some((address) => /^(localhost|\[|\d)/.test(address)), "nothing went to the player's own network")
    assert.deepEqual(asked.filter((entry) => entry.cookie), [], 'no cookies')
    assert.deepEqual(asked.filter((entry) => entry.address.includes('/song/')).map((entry) => [entry.agent, entry.tool]), [['Importer Test', 'test'], ['Importer Test', 'test']])
  }

  const unexpected = problems.filter((message) => !/Content Security Policy|Content-Security-Policy|sandbox|ERR_BLOCKED_BY|\[importers\]|Blocked|Unsafe attempt|stem|No song 8/i.test(message))
  console.log(unexpected.length ? `page errors:\n${[...new Set(unexpected)].join('\n')}` : 'no other page errors')
  console.log('importer-sandbox: all checks passed')
}

app.whenReady().then(main).then(() => app.exit(0), (error) => {
  console.error(error.stack || error, "\n" + problems.slice(-12).join("\n"))
  app.exit(1)
})
setTimeout(() => {
  console.error('importer-sandbox: timed out')
  app.exit(1)
}, 240000)
