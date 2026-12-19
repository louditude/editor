/* global globalThis */
/**
 * "Audio from a link" in the main process (electron/link-audio.cjs): what reaches yt-dlp, what comes back, Cancel.
 * Nothing is downloaded: the "yt-dlp" that starts is a copy of this Node with a few lines of ours.
 *
 *   node tests/link-audio.js
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { cookieBrowsers } from '../src/importers/videoLink.js';

// Windows may hold a program's file for a while after it ended: each run clears what the one before left.
const clear = (folder) => {
  try {
    fs.rmSync(folder, { recursive: true, force: true });
  } catch { /* the next run does it */ }
};
for (const name of fs.readdirSync(os.tmpdir())) if (name.startsWith('link-audio-')) clear(path.join(os.tmpdir(), name));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'link-audio-'));
const tool = path.join(home, process.platform === 'win32' ? 'tool.exe' : 'tool');
const log = path.join(home, 'calls.txt');
fs.copyFileSync(process.execPath, tool);
fs.chmodSync(tool, 0o755);
fs.writeFileSync(path.join(home, 'tool.cjs'), `
  const fs = require('node:fs');
  const args = process.argv.slice(1);
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
  if (args[0].endsWith('slow_video0')) {
    fs.writeFileSync(${JSON.stringify(path.join(home, 'pid'))}, String(process.pid));
    // Blocks here: once these lines end, Node looks for its script, finds none and exits by itself.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  }
  else if (args[0].endsWith('once_video0') && !fs.existsSync(${JSON.stringify(path.join(home, 'once'))})) {
    fs.writeFileSync(${JSON.stringify(path.join(home, 'once'))}, '');
    console.error('ERROR: unable to download video data: HTTP Error 403: Forbidden');
    process.exit(1);
  }
  else if (args[0].endsWith('old_program') && args.includes('--js-runtimes')) { console.error('yt-dlp.exe: error: no such option: --js-runtimes'); process.exit(2); }
  else if (args[0].endsWith('lock_video0')) { console.error('WARNING: HTTP Error 403\\nERROR: Could not copy Chrome cookie database. See https://github.com'); process.exit(1); }
  else if (/gone_video.$/.test(args[0])) { console.error('ERROR: [youtube] Video unavailable'); process.exit(1); }
  else if (args[0].endsWith('shut_video0')) { console.error('ERROR: [youtube] Sign in to confirm your age'); process.exit(1); }
  else {
    console.log('[download] Destination: x.webm');
    console.log('[download]  12.7% of 3.10MiB at 1.00MiB/s ETA 00:02');
    console.log('[download] 100% of 3.10MiB');
    console.log('[ExtractAudio] Destination: x.mp3');
    fs.writeFileSync(args[args.indexOf('--output') + 1].replace('%(ext)s', 'mp3'), 'the sound');
    process.exit(0);
  }
`);
// The tool is also asked for its version: Node answers that itself, before these lines.
Object.assign(process.env, { TEMP: home, TMP: home, TMPDIR: home, HOME: home, USERPROFILE: home, YTDLP_PATH: tool, MUSIC_EDITOR_STEM_ENGINE_DIR: path.join(home, 'engine') });
// FFmpeg only has to be there; it is never started for a download.
const ffmpeg = path.join(home, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
const { ensureYouTubeTools } = await import('../src/audioTools/audioTools.js');
const own = { win32: 'win32-x64/ffmpeg.exe', darwin: 'darwin-universal/ffmpeg', linux: 'linux-x64/ffmpeg' }[process.platform];
const shipped = path.resolve(import.meta.dirname, '../third-party/ffmpeg', own);
if (fs.existsSync(shipped)) fs.copyFileSync(shipped, ffmpeg);
process.env.FFMPEG_PATH = ffmpeg;
globalThis.fetch = () => assert.fail('nothing may be downloaded');
await ensureYouTubeTools();
process.env.NODE_OPTIONS = `--require ${JSON.stringify(path.join(home, 'tool.cjs').replaceAll('\\', '/'))}`;

const handlers = {};
const { registerLinkAudioIpc } = createRequire(import.meta.url)('../electron/link-audio.cjs');
registerLinkAudioIpc({ handle: (name, handler) => { handlers[name] = handler; }, on: (name, handler) => { handlers[name] = handler; } });
const steps = [];
const event = { sender: { isDestroyed: () => false, send: (_channel, step) => steps.push(step) } };
const download = (request) => handlers['link-audio:download'](event, request);
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []);

assert.deepEqual(cookieBrowsers('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), ['Firefox']);
assert.ok(cookieBrowsers('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)').includes('Safari'));

try {
  assert.deepEqual(await handlers['link-audio:missing'](event), { ok: true, missing: [] });

  // Anything but a video's id never reaches the program.
  for (const videoId of [undefined, '', '--exec', 'abcdefghi-1 x', '../../etc/x', 'https://www.youtube.com/watch?v=abcdefghi-1']) {
    assert.equal((await download({ id: '1', videoId })).ok, false, String(videoId));
  }
  assert.deepEqual(calls(), []);

  // The editor writes every argument; a browser it does not know is left out.
  const result = await download({ id: '2', videoId: 'abcdefghi-1', cookiesFromBrowser: 'firefox --exec calc', exec: 'calc' });
  assert.equal(result.ok, true, result.error);
  assert.equal(Buffer.from(result.mp3).toString(), 'the sound');
  const [[address, ...args]] = calls();
  // Node takes its first argument for a script and writes a path before it.
  assert.match(address.replaceAll('\\', '/'), /https:\/+www\.youtube\.com\/watch\?v=abcdefghi-1$/);
  const at = args.indexOf('--output');
  assert.deepEqual([...args.slice(0, at), ...args.slice(at + 2)], [
    '--extract-audio', '--audio-format', 'mp3', '--audio-quality', '0', '--no-playlist', '--no-part', '--ffmpeg-location', ffmpeg,
    '--js-runtimes', `node:${process.execPath}`,
  ]);
  assert.equal(path.dirname(args[at + 1]), path.join(home, 'louditude-link-audio', 'abcdefghi-1'));
  assert.deepEqual(steps, [
    { id: '2', code: 'downloading', percent: 12 }, { id: '2', code: 'downloading', percent: 100 }, { id: '2', code: 'converting' },
  ]);

  // The same video again comes from the disk; the login setting goes along when it is one of the list.
  assert.equal((await download({ id: '3', videoId: 'abcdefghi-1' })).ok, true);
  assert.equal(calls().length, 1);
  const refused = await download({ id: '4', videoId: 'shut_video0', cookiesFromBrowser: 'firefox' });
  assert.deepEqual([refused.ok, refused.code], [false, 'ytDlp.forbidden']);
  assert.deepEqual(calls()[1].slice(calls()[1].indexOf('--cookies-from-browser')).slice(0, 2), ['--cookies-from-browser', 'firefox']);

  // A login that cannot be read is named; a 403 in a warning is not the reason.
  const locked = await download({ id: '6', videoId: 'lock_video0', cookiesFromBrowser: 'chrome' });
  assert.deepEqual([locked.ok, locked.code, locked.params.browser], [false, 'ytDlp.cookies', 'Chrome']);
  // A 403 is tried once more; a yt-dlp of the user's own without the engine's option still works.
  for (const [videoId, runs] of [['once_video0', 2], ['old_program', 2]]) {
    const before = calls().length;
    assert.equal((await download({ id: '7', videoId })).ok, true, videoId);
    assert.equal(calls().length - before, runs, videoId);
  }

  // Our own copy is renewed only when a download fails, and not twice a day.
  const version = await (async () => {
    const own = path.join(home, '.cache', 'music-editor', 'tools', path.basename(tool) === 'tool.exe' ? 'yt-dlp.exe' : 'yt-dlp');
    fs.mkdirSync(path.dirname(own), { recursive: true });
    fs.copyFileSync(tool, own);
    fs.utimesSync(own, new Date(0), new Date(0));
    Object.assign(process.env, { YTDLP_PATH: '', PATH: '', Path: '' });
    const asked = [];
    const bytes = fs.readFileSync(tool);
    globalThis.fetch = async (url) => {
      asked.push(String(url));
      const sum = createHash('sha256').update(bytes).digest('hex');
      return new Response(/SUMS$/.test(url) ? ['yt-dlp.exe', 'yt-dlp_macos', 'yt-dlp'].map((name) => `${sum}  ${name}`).join('\n') : bytes);
    };
    const run = async (videoId) => {
      const before = calls().length;
      steps.length = 0;
      const { ok, code } = await download({ id: '8', videoId });
      return [ok, code, calls().length - before, asked.splice(0).length, steps[0]?.code];
    };
    return { works: await run('abcdefghi-2'), old: await run('gone_video0'), fresh: await run('gone_video1') };
  })();
  assert.deepEqual(version.works, [true, undefined, 1, 0, 'downloading']);
  assert.deepEqual(version.old, [false, 'ytDlp.failed', 2, 2, 'updatingYtDlp']);
  assert.deepEqual(version.fresh, [false, 'ytDlp.failed', 1, 0, undefined]);

  // Cancel ends the program.
  const slow = download({ id: '5', videoId: 'slow_video0' });
  while (!fs.existsSync(path.join(home, 'pid'))) await new Promise((resolve) => setTimeout(resolve, 50));
  handlers['link-audio:cancel'](event, '5');
  assert.deepEqual(await slow, { ok: false, cancelled: true });
  const pid = Number(fs.readFileSync(path.join(home, 'pid'), 'utf8'));
  const runs = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  for (const end = Date.now() + 5000; runs() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(runs(), false, 'the program ended');
} finally {
  delete process.env.NODE_OPTIONS;
  clear(home);
}
console.log('link-audio: all checks passed');
