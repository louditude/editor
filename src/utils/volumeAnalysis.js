const STEP_SEC = 2;
const FLOOR_DB = -40;
const TARGET_SR = 48000;

let _decodeCtx = null;
function getDecodeContext() {
  if (!_decodeCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    _decodeCtx = new Ctx();
  }
  return _decodeCtx;
}

async function decodeBlob(blob) {
  const arrayBuffer = await blob.arrayBuffer();
  const ctx = getDecodeContext();
  return await ctx.decodeAudioData(arrayBuffer);
}

async function toMono48k(audioBuffer) {
  const length = Math.max(1, Math.ceil(audioBuffer.duration * TARGET_SR));
  const off = new OfflineAudioContext(1, length, TARGET_SR);
  const src = off.createBufferSource();
  src.buffer = audioBuffer;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return rendered.getChannelData(0);
}

/**
 * Compute volume envelope for all audio tracks mixed together.
 * Returns array of { time, volume } every STEP_SEC seconds.
 * volume is 0–1, mapped linearly from dBFS: -60 dBFS → 0, 0 dBFS → 1.
 *
 * @param {Array<Blob>} blobs  audio files to mix and measure
 * @returns {Promise<Array<{ time: number, volume: number }>>}
 */
export async function computeVolumes(blobs) {
  const list = (Array.isArray(blobs) ? blobs : [blobs]).filter((b) => b instanceof Blob);
  if (!list.length) {
    return [];
  }

  const monos = [];
  for (const blob of list) {
    const decoded = await decodeBlob(blob);
    monos.push(await toMono48k(decoded));
  }

  const maxLen = monos.reduce((m, a) => Math.max(m, a.length), 0);
  if (maxLen <= 0) {
    return [];
  }

  const mix = new Float32Array(maxLen);
  for (const m of monos) {
    for (let i = 0; i < m.length; i++) mix[i] += m[i];
  }

  const hopLen = Math.max(1, Math.round(STEP_SEC * TARGET_SR));
  const volumes = [];

  for (let start = 0; start < maxLen; start += hopLen) {
    const end = Math.min(maxLen, start + hopLen);
    const n = end - start;
    let sumSq = 0;
    for (let i = start; i < end; i++) sumSq += mix[i] * mix[i];
    const rms = Math.sqrt(n > 0 ? sumSq / n : 0);

    const dbfs = rms > 0 ? 20 * Math.log10(rms) : FLOOR_DB;
    const clamped = Math.max(FLOOR_DB, Math.min(0, dbfs));
    const volume = Math.round(((clamped - FLOOR_DB) / (0 - FLOOR_DB)) * 1000) / 1000;

    volumes.push({
      time: Math.round((start / TARGET_SR) * 1000) / 1000,
      volume,
    });
  }

  return volumes;
}
