/**
 * Node side of the sheet render: alphaTab's `skia` engine through alphaSkia
 * (devDependencies `@coderline/alphaskia` + the platform package). Used by the
 * CLI tools (tools/sheet-render, the Songsterr import), never by the editor UI.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as at from '@coderline/alphatab';
import { renderSheetPages } from './sheetRender.js';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));

let alphaSkia = null;

/** Loads alphaSkia and the Bravura music font once. */
function ensureAlphaSkia() {
  if (alphaSkia) return alphaSkia;
  alphaSkia = require('@coderline/alphaskia');
  const fontPath = path.resolve(here, '../../../node_modules/@coderline/alphatab/dist/font/Bravura.otf');
  const font = fs.readFileSync(fontPath);
  at.Environment.enableAlphaSkia(font.buffer.slice(font.byteOffset, font.byteOffset + font.byteLength), alphaSkia);
  return alphaSkia;
}

/**
 * Renders the sheet pages of the given tracks as PNG bytes.
 *
 * @param {object} score - alphaTab score (its tracks' staff display is changed)
 * @param {number[]} trackIndexes
 * @param {number} instrumentType - 0 = Piano, 1 = Guitar, 2 = Bass
 * @returns {Promise<{ sheets: Array<{image: Uint8Array, width: number, height: number}>, boundsLookup: object }>}
 */
export async function renderSheetNode(score, trackIndexes, instrumentType) {
  const skia = ensureAlphaSkia();
  return renderSheetPages(score, trackIndexes, instrumentType, {
    engine: 'skia',
    async composePage(page, partials) {
      const canvas = new skia.AlphaSkiaCanvas();
      try {
        canvas.beginRender(page.width, page.height);
        for (const partial of partials) {
          canvas.drawImage(partial.renderResult, partial.x, partial.y - page.top, partial.width, partial.height);
        }
        const image = canvas.endRender();
        try {
          return new Uint8Array(image.toPng());
        } finally {
          image[Symbol.dispose]?.();
        }
      } finally {
        canvas[Symbol.dispose]?.();
      }
    },
  });
}
