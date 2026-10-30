/**
 * Browser side of the sheet render (editor import): alphaTab's `html5` engine,
 * partial canvases composed onto page canvases, PNG blobs.
 *
 * The music font comes from the editor's AlphaTabApi (ScoreLoaderService), which
 * registers its `@font-face` when the score is loaded (alphaTab names the first
 * one `alphaTab`). The loader recreates the API for every score, and destroying
 * the old one removes that `@font-face`, so the browser loads the font again in
 * the background; canvas text does not wait for it. The render waits for the font
 * first, otherwise the SMuFL glyphs (private-use code points) come out as boxes.
 */
import { renderSheetPages } from './sheetRender.js';
import { t } from '@/i18n/t';

/** SMuFL G clef: any music glyph makes the browser load the font. */
const MUSIC_FONT_PROBE = '';

/**
 * Waits until the music font can draw on a canvas.
 *
 * @param {string} family - CSS family of the SMuFL web font
 */
async function waitForMusicFont(family) {
  if (typeof document === 'undefined' || !document.fonts) return;
  const spec = `32px '${family}'`;
  const faces = await document.fonts.load(spec, MUSIC_FONT_PROBE);
  if (!faces.length || !document.fonts.check(spec, MUSIC_FONT_PROBE)) {
    // Reaches the screen through the part import's error message.
    throw new Error(t('sheet.errors.fontNotLoaded', { family }));
  }
}

/**
 * @param {object} score - alphaTab score (its tracks' staff display is changed)
 * @param {number[]} trackIndexes
 * @param {number} instrumentType - 0 = Piano, 1 = Guitar, 2 = Bass
 * @param {string} [musicFontFamily] - the AlphaTabApi's `display.resources.smuflFontFamilyName`
 * @returns {Promise<{ sheets: Array<{image: Blob, width: number, height: number}>, boundsLookup: object }>}
 */
export async function renderSheetBrowser(score, trackIndexes, instrumentType, musicFontFamily) {
  const family = musicFontFamily || 'alphaTab';
  await waitForMusicFont(family);
  return renderSheetPages(score, trackIndexes, instrumentType, {
    engine: 'html5',
    musicFontFamily: family,
    composePage(page, partials) {
      const canvas = document.createElement('canvas');
      canvas.width = page.width;
      canvas.height = page.height;
      const context = canvas.getContext('2d');
      for (const partial of partials) {
        // The partial canvas is device-pixel sized; draw it at its layout size.
        context.drawImage(partial.renderResult, partial.x, partial.y - page.top, partial.width, partial.height);
      }
      // All ink is white (createSheetSettings), but alphaTab's Html5Canvas draws most of
      // it black: every partial gets a fresh canvas (black fill) while the cached colour
      // stays, so setting the same colour again is skipped. Repaint the ink white, keep alpha.
      context.globalCompositeOperation = 'source-in';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, page.width, page.height);
      return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(t('sheet.errors.pageEncoding')))), 'image/png');
      });
    },
  });
}
