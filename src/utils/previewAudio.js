import * as lamejs from "@breezystack/lamejs";
import { isChorusSection } from "./songSections.js";

// Preview clips are always 30 seconds long and encoded to 128 kbps MP3.
const PREVIEW_DURATION_SECONDS = 30;
const TARGET_BITRATE_KBPS = 128;
const TARGET_SAMPLE_RATE_HZ = 48000;
const FADE_DURATION_SECONDS = 1;
const TARGET_PEAK_DB = -3;

// Missing fade-in if early RMS is already a large share of the early peak RMS.
// Measured on Auto Pilot (~0.68, no fade) vs Crying Lightning (~0.019, has fade).
const FADE_IN_DETECT_WINDOW_SEC = 0.1;
const FADE_IN_DETECT_SCAN_SEC = 2.0;
const FADE_IN_DETECT_HOP_SEC = 0.05;
const FADE_IN_MISSING_RATIO_THRESHOLD = 0.25;

function cloneChannels(channels) {
    return channels.map((channel) => {
        if (!(channel instanceof Float32Array)) {
            return channel;
        }
        return new Float32Array(channel);
    });
}

function getFadeSampleCount(sampleRate, channelLength) {
    const fadeSamples = Math.floor(Math.min(FADE_DURATION_SECONDS, PREVIEW_DURATION_SECONDS / 2) * sampleRate);
    if (fadeSamples <= 0 || channelLength <= 0) {
        return 0;
    }
    return Math.min(fadeSamples, Math.floor(channelLength / 2));
}

function mixMonoRms(channels, startSample, endSample) {
    if (!channels.length) {
        return 0;
    }
    const start = Math.max(0, startSample);
    const end = Math.max(start, endSample);
    let sumSq = 0;
    let count = 0;
    for (let i = start; i < end; i += 1) {
        let mixed = 0;
        for (const channel of channels) {
            if (i < channel.length) {
                mixed += channel[i];
            }
        }
        sumSq += mixed * mixed;
        count += 1;
    }
    if (count <= 0) {
        return 0;
    }
    return Math.sqrt(sumSq / count);
}

/**
 * Returns true when the clip starts near full level (no soft fade-in).
 * Criterion: RMS(0..100ms) / max(RMS of 50ms windows in first 2s) >= 0.25
 */
export function detectMissingFadeIn(channels, sampleRate) {
    if (!Array.isArray(channels) || !channels.length || !Number.isFinite(sampleRate) || sampleRate <= 0) {
        return false;
    }
    const length = channels[0]?.length || 0;
    if (length <= 0) {
        return false;
    }

    const earlySamples = Math.min(length, Math.max(1, Math.floor(FADE_IN_DETECT_WINDOW_SEC * sampleRate)));
    const earlyRms = mixMonoRms(channels, 0, earlySamples);
    if (earlyRms <= 1e-12) {
        return false;
    }

    const scanSamples = Math.min(length, Math.max(earlySamples, Math.floor(FADE_IN_DETECT_SCAN_SEC * sampleRate)));
    const hopSamples = Math.max(1, Math.floor(FADE_IN_DETECT_HOP_SEC * sampleRate));
    const windowSamples = Math.max(1, Math.floor(FADE_IN_DETECT_HOP_SEC * sampleRate));

    let maxRms = 0;
    for (let start = 0; start < scanSamples; start += hopSamples) {
        const end = Math.min(length, start + windowSamples);
        const windowRms = mixMonoRms(channels, start, end);
        if (windowRms > maxRms) {
            maxRms = windowRms;
        }
    }

    if (maxRms <= 1e-12) {
        return false;
    }

    const ratio = earlyRms / maxRms;
    return ratio >= FADE_IN_MISSING_RATIO_THRESHOLD;
}

export function applyFadeIn(channels, sampleRate) {
    if (!Array.isArray(channels) || !channels.length) {
        return channels;
    }

    return channels.map((channel) => {
        if (!(channel instanceof Float32Array) || channel.length === 0) {
            return channel;
        }
        const appliedFadeSamples = getFadeSampleCount(sampleRate, channel.length);
        if (appliedFadeSamples <= 0) {
            return channel;
        }
        for (let i = 0; i < appliedFadeSamples; i += 1) {
            const fadeInFactor = (i + 1) / appliedFadeSamples;
            channel[i] *= fadeInFactor;
        }
        return channel;
    });
}

export function applyFadeOut(channels, sampleRate) {
    if (!Array.isArray(channels) || !channels.length) {
        return channels;
    }

    return channels.map((channel) => {
        if (!(channel instanceof Float32Array) || channel.length === 0) {
            return channel;
        }
        const appliedFadeSamples = getFadeSampleCount(sampleRate, channel.length);
        if (appliedFadeSamples <= 0) {
            return channel;
        }
        const fadeOutStart = Math.max(channel.length - appliedFadeSamples, 0);
        for (let i = 0; i < appliedFadeSamples; i += 1) {
            const fadeOutIndex = fadeOutStart + i;
            const fadeOutFactor = 1 - (i + 1) / appliedFadeSamples;
            channel[fadeOutIndex] *= fadeOutFactor;
        }
        return channel;
    });
}

export function normalizeChannelsToPeakDb(channels, targetPeakDb = TARGET_PEAK_DB) {
    if (!Array.isArray(channels) || !channels.length) {
        return channels;
    }

    let peak = 0;
    for (const channel of channels) {
        if (!(channel instanceof Float32Array)) {
            continue;
        }
        for (let i = 0; i < channel.length; i += 1) {
            const abs = Math.abs(channel[i]);
            if (abs > peak) {
                peak = abs;
            }
        }
    }

    if (peak <= 1e-12) {
        return channels;
    }

    const targetLinear = Math.pow(10, targetPeakDb / 20);
    const gain = targetLinear / peak;
    if (!Number.isFinite(gain) || Math.abs(gain - 1) < 1e-6) {
        return channels;
    }

    for (const channel of channels) {
        if (!(channel instanceof Float32Array)) {
            continue;
        }
        for (let i = 0; i < channel.length; i += 1) {
            channel[i] *= gain;
        }
    }

    return channels;
}

/**
 * Process preview PCM in-place-safe (clones first).
 * @param {Float32Array[]} channels
 * @param {number} sampleRate
 * @param {{ forceFadeIn?: boolean, detectFadeIn?: boolean }} [options]
 *   - forceFadeIn: always apply fade-in (editor generation)
 *   - detectFadeIn: apply fade-in only when detectMissingFadeIn is true (PSARC / batch)
 * Fade-out and -3 dB peak normalize are always applied.
 */
export function processPreviewChannels(channels, sampleRate, options = {}) {
    const forceFadeIn = options.forceFadeIn === true;
    const detectFadeIn = options.detectFadeIn === true;
    const working = cloneChannels(channels);

    const needsFadeIn = forceFadeIn || (detectFadeIn && detectMissingFadeIn(working, sampleRate));
    if (needsFadeIn) {
        applyFadeIn(working, sampleRate);
    }
    applyFadeOut(working, sampleRate);
    normalizeChannelsToPeakDb(working, TARGET_PEAK_DB);

    return {
        channels: working,
        appliedFadeIn: needsFadeIn,
        appliedFadeOut: true,
        targetPeakDb: TARGET_PEAK_DB,
    };
}

// Decode the uploaded file into an AudioBuffer we can slice.
async function decodeFileToAudioBuffer(file) {
    if (typeof window === "undefined") {
        throw new Error("Preview generation is only available in the browser.");
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
        throw new Error("Web Audio API is not available.");
    }
    const audioContext = new AudioContextClass();
    const arrayBuffer = await file.arrayBuffer();

    return new Promise((resolve, reject) => {
        audioContext.decodeAudioData(
            arrayBuffer,
            (buffer) => {
                resolve(buffer);
                audioContext.close();
            },
            (error) => {
                audioContext.close();
                reject(error);
            }
        );
    });
}

function extractChannelsFromBuffer(buffer) {
    const channelCount = Math.min(buffer.numberOfChannels, 2);
    const channels = [];
    for (let channelIndex = 0; channelIndex < channelCount; channelIndex += 1) {
        const channelData = buffer.getChannelData(channelIndex);
        channels.push(new Float32Array(channelData));
    }
    return channels;
}

// Make sure the preview window stays inside the audio duration.
function clampPreviewWindow(startSeconds, totalSeconds) {
    if (!Number.isFinite(startSeconds) || startSeconds < 0) {
        return 0;
    }
    const maxStart = Math.max(totalSeconds - PREVIEW_DURATION_SECONDS, 0);
    if (startSeconds > maxStart) {
        return maxStart;
    }
    return startSeconds;
}

// Copy the requested 30 second window out of the decoded buffer.
function collectTrimmedChannels(buffer, startSeconds) {
    const sampleRate = buffer.sampleRate;
    const totalSeconds = buffer.duration;
    const safeStartSeconds = clampPreviewWindow(startSeconds, totalSeconds);

    const startSample = Math.floor(safeStartSeconds * sampleRate);
    const endSample = Math.min(
        Math.floor((safeStartSeconds + PREVIEW_DURATION_SECONDS) * sampleRate),
        buffer.length
    );

    const trimmedLength = endSample - startSample;
    const channelCount = Math.min(buffer.numberOfChannels, 2);

    const channels = [];
    for (let channelIndex = 0; channelIndex < channelCount; channelIndex += 1) {
        const channelData = buffer.getChannelData(channelIndex);
        const trimmedChannel = new Float32Array(trimmedLength);
        trimmedChannel.set(channelData.subarray(startSample, endSample));
        channels.push(trimmedChannel);
    }

    return {
        channels,
        sampleRate,
        durationSeconds: trimmedLength / sampleRate,
        startSeconds: safeStartSeconds,
    };
}

function resampleChannels(channels, sourceSampleRate, targetSampleRate) {
    if (!channels.length || sourceSampleRate === targetSampleRate) {
        return channels;
    }
    if (!Number.isFinite(sourceSampleRate) || !Number.isFinite(targetSampleRate) || targetSampleRate <= 0) {
        return channels;
    }

    const ratio = sourceSampleRate / targetSampleRate;
    return channels.map((channel) => {
        if (!channel.length) {
            return new Float32Array(0);
        }
        const newLength = Math.max(1, Math.round(channel.length / ratio));
        const resampled = new Float32Array(newLength);
        for (let i = 0; i < newLength; i += 1) {
            const origin = i * ratio;
            const lowerIndex = Math.floor(origin);
            const upperIndex = Math.min(lowerIndex + 1, channel.length - 1);
            const weight = origin - lowerIndex;
            const lowerValue = channel[lowerIndex] ?? 0;
            const upperValue = channel[upperIndex] ?? lowerValue;
            resampled[i] = lowerValue + (upperValue - lowerValue) * weight;
        }
        return resampled;
    });
}

// Convert Web Audio float samples to the 16-bit PCM values LameJS needs.
function floatTo16BitPCM(floatBuffer) {
    const output = new Int16Array(floatBuffer.length);
    for (let i = 0; i < floatBuffer.length; i += 1) {
        const sample = Math.max(-1, Math.min(1, floatBuffer[i]));
        output[i] = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
    }
    return output;
}

// Run the trimmed samples through LameJS to get an MP3 blob.
export function encodeChannelsToMp3(trimmedChannels, sampleRate) {
    const channelCount = trimmedChannels.length === 1 ? 1 : 2;
    const mp3encoder = new lamejs.Mp3Encoder(channelCount, sampleRate, TARGET_BITRATE_KBPS);
    const samplesPerFrame = 1152;
    const leftPcm = floatTo16BitPCM(trimmedChannels[0]);
    const rightPcm = channelCount === 2 ? floatTo16BitPCM(trimmedChannels[1]) : null;
    const mp3Chunks = [];

    for (let i = 0; i < leftPcm.length; i += samplesPerFrame) {
        const leftChunk = leftPcm.subarray(i, i + samplesPerFrame);
        let mp3buf;
        if (channelCount === 2 && rightPcm) {
            const rightChunk = rightPcm.subarray(i, i + samplesPerFrame);
            mp3buf = mp3encoder.encodeBuffer(leftChunk, rightChunk);
        } else {
            mp3buf = mp3encoder.encodeBuffer(leftChunk);
        }

        if (mp3buf.length > 0) {
            mp3Chunks.push(mp3buf);
        }
    }

    const endBuffer = mp3encoder.flush();
    if (endBuffer.length > 0) {
        mp3Chunks.push(endBuffer);
    }

    return new Blob(mp3Chunks, { type: "audio/mpeg" });
}

function finalizePreviewMp3(channels, sampleRate, processOptions) {
    const processed = processPreviewChannels(channels, sampleRate, processOptions);
    const resampled = resampleChannels(processed.channels, sampleRate, TARGET_SAMPLE_RATE_HZ);
    const blob = encodeChannelsToMp3(resampled, TARGET_SAMPLE_RATE_HZ);
    return {
        blob,
        appliedFadeIn: processed.appliedFadeIn,
        appliedFadeOut: processed.appliedFadeOut,
        targetPeakDb: processed.targetPeakDb,
    };
}

// Public helper used by the modal to build the preview MP3 blob.
export async function generatePreviewMp3(file, startSeconds) {
    if (!(file instanceof Blob)) {
        throw new Error("Preview generation requires an audio file.");
    }

    const buffer = await decodeFileToAudioBuffer(file);
    if (!buffer || buffer.duration === 0) {
        throw new Error("Audio decoding failed.");
    }

    const { channels, sampleRate } = collectTrimmedChannels(buffer, startSeconds);
    if (!channels.length || !channels[0].length) {
        throw new Error("Selected preview range is empty.");
    }

    // Editor generation always applies fade-in + fade-out + -3 dB normalize.
    const result = finalizePreviewMp3(channels, sampleRate, { forceFadeIn: true });
    return result.blob;
}

/**
 * Reprocess a preview an importer brought, or an existing one (batch).
 * Detects missing fade-in, always applies fade-out, normalizes peak to -3 dB.
 */
export async function processExistingPreviewMp3(file) {
    if (!(file instanceof Blob)) {
        throw new Error("Preview processing requires an audio file.");
    }

    const buffer = await decodeFileToAudioBuffer(file);
    if (!buffer || buffer.duration === 0) {
        throw new Error("Audio decoding failed.");
    }

    const channels = extractChannelsFromBuffer(buffer);
    if (!channels.length || !channels[0].length) {
        throw new Error("Preview audio is empty.");
    }

    const result = finalizePreviewMp3(channels, buffer.sampleRate, { detectFadeIn: true });
    const outFile = new File([result.blob], "preview.mp3", { type: "audio/mpeg" });
    return {
        file: outFile,
        blob: result.blob,
        appliedFadeIn: result.appliedFadeIn,
        appliedFadeOut: result.appliedFadeOut,
        targetPeakDb: result.targetPeakDb,
    };
}

/**
 * Preview start on the project timeline: the first chorus from the section
 * markers, a second early so the fade-in does not eat the downbeat.
 * Null when the song has no chorus marked.
 *
 * @param {Array<{ notes?: Array<{ time?: number, section?: string }> }>} instruments
 * @returns {number|null}
 */
export function suggestPreviewStartSeconds(instruments) {
    // "Pre-Chorus" / "Post-Chorus" sit next to the chorus but are not it (isChorusSection).
    const isChorus = isChorusSection;
    let chorus = null;
    (instruments || []).forEach((instrument) => {
        (instrument?.notes || []).forEach((group) => {
            const time = Number(group?.time);
            if (isChorus(group?.section) && Number.isFinite(time)) {
                if (chorus === null || time < chorus) chorus = time;
            }
        });
    });
    return chorus === null ? null : Math.max(0, chorus - 1);
}

// Helper so the UI can display the fixed preview clip length.
export function getPreviewDurationSeconds() {
    return PREVIEW_DURATION_SECONDS;
}

export function getPreviewTargetPeakDb() {
    return TARGET_PEAK_DB;
}

export function getFadeDurationSeconds() {
    return FADE_DURATION_SECONDS;
}

// Interleave float channels into a 16-bit PCM WAV blob (plays in <audio>, decodes back fine). Also used by
// SongTrimService (a track cut at the new end).
export function encodeWav(left, right, sampleRate) {
    const frameCount = left.length;
    const bytesPerSample = 2;
    const channelCount = 2;
    const dataSize = frameCount * channelCount * bytesPerSample;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    const writeString = (offset, text) => {
        for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
    };
    writeString(0, "RIFF");
    view.setUint32(4, 36 + dataSize, true);
    writeString(8, "WAVE");
    writeString(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channelCount, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * channelCount * bytesPerSample, true);
    view.setUint16(32, channelCount * bytesPerSample, true);
    view.setUint16(34, 16, true);
    writeString(36, "data");
    view.setUint32(40, dataSize, true);

    let offset = 44;
    for (let i = 0; i < frameCount; i += 1) {
        for (const channel of [left, right]) {
            const sample = Math.max(-1, Math.min(1, channel[i]));
            view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true);
            offset += 2;
        }
    }

    return new Blob([buffer], { type: "audio/wav" });
}

/**
 * Decodes audio files to stereo float channels at one rate (a mono file gets the same channel twice), for edits
 * that rewrite whole tracks (AudioTrackEditService.moveAudioFragment).
 *
 * @param {Blob[]} files
 * @param {{ sampleRate?: number }} [options] the rate to decode at (default: the audio device's)
 * @returns {Promise<{ sampleRate: number, tracks: { left: Float32Array, right: Float32Array }[] }>}
 */
export async function decodeFilesToStereo(files, { sampleRate } = {}) {
    if (typeof window === "undefined") {
        throw new Error("Decoding is only available in the browser.");
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
        throw new Error("Web Audio API is not available.");
    }
    const audioContext = Number.isFinite(sampleRate) && sampleRate > 0 ? new AudioContextClass({ sampleRate }) : new AudioContextClass();
    try {
        const tracks = [];
        for (const file of files) {
            // decodeAudioData resamples to the context rate, so every track lines up.
            const decoded = await audioContext.decodeAudioData(await file.arrayBuffer());
            const left = decoded.getChannelData(0);
            const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : left;
            tracks.push({ left, right });
        }
        return { sampleRate: audioContext.sampleRate, tracks };
    } finally {
        await audioContext.close().catch(() => {});
    }
}

// Sum several project audio files (e.g. Demucs stems) back into one stereo track,
// so a preview can be cut from the whole song, or tracks merged into one (AudioTrackEditService).
// Files are decoded one at a time and added into a running mix to keep memory down.
// `sampleRate`: the rate to decode and write at (default: the audio device's).
export async function mixAudioFilesToWav(files, { sampleRate } = {}) {
    const sources = (files || []).filter((file) => file instanceof Blob);
    if (!sources.length) {
        throw new Error("No audio to mix.");
    }
    if (typeof window === "undefined") {
        throw new Error("Mixing is only available in the browser.");
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
        throw new Error("Web Audio API is not available.");
    }

    const audioContext = Number.isFinite(sampleRate) && sampleRate > 0 ? new AudioContextClass({ sampleRate }) : new AudioContextClass();
    let left = null;
    let right = null;

    try {
        for (const file of sources) {
            // decodeAudioData resamples to the context rate, so every stem lines up.
            const decoded = await audioContext.decodeAudioData(await file.arrayBuffer());
            if (!left || decoded.length > left.length) {
                const grownLeft = new Float32Array(decoded.length);
                const grownRight = new Float32Array(decoded.length);
                if (left) {
                    grownLeft.set(left);
                    grownRight.set(right);
                }
                left = grownLeft;
                right = grownRight;
            }

            const sourceLeft = decoded.getChannelData(0);
            const sourceRight = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : sourceLeft;
            for (let i = 0; i < decoded.length; i += 1) {
                left[i] += sourceLeft[i];
                right[i] += sourceRight[i];
            }
        }

        return encodeWav(left, right, audioContext.sampleRate);
    } finally {
        await audioContext.close().catch(() => {});
    }
}
