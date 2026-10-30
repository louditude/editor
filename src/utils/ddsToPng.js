/**
 * Convert DDS (DXT) cover art to PNG data URL at the project cover size (COVER_SIZE, 512x512).
 * Uses parse-dds for header and decode-dxt for DXT1/DXT3/DXT5.
 */

import parseDds from 'parse-dds';
import decodeDxt from 'decode-dxt';
import { COVER_SIZE } from '@/constants/project';

/**
 * Convert DDS buffer to PNG data URL resized to COVER_SIZE x COVER_SIZE.
 * @param {Uint8Array|ArrayBuffer} ddsBuffer - Raw DDS file bytes
 * @param {number} [maxWidth=COVER_SIZE] - Target width
 * @param {number} [maxHeight=COVER_SIZE] - Target height
 * @returns {Promise<string>} data:image/png;base64,...
 */
export async function ddsToPngDataUrl(ddsBuffer, maxWidth = COVER_SIZE, maxHeight = COVER_SIZE) {
  const arrayBuffer = ddsBuffer instanceof ArrayBuffer
    ? ddsBuffer
    : ddsBuffer.buffer.slice(ddsBuffer.byteOffset, ddsBuffer.byteOffset + ddsBuffer.byteLength);

  let dds;
  try {
    dds = parseDds(arrayBuffer);
  } catch (e) {
    throw new Error(`Invalid DDS: ${e.message}`);
  }

  const format = dds.format;
  if (format !== 'dxt1' && format !== 'dxt3' && format !== 'dxt5') {
    throw new Error(`Unsupported DDS format: ${format}`);
  }

  const image = dds.images[0];
  if (!image) {
    throw new Error('DDS has no mip level');
  }

  const [width, height] = image.shape;
  const dataView = new DataView(arrayBuffer, image.offset, image.length);
  const rgba = decodeDxt(dataView, width, height, format);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D not available');
  }

  const imageData = ctx.createImageData(width, height);
  imageData.data.set(rgba);
  ctx.putImageData(imageData, 0, 0);

  if (width !== maxWidth || height !== maxHeight) {
    const out = document.createElement('canvas');
    out.width = maxWidth;
    out.height = maxHeight;
    const outCtx = out.getContext('2d');
    if (!outCtx) {
      throw new Error('Canvas 2D not available');
    }
    outCtx.imageSmoothingEnabled = false;
    outCtx.drawImage(canvas, 0, 0, width, height, 0, 0, maxWidth, maxHeight);
    return out.toDataURL('image/png');
  }

  return canvas.toDataURL('image/png');
}
