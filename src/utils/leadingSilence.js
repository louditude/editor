/**
 * Find the timestamp where leading silence ends.
 * Uses peak amplitude scanning in short windows and requires
 * several consecutive windows above threshold to avoid false positives.
 * @param {AudioBuffer|{ sampleRate: number, length: number, numberOfChannels: number, getChannelData: (channel: number) => Float32Array }} audioBuffer
 * @returns {number} seconds
 */
export function detectLeadingSilenceEnd(audioBuffer, options = {}) {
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
