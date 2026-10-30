/**
 * Shared drawing helpers of the track lanes (docs/architecture/ui-theme.md § Track lanes): every lane draws
 * the same time window as the waveform on screen (`start` … `end`, seconds).
 */

/**
 * Sizes `canvas` to its CSS box at the device pixel ratio and returns a context in CSS pixels, or null
 * while the lane has no size (hidden, not laid out yet).
 * @param {HTMLCanvasElement} canvas
 */
export function prepareLaneCanvas(canvas) {
  if (!canvas) return null;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return null;
  const ratio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

/** True when the window is drawable. */
export function hasWindow(start, end) {
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}

/**
 * Redraws `draw` when the canvas changes size (one frame later at most). Returns the cleanup.
 * @param {HTMLCanvasElement} canvas
 * @param {() => void} draw
 */
export function observeLaneSize(canvas, draw) {
  if (!canvas || typeof ResizeObserver === "undefined") return () => {};
  let frame = 0;
  const observer = new ResizeObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  });
  observer.observe(canvas);
  return () => {
    if (frame) cancelAnimationFrame(frame);
    observer.disconnect();
  };
}
