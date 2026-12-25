import { createOggEncoder } from "wasm-media-encoders";

/**
 * Audio stems are saved into the .sngzip as Ogg Vorbis (`audio{i}.ogg`). The game plays Ogg Vorbis stems as they
 * are; MP3 stems it has to re-encode to Vorbis at every song start, which is slow (game T-133). See docs/formats/sngzip.md.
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

/**
 * Is it Ogg Vorbis, the one Ogg the game plays? By its content: Opus (YouTube's sound, voice recorders) and FLAC come in
 * Ogg files too, often with the same name and type.
 *
 * @param {Blob} file
 * @returns {Promise<boolean>}
 */
export async function isOggVorbis(file) {
  // The first page holds one packet, the codec's: 27 bytes of page header, the segment table, "\x01vorbis".
  const head = new Uint8Array(await file.slice(0, 27 + 255 + 7).arrayBuffer());
  const text = (from, length) => String.fromCharCode(...head.subarray(from, from + length));
  return text(0, 4) === "OggS" && text(27 + head[26], 7) === "\x01vorbis";
}

function appendChunk(chunks, data) {
  // The encoder owns the returned buffer: copy it
  if (data && data.length) {
    chunks.push(data.slice());
  }
}

/**
 * An encoding made elsewhere: encodeStemToOgg takes it instead of making its own.
 *
 * @param {Blob} file
 * @param {Blob} encoded - `file` as Ogg Vorbis, quality 6, 48 kHz
 */
export function setEncodedStem(file, encoded) {
  _encodedCache.set(file, encoded);
}

/**
 * Encode an audio file (MP3 or anything the browser decodes) to an Ogg Vorbis Blob at 48 kHz.
 * Ogg Vorbis files are returned unchanged.
 *
 * @param {Blob} file
 * @returns {Promise<Blob>}
 */
export async function encodeStemToOgg(file) {
  const cached = _encodedCache.get(file);
  if (cached) {
    return cached;
  }
  if (await isOggVorbis(file)) {
    return file;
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
