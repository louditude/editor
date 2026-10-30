import { createOggEncoder } from "wasm-media-encoders";

/**
 * Audio stems are saved into the .sngzip as Ogg Vorbis (`audio{i}.ogg`). The game plays Ogg Vorbis stems as they
 * are; MP3 stems it had to re-encode to Vorbis at every song start, which loaded every CPU core for seconds and froze
 * the machine (game T-133). See docs/formats/sngzip.md.
 */

// libvorbis VBR quality: 6 is about 192 kbps for stereo, transparent for mixed stems
export const STEM_VORBIS_QUALITY = 6;
// The game's mixer rate: stems at 48 kHz need no resampling at runtime
export const STEM_SAMPLE_RATE = 48000;
// Samples per encode() call
const CHUNK_FRAMES = 1 << 16;

let _decodeCtx = null;
function getDecodeContext() {
  if (!_decodeCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    // decodeAudioData resamples to the context rate
    _decodeCtx = new Ctx({ sampleRate: STEM_SAMPLE_RATE });
  }
  return _decodeCtx;
}

let _encoderPromise = null;
function getEncoder() {
  if (!_encoderPromise) {
    _encoderPromise = createOggEncoder();
  }
  return _encoderPromise;
}

// Encoded result per source Blob: repeated saves of the same project do not encode again
const _encodedCache = new WeakMap();

export function isOggStem(file) {
  const name = (file?.name || "").toLowerCase();
  return name.endsWith(".ogg") || file?.type === "audio/ogg";
}

function appendChunk(chunks, data) {
  // The encoder owns the returned buffer: copy it
  if (data && data.length) {
    chunks.push(data.slice());
  }
}

/**
 * Encode an audio file (MP3 or anything the browser decodes) to an Ogg Vorbis Blob at 48 kHz.
 * Ogg files are returned unchanged.
 *
 * @param {Blob} file
 * @returns {Promise<Blob>}
 */
export async function encodeStemToOgg(file) {
  if (isOggStem(file)) {
    return file;
  }
  const cached = _encodedCache.get(file);
  if (cached) {
    return cached;
  }

  const audioBuffer = await getDecodeContext().decodeAudioData(await file.arrayBuffer());
  const channels = Math.min(2, audioBuffer.numberOfChannels);
  const channelData = [];
  for (let c = 0; c < channels; c++) {
    channelData.push(audioBuffer.getChannelData(c));
  }

  const encoder = await getEncoder();
  encoder.configure({ channels, sampleRate: audioBuffer.sampleRate, vbrQuality: STEM_VORBIS_QUALITY });

  const chunks = [];
  for (let start = 0; start < audioBuffer.length; start += CHUNK_FRAMES) {
    const end = Math.min(audioBuffer.length, start + CHUNK_FRAMES);
    const block = channelData.map((data) => {
      const slice = data.slice(start, end);
      // The encoder requires samples in [-1, 1]
      for (let i = 0; i < slice.length; i++) {
        if (slice[i] > 1) slice[i] = 1;
        else if (slice[i] < -1) slice[i] = -1;
      }
      return slice;
    });
    appendChunk(chunks, encoder.encode(block));
  }
  appendChunk(chunks, encoder.finalize());

  const encoded = new Blob(chunks, { type: "audio/ogg" });
  _encodedCache.set(file, encoded);
  return encoded;
}
