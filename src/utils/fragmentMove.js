/**
 * Move a stretch of one audio track's sound into another track (owner 2026-12-06: "the stem split went wrong for a
 * few seconds, move that sound by hand"). Pure, on float channels, so it runs in tests without Web Audio:
 * src/services/AudioTrackEditService.js moveAudioFragment decodes and encodes around it.
 *
 * The moved share w(t) is 1 inside [start, end] and ramps linearly over FRAGMENT_FADE_SECONDS centred on each edge
 * (no click where the sound leaves one track and enters the other). The source keeps (1 - w) of its sound and the
 * target gets w of it on top of its own, so the two tracks still add up to the same sound at every sample.
 */

/** Length of each edge ramp, in seconds. */
export const FRAGMENT_FADE_SECONDS = 0.02;

/** Shortest fragment worth moving, in seconds (a click without a drag selects nothing). */
export const MIN_FRAGMENT_SECONDS = 0.05;

/**
 * The share of the sound that moves at time `t` (seconds).
 * @param {number} t
 * @param {number} start
 * @param {number} end
 * @param {number} fade
 */
export function fragmentWeight(t, start, end, fade = FRAGMENT_FADE_SECONDS) {
  const half = fade / 2;
  // The song's start has nothing before it to fade from.
  const rise = start <= 0 ? 1 : Math.min(1, Math.max(0, (t - (start - half)) / fade));
  const fall = Math.min(1, Math.max(0, (end + half - t) / fade));
  return Math.min(rise, fall);
}

/**
 * @typedef {{ left: Float32Array, right: Float32Array }} StereoChannels
 */

/**
 * Moves the fragment [start, end] of `source` into `target`. Neither input changes; the target grows to the source's
 * length when it is shorter and the fragment reaches past its end.
 *
 * @param {StereoChannels} source
 * @param {StereoChannels} target
 * @param {number} sampleRate both inputs' rate
 * @param {number} start seconds
 * @param {number} end seconds
 * @param {number} [fade] seconds
 * @returns {{ source: StereoChannels, target: StereoChannels, moved: number }} `moved`: samples with any share moved
 */
export function moveFragmentChannels(source, target, sampleRate, start, end, fade = FRAGMENT_FADE_SECONDS) {
  const length = source.left.length;
  const half = fade / 2;
  const first = Math.max(0, Math.floor((start - half) * sampleRate));
  const last = Math.min(length, Math.ceil((end + half) * sampleRate));
  const targetLength = Math.max(target.left.length, last);

  const out = {
    source: { left: new Float32Array(source.left), right: new Float32Array(source.right) },
    target: { left: new Float32Array(targetLength), right: new Float32Array(targetLength) },
    moved: 0,
  };
  out.target.left.set(target.left);
  out.target.right.set(target.right);

  for (let i = first; i < last; i += 1) {
    const w = fragmentWeight(i / sampleRate, start, end, fade);
    if (w <= 0) continue;
    const l = source.left[i] * w;
    const r = source.right[i] * w;
    out.source.left[i] -= l;
    out.source.right[i] -= r;
    out.target.left[i] += l;
    out.target.right[i] += r;
    out.moved += 1;
  }
  return out;
}
