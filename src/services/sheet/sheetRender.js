/**
 * Sheet rendering shared by the editor (browser, alphaTab `html5` engine) and the
 * Node (alphaTab `skia` engine through alphaSkia).
 *
 * The score is laid out by alphaTab's ScoreRenderer at SHEET_SCALE, so one layout
 * unit is one PNG pixel. Every partial render result (roughly one system each) is
 * drawn onto the pages at its own layout position, and the pages cover the layout
 * top to bottom without gaps: a coordinate from the bounds lookup is a pixel on
 * the pages stacked in order (sheetLayout.js turns it into `sheet{i}.json`).
 * No DOM capture, no device-pixel-ratio guessing.
 *
 * Ink is white on a transparent background; the game tints it with its theme
 * (ink / paper colours) and the editor shows it inverted.
 *
 * Engine-specific drawing is injected (`composer`), see sheetRenderBrowser.js and
 * sheetRenderNode.js.
 */
import * as at from '@coderline/alphatab';
import { INSTRUMENT_TYPE } from '../../constants/instrumentTypes.js';
import { isPercussionTrack } from '../drums/drumHits.js';
import { sheetTrackOrder } from './sheetLayout.js';

/** Page width in layout units at scale 1 (the editor's display width). */
export const SHEET_LAYOUT_WIDTH = 1024;
/** Layout scale: PNG pixels per layout unit at scale 1. */
export const SHEET_SCALE = 1.5;
/** Maximum height of one sheet PNG; pages are cut between partials. */
export const SHEET_MAX_PAGE_HEIGHT = 2048;

/**
 * Tablature for string instruments, standard notation for piano (plus a bass
 * clef for a low keyboard part that never chose a clef), the percussion staff
 * for drums (alphaTab draws a percussion track's standard notation as one).
 *
 * @param {object} track - alphaTab track
 * @param {number} instrumentType - 0 = Piano, 1 = Guitar, 2 = Bass, 4 = Drums
 */
export function applySheetStaffDisplay(track, instrumentType) {
  const isDrums = instrumentType === INSTRUMENT_TYPE.DRUMS || isPercussionTrack(track);
  const isPiano = instrumentType === INSTRUMENT_TYPE.PIANO && !isDrums;
  (track?.staves || []).forEach((staff) => {
    if (!staff) return;
    staff.showTablature = !isPiano && !isDrums;
    staff.showStandardNotation = isPiano || isDrums;
    if (isPiano) {
      applyLowRegisterClef(staff);
    }
    if (isDrums) {
      // The percussion clef; imported drum tracks often carry the default treble clef.
      (staff.bars || []).forEach((bar) => {
        bar.clef = at.model.Clef.Neutral;
      });
    }
  });
}

/**
 * Bass clef for a keyboard staff that sits mostly below middle C and still
 * carries the default treble clef everywhere (i.e. the file never chose one).
 *
 * @param {object} staff - alphaTab staff
 */
export function applyLowRegisterClef(staff) {
  const bars = Array.isArray(staff?.bars) ? staff.bars : [];
  if (!bars.length || bars.some((bar) => bar.clef !== at.model.Clef.G2)) {
    return;
  }

  const pitches = [];
  bars.forEach((bar) => {
    (bar.voices || []).forEach((voice) => {
      (voice.beats || []).forEach((beat) => {
        (beat.notes || []).forEach((note) => {
          const pitch = Number(note.realValue);
          if (Number.isFinite(pitch)) pitches.push(pitch);
        });
      });
    });
  });
  if (!pitches.length) return;

  pitches.sort((a, b) => a - b);
  const MIDDLE_C = 60;
  if (pitches[Math.floor(pitches.length / 2)] < MIDDLE_C) {
    bars.forEach((bar) => {
      bar.clef = at.model.Clef.F4;
    });
  }
}

let chordRowSeparated = false;

/**
 * Chord names (src/services/chords) get a row of their own above the staff. alphaTab lets them share a
 * row with the section marker, which draws a chord on a section's first beat over "[Chorus] Chorus".
 * Patches the shared default renderer of alphaTab once (every render of the editor: sheets, previews).
 */
export function keepChordNamesOnOwnRow() {
  if (chordRowSeparated) return;
  chordRowSeparated = true;
  for (const factory of at.Environment.defaultRenderers || []) {
    for (const band of factory.effectBands || []) {
      if (band?.effect?.notationElement === at.NotationElement.EffectChordNames) {
        Object.defineProperty(band.effect, 'canShareBand', { get: () => false, configurable: true });
      }
    }
  }
}

/**
 * alphaTab settings for a sheet render.
 *
 * @param {'html5'|'skia'} engine
 * @param {string} [musicFontFamily] - CSS family of the SMuFL font. Needed by `html5`:
 *   alphaTab sets it only on an AlphaTabApi's own settings when it registers the web font,
 *   and a fresh Settings has none (Html5Canvas then fails on `new Font(undefined)`).
 *   `skia` uses its own default music font when it is left out.
 * @returns {object} alphaTab Settings
 */
export function createSheetSettings(engine, musicFontFamily) {
  const settings = new at.Settings();
  settings.core.engine = engine;
  if (musicFontFamily) {
    settings.display.resources.smuflFontFamilyName = musicFontFamily;
  }
  settings.core.enableLazyLoading = false;
  settings.core.useWorkers = false;
  settings.core.includeNoteBounds = true;
  settings.display.scale = SHEET_SCALE;
  settings.display.layoutMode = at.LayoutMode.Page;
  settings.display.barsPerRow = -1;
  settings.display.stretchForce = 1.0;
  settings.notation.elements.set(at.NotationElement.ScoreTitle, true);
  settings.notation.elements.set(at.NotationElement.ScoreSubTitle, true);
  settings.notation.elements.set(at.NotationElement.ScoreArtist, true);
  settings.notation.elements.set(at.NotationElement.ScoreAlbum, true);

  const ink = new at.model.Color(255, 255, 255, 255);
  const res = settings.display.resources;
  res.staffLineColor = ink;
  res.barSeparatorColor = ink;
  res.barNumberColor = ink;
  res.mainGlyphColor = ink;
  // alphaTab draws voice 2 and up in this colour. Every note on the sheet is played, so every voice gets the full ink:
  // a dimmed voice read as notes to leave out (a Guitar Pro piano with its whole left hand in voice 2 came out grey).
  res.secondaryGlyphColor = ink;
  res.scoreInfoColor = ink;
  return settings;
}

/**
 * Renders the given tracks of a score.
 *
 * The staff display of the tracks is changed in place (applySheetStaffDisplay).
 *
 * @param {object} score - alphaTab score
 * @param {number[]} trackIndexes - score track indices (a piano part: put in staff order, sheetTrackOrder)
 * @param {number} instrumentType
 * @param {'html5'|'skia'} engine
 * @param {string} [musicFontFamily] - see createSheetSettings
 * @returns {{ partials: Array<{x:number,y:number,width:number,height:number,renderResult:any}>,
 *            totalWidth: number, totalHeight: number, boundsLookup: object }}
 */
export function renderSheetPartials(score, trackIndexes, instrumentType, engine, musicFontFamily) {
  trackIndexes.forEach((index) => applySheetStaffDisplay(score.tracks[index], instrumentType));
  keepChordNamesOnOwnRow();

  const settings = createSheetSettings(engine, musicFontFamily);
  const renderer = new at.rendering.ScoreRenderer(settings);
  renderer.width = Math.round(SHEET_LAYOUT_WIDTH * SHEET_SCALE);

  const partials = [];
  let totalWidth = 0;
  let totalHeight = 0;
  let error = null;
  renderer.partialRenderFinished.on((args) => partials.push(args));
  renderer.renderFinished.on((args) => {
    totalWidth = args.totalWidth;
    totalHeight = args.totalHeight;
  });
  renderer.error.on((e) => {
    error = e;
  });
  // Rendering is synchronous without workers and lazy loading.
  renderer.renderScore(score, sheetTrackOrder(score, trackIndexes, instrumentType));
  if (error) {
    throw error;
  }

  return {
    partials: partials.filter((p) => p.renderResult && p.width > 0 && p.height > 0),
    totalWidth: Math.ceil(totalWidth),
    totalHeight: Math.ceil(totalHeight),
    boundsLookup: renderer.boundsLookup,
  };
}

/**
 * Cuts the layout into pages of at most SHEET_MAX_PAGE_HEIGHT, only between
 * partials (a partial taller than the limit gets a page of its own). Pages are
 * contiguous and start at 0, so layout Y = Y on the stacked pages.
 *
 * @param {Array<{y:number,height:number}>} partials
 * @param {number} totalHeight
 * @returns {Array<{top:number,height:number}>}
 */
export function planSheetPages(partials, totalHeight) {
  const sorted = partials.slice().sort((a, b) => a.y - b.y);
  const pages = [];
  let pageTop = 0;
  for (const partial of sorted) {
    const bottom = Math.ceil(partial.y + partial.height);
    if (bottom - pageTop > SHEET_MAX_PAGE_HEIGHT && partial.y > pageTop) {
      const cut = Math.floor(partial.y);
      pages.push({ top: pageTop, height: cut - pageTop });
      pageTop = cut;
    }
  }
  const end = Math.max(totalHeight, ...sorted.map((p) => Math.ceil(p.y + p.height)), pageTop + 1);
  pages.push({ top: pageTop, height: end - pageTop });
  return pages.filter((page) => page.height > 0);
}

/**
 * Renders the sheet pages.
 *
 * @param {object} score
 * @param {number[]} trackIndexes
 * @param {number} instrumentType
 * @param {{ engine: 'html5'|'skia', musicFontFamily?: string, composePage: (page: {top:number,height:number,width:number}, partials: Array) => Promise<any> }} composer
 *   composePage draws the partials overlapping the page (at `partial.y - page.top`)
 *   and returns the encoded PNG (Blob in the browser, Uint8Array in Node).
 * @returns {Promise<{ sheets: Array<{image:any,width:number,height:number}>, boundsLookup: object }>}
 */
export async function renderSheetPages(score, trackIndexes, instrumentType, composer) {
  const { partials, totalWidth, totalHeight, boundsLookup } =
    renderSheetPartials(score, trackIndexes, instrumentType, composer.engine, composer.musicFontFamily);
  const width = Math.max(1, totalWidth || Math.round(SHEET_LAYOUT_WIDTH * SHEET_SCALE));

  const sheets = [];
  for (const page of planSheetPages(partials, totalHeight)) {
    const inPage = partials.filter((p) => p.y < page.top + page.height && p.y + p.height > page.top);
    const image = await composer.composePage({ ...page, width }, inPage);
    sheets.push({ image, width, height: page.height });
  }
  return { sheets, boundsLookup };
}
