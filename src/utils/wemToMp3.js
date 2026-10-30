/**
 * WEM → OGG → PCM → MP3 in browser (for PSARC preview/full track).
 * Requires packed_codebooks_aoTuV_603.bin in public/codebooks/ (copied to dist/codebooks/).
 */

import { wemToOgg } from '@/wem/wem-to-ogg.js';
import * as lamejs from '@breezystack/lamejs';
import { assetUrl } from '@/utils/assetBaseUrl';

const CODEBOOK_URL = assetUrl('codebooks/packed_codebooks_aoTuV_603.bin');

let codebookCache = null;

/**
 * Load codebook once (cached). Put packed_codebooks_aoTuV_603.bin in public/codebooks/
 * @returns {Promise<Uint8Array>}
 */
export async function loadCodebook() {
  if (codebookCache) return codebookCache;

  if (typeof window !== 'undefined' && typeof window.musicEditorShell?.readCodebook === 'function') {
    try {
      const raw = await window.musicEditorShell.readCodebook()
      const bytes =
        raw instanceof Uint8Array
          ? raw
          : raw instanceof ArrayBuffer && raw.byteLength > 0
            ? new Uint8Array(raw)
            : null
      if (bytes && bytes.byteLength > 0) {
        codebookCache = bytes
        return codebookCache
      }
    } catch (_) {
      /* fall through to fetch (e.g. electron:dev with HTTP origin) */
    }
  }

  const res = await fetch(CODEBOOK_URL)
  if (!res.ok) {
    throw new Error('Codebook not found. Add packed_codebooks_aoTuV_603.bin to public/codebooks/')
  }
  codebookCache = new Uint8Array(await res.arrayBuffer())
  return codebookCache
}

function floatTo16(float32Array) {
  const len = float32Array.length;
  const out = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function trimAudioBufferStart(audioBuffer, cutSeconds = 0) {
  const safeCutSeconds = Math.max(0, Number(cutSeconds) || 0);
  if (!audioBuffer || safeCutSeconds <= 1e-9) return audioBuffer;

  const sampleRate = audioBuffer.sampleRate;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return audioBuffer;

  const cutSamples = Math.max(0, Math.floor(safeCutSeconds * sampleRate));
  if (cutSamples <= 0) return audioBuffer;
  if (cutSamples >= audioBuffer.length) {
    return new AudioBuffer({
      length: 1,
      numberOfChannels: audioBuffer.numberOfChannels,
      sampleRate,
    });
  }

  const trimmedLength = audioBuffer.length - cutSamples;
  const trimmed = new AudioBuffer({
    length: trimmedLength,
    numberOfChannels: audioBuffer.numberOfChannels,
    sampleRate,
  });

  for (let channel = 0; channel < audioBuffer.numberOfChannels; channel++) {
    const source = audioBuffer.getChannelData(channel);
    const target = trimmed.getChannelData(channel);
    target.set(source.subarray(cutSamples, cutSamples + trimmedLength));
  }
  return trimmed;
}

/**
 * Decode OGG (ArrayBuffer) to PCM via Web Audio API.
 */
async function oggToPcm(oggArrayBuffer) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try {
    return await ctx.decodeAudioData(oggArrayBuffer.slice(0));
  } finally {
    if (typeof ctx.close === 'function') {
      try {
        await ctx.close();
      } catch (_) {
        // Ignore AudioContext close errors in browsers that auto-close contexts.
      }
    }
  }
}

/**
 * Samples an MP3 from lamejs plays late: encoder delay (576) + decoder delay (529). lamejs writes no
 * LAME / Xing tag, so decoders (Chrome, ffmpeg) keep them: a click at 1.000 s came back at 1.025 s
 * (44.1 kHz) and the "Full song" ran 25 ms behind the notes. Dropping them before encoding puts the
 * decoded audio back on the song's clock.
 */
export const MP3_CODEC_DELAY_SAMPLES = 1105;

/**
 * Encode AudioBuffer to MP3 Blob using lamejs.
 */
export function pcmToMp3(audioBuffer) {
  if (!lamejs || !lamejs.Mp3Encoder) {
    throw new Error('lamejs not loaded');
  }
  const channels = audioBuffer.numberOfChannels;
  const sampleRate = audioBuffer.sampleRate;
  const skip = Math.min(MP3_CODEC_DELAY_SAMPLES, Math.max(0, audioBuffer.length - 1));

  const left = floatTo16(audioBuffer.getChannelData(0).subarray(skip));
  const right = channels === 2 ? floatTo16(audioBuffer.getChannelData(1).subarray(skip)) : left;
  
  const encoder = new lamejs.Mp3Encoder(channels, sampleRate, 128);
  const mp3Chunks = [];
  const blockSize = 1152;
  for (let i = 0; i < left.length; i += blockSize) {
    const leftChunk = left.subarray(i, i + blockSize);
    const rightChunk = right.subarray(i, i + blockSize);
    const mp3buf = encoder.encodeBuffer(leftChunk, rightChunk);
    if (mp3buf.length > 0) mp3Chunks.push(new Int8Array(mp3buf));
  }
  const last = encoder.flush();
  if (last.length > 0) mp3Chunks.push(new Int8Array(last));
  
  return new Blob(mp3Chunks, { type: 'audio/mp3' });
}

/**
 * Find the timestamp where leading silence ends.
 * Uses peak amplitude scanning in short windows and requires
 * several consecutive windows above threshold to avoid false positives.
 */
function detectLeadingSilenceEnd(audioBuffer, options = {}) {
  const threshold = Number.isFinite(options.threshold) ? options.threshold : 0.02; // 2%
  const windowMs = Number.isFinite(options.windowMs) ? options.windowMs : 20;
  const minActiveMs = Number.isFinite(options.minActiveMs) ? options.minActiveMs : 100;

  if (!audioBuffer || !Number.isFinite(audioBuffer.sampleRate) || audioBuffer.sampleRate <= 0) {
    return 0;
  }

  const sampleRate = audioBuffer.sampleRate;
  const totalSamples = audioBuffer.length;
  const windowSamples = Math.max(1, Math.floor((sampleRate * windowMs) / 1000));
  const minActiveWindows = Math.max(1, Math.ceil(minActiveMs / windowMs));

  let consecutiveActiveWindows = 0;
  for (let start = 0; start < totalSamples; start += windowSamples) {
    const end = Math.min(start + windowSamples, totalSamples);
    let isActive = false;

    for (let channel = 0; channel < audioBuffer.numberOfChannels && !isActive; channel++) {
      const data = audioBuffer.getChannelData(channel);
      for (let i = start; i < end; i++) {
        if (Math.abs(data[i]) >= threshold) {
          isActive = true;
          break;
        }
      }
    }

    if (isActive) {
      consecutiveActiveWindows += 1;
      if (consecutiveActiveWindows >= minActiveWindows) {
        const firstActiveWindowStart = start - ((consecutiveActiveWindows - 1) * windowSamples);
        return Math.max(0, firstActiveWindowStart / sampleRate);
      }
    } else {
      consecutiveActiveWindows = 0;
    }
  }

  return 0;
}

/**
 * Convert WEM bytes to MP3 Blob (browser).
 * @param {Uint8Array} wemBuffer - raw .wem file contents
 * @param {Uint8Array} codebookBuffer - packed_codebooks_aoTuV_603.bin contents (or use loadCodebook())
 * @returns {Promise<Blob>} - MP3 blob
 */
export async function wemToMp3(wemBuffer, codebookBuffer) {
  const codebook = codebookBuffer || await loadCodebook();
  const oggBytes = wemToOgg(wemBuffer, { codebookBuffer: codebook });
  const audioBuffer = await oggToPcm(oggBytes.buffer);
  return pcmToMp3(audioBuffer);
}

/**
 * Convert WEM to MP3 and detect where leading silence ends.
 * @returns {Promise<{ mp3Blob: Blob, introSilenceEndSeconds: number }>}
 */
export async function wemToMp3WithIntroDetection(wemBuffer, codebookBuffer, detectionOptions = {}) {
  const codebook = codebookBuffer || await loadCodebook();
  const oggBytes = wemToOgg(wemBuffer, { codebookBuffer: codebook });
  const audioBuffer = await oggToPcm(oggBytes.buffer);
  const introSilenceEndSeconds = detectLeadingSilenceEnd(audioBuffer, detectionOptions);
  const trimStartSeconds = Number.isFinite(detectionOptions?.trimStartSeconds)
    ? Math.max(0, Number(detectionOptions.trimStartSeconds))
    : 0;
  const outputBuffer = trimStartSeconds > 1e-9
    ? trimAudioBufferStart(audioBuffer, trimStartSeconds)
    : audioBuffer;
  const mp3Blob = pcmToMp3(outputBuffer);
  return {
    mp3Blob,
    introSilenceEndSeconds,
    originalDurationSeconds: audioBuffer.duration,
    trimmedDurationSeconds: outputBuffer.duration,
  };
}
