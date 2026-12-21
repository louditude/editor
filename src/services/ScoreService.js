/**
 * ScoreService - main service for working with scores via AlphaTab
 * Uses ScoreLoaderService and ScoreDataExtractor
 */

import { ScoreLoaderService } from './ScoreLoaderService.js';
import { ScoreDataExtractor } from './ScoreDataExtractor.js';
import { listScoreLyricsSources, lyricsFromScoreTrack } from './LyricsService.js';
import { mergeNoteGroups } from '@/utils/mergeNoteGroups';
import { applyChosenHands, assignTrackHands, finalizeHands } from '@/services/pianoPart/hands';
import { projectStore } from '@/store/project';
import { renderSheetBrowser } from './sheet/sheetRenderBrowser.js';
import { buildSheetLayout } from './sheet/sheetLayout.js';
import { applySheetLyrics } from './sheet/sheetLyrics.js';
import { isStringInstrumentType } from '@/constants/instrumentTypes';
import { t } from '@/i18n/t';

export class ScoreService {
  constructor() {
    this.loader = new ScoreLoaderService();
    this.extractor = new ScoreDataExtractor();
  }

  /**
   * Load a score (all tracks, so tickCache covers every beat) and list its lyrics lines.
   * Follow with extractLoadedScoreLyrics, then loader.clear().
   * @param {ArrayBuffer|Blob} source
   */
  async loadScoreLyrics(source) {
    // Lyrics are kept by time, not by bar: their repeats are written out for a project's own score too.
    await this.loader.loadScore(source, [-1], { repeatsWrittenOut: true });
    const score = this.loader.getScore();
    if (!score || !this.loader.getApi()?.tickCache) {
      throw new Error(t('score.errors.unavailable'));
    }
    return listScoreLyricsSources(score);
  }

  /** Lyrics track (score timing) from the score loaded by loadScoreLyrics. */
  extractLoadedScoreLyrics(trackIndex, lineIndex, options = {}) {
    const score = this.loader.getScore();
    const tickCache = this.loader.getApi()?.tickCache;
    const track = score?.tracks?.[trackIndex];
    if (!track || !tickCache) {
      throw new Error(t('score.errors.trackNotFound', { n: trackIndex }));
    }
    return lyricsFromScoreTrack(track, score, tickCache, lineIndex,
      (tick, cache) => this.extractor.ticksToSeconds(tick, cache), options);
  }

  /**
   * Main method for computing data from a score
   * @param {string|ArrayBuffer} source - URL or ArrayBuffer of the score file
   * @param {number} trackID - track index (0-based)
   * @param {number} instrumentType - instrument type (1 = Guitar, 2 = Bass, 0 = Piano)
   * @returns {Promise<object>} notes, sheets, sheetLayout, scoreTracks, tuning, capo, measures, beats
   *   (`capo`: the staff's capo; alphaTab keeps the open strings in `tuning` and the capo in the notes' pitches)
   */
  async calculateData(source, trackID, instrumentType, options = {}) {
    const { useLoadedScore = false, sheetLyrics = null } = options;

    try {
      if (!useLoadedScore) {
        await this.loader.loadScore(source, [trackID]);
      } else if (!this.loader.getApi() || !this.loader.getScore()) {
        throw new Error(t('score.errors.notLoaded'));
      }

      const api = this.loader.getApi();
      const score = this.loader.getScore();
      const tickCache = api.tickCache;

      if (!score || !tickCache) {
        throw new Error(t('score.errors.unavailable'));
      }

      const scoreTracks = Array.isArray(score.tracks) ? score.tracks : [];

      // When AlphaTab loads a single selected track, it may end up at index 0.
      // In that case use the only loaded track as the target.
      const track = scoreTracks[trackID] || (scoreTracks.length === 1 ? scoreTracks[0] : null);
      if (!track) {
        throw new Error(t('score.errors.trackNotFound', { n: trackID }));
      }

      // Extract tuning first (needed to compute MIDI notes)
      let tuning = this.extractor.extractTuning(track);

      // Extract data
      let notes = this.extractor.extractNotes(track, score, tickCache, tuning, null);
      const measures = this.extractor.extractMeasures(score, tickCache);
      const beats = this.extractor.extractBeats(score, tickCache);

      // If tuning is not defined, try to detect it from the notes
      if (!tuning || tuning.length === 0) {
        tuning = this.detectTuning(notes, instrumentType);
        // Recompute MIDI notes with the correct tuning
        if (tuning && tuning.length > 0) {
          notes = this.fixMidiNotes(notes, tuning);
        }
      } else {
        // Fix MIDI notes using the extracted tuning
        notes = this.fixMidiNotes(notes, tuning);
      }
      finalizeHands(notes, instrumentType);

      // Sheet pages + sheet layout (only this track is drawn).
      // scoreTracks is recorded only when the whole score is loaded, so the index is the file's.
      const trackIndex = scoreTracks.indexOf(track);
      const sheet = await this.renderSheet(score, [trackIndex], instrumentType, tickCache, { lyrics: sheetLyrics });

      return {
        notes,
        sheets: sheet.sheets,
        sheetLayout: sheet.sheetLayout,
        scoreTracks: scoreTracks[trackID] === track ? [trackID] : [],
        tuning,
        capo: Number(track.staves?.[0]?.capo) || 0,
        measures,
        beats
      };
    } catch (error) {
      console.error('ScoreService.calculateData error:', error);
      throw error;
    } finally {
      // Don't clear the loader so it can be reused
    }
  }

  /**
   * Renders the sheet pages of score tracks (tablature for string instruments,
   * notation for piano: applySheetStaffDisplay) and their layout (`sheet{i}.json`,
   * matched to the groups by score time, docs/architecture/sheet-render.md).
   *
   * @param {object} score - alphaTab score
   * @param {number[]} trackIndexes - indices into score.tracks, in display order
   * @param {number} instrumentType - 0 = Piano, 1 = Guitar, 2 = Bass
   * @param {object} tickCache
   * @param {{ lyrics?: Array<object>|null }} [options] - `lyrics`: sheetLyricSyllables() of the song, drawn with
   *   the notes for the render only (sheet/sheetLyrics.js)
   * @returns {Promise<{sheets: Array<{image: Blob, width: number, height: number}>, sheetLayout: object}>}
   */
  async renderSheet(score, trackIndexes, instrumentType, tickCache, { lyrics = null } = {}) {
    const musicFontFamily = this.loader.getApi()?.settings?.display?.resources?.smuflFontFamilyName;
    const ticksToSeconds = (tick, cache) => this.extractor.ticksToSeconds(tick, cache);
    const lyricsOnSheet = applySheetLyrics(score, trackIndexes, instrumentType, lyrics, tickCache, ticksToSeconds);
    let rendered;
    try {
      rendered = await renderSheetBrowser(score, trackIndexes, instrumentType, musicFontFamily);
    } finally {
      lyricsOnSheet.restore();
    }
    const { sheets, boundsLookup } = rendered;
    const sheetLayout = buildSheetLayout(score, trackIndexes, tickCache, boundsLookup, ticksToSeconds);
    return { sheets, sheetLayout };
  }

  /**
   * Same result as calculateData, for a part written across several tracks —
   * e.g. a piano split into left-hand and right-hand tracks.
   *
   * The tracks are rendered together (one system, like a grand staff) and the
   * notes are merged into one timeline; sheet coordinates come from that shared
   * layout. Requires the score loaded with all tracks
   * (`loader.loadScore(bytes, [-1])`).
   *
   * @param {number[]} trackIDs - score track indices, in display order
   * @param {number} instrumentType - 0 = Piano, 1 = Guitar, 2 = Bass
   * @param {{ trackHands?: Array<string|null>, sheetLyrics?: Array<object>|null }} [options] - `trackHands`: the hand
   *   the author picked per track ("R" / "L" / null, same order as `trackIDs`; an importer's window); without it the
   *   hands come from the track names, else the tracks' pitch (assignTrackHands). `sheetLyrics`: drawn on the sheet
   *   (renderSheet)
   * @returns {Promise<object>} notes, sheets, sheetLayout, scoreTracks, tuning, capo, measures, beats
   */
  async calculateMergedData(trackIDs, instrumentType, { trackHands, sheetLyrics = null } = {}) {
    const api = this.loader.getApi();
    const score = this.loader.getScore();
    const tickCache = api?.tickCache;
    if (!api || !score || !tickCache) {
      throw new Error(t('score.errors.notLoaded'));
    }

    const tracks = trackIDs.map((trackID) => score.tracks?.[trackID]).filter(Boolean);
    if (tracks.length !== trackIDs.length) {
      throw new Error(t('score.errors.tracksNotFound', { list: trackIDs.join(', ') }));
    }

    const perTrack = tracks.map((track) => {
      const trackTuning = this.extractor.extractTuning(track);
      const trackNotes = this.extractor.extractNotes(track, score, tickCache, trackTuning, null);
      return trackTuning && trackTuning.length > 0
        ? this.fixMidiNotes(trackNotes, trackTuning)
        : trackNotes;
    });

    if (Array.isArray(trackHands)) applyChosenHands(perTrack, trackHands);
    else assignTrackHands(perTrack, tracks.map((track) => track.name));
    const notes = finalizeHands(mergeNoteGroups(perTrack), instrumentType);
    let tuning = this.extractor.extractTuning(tracks[0]);
    if (!tuning || tuning.length === 0) {
      tuning = this.detectTuning(notes, instrumentType);
    }

    const measures = this.extractor.extractMeasures(score, tickCache);
    const beats = this.extractor.extractBeats(score, tickCache);
    const sheet = await this.renderSheet(score, trackIDs, instrumentType, tickCache, { lyrics: sheetLyrics });

    return {
      notes,
      sheets: sheet.sheets,
      sheetLayout: sheet.sheetLayout,
      scoreTracks: trackIDs.slice(),
      tuning,
      capo: Number(tracks[0].staves?.[0]?.capo) || 0,
      measures,
      beats
    };
  }

  /**
   * Tuning presets for guitar / bass (HIGH string → LOW), as in the project store.
   * @param {number} instrumentType - 1 = Guitar, 2 = Bass
   * @returns {Record<string, number[]>|null}
   */
  getAvailableTunings(instrumentType) {
    if (instrumentType === 1) {
      return projectStore.allGuitarTunings;
    }
    if (instrumentType === 2) {
      return projectStore.allBassTunings;
    }
    return null;
  }

  /**
   * Detects tuning from notes
   * @param {Array} notes - array of notes
   * @param {number} instrumentType - instrument type (0 = Piano, 1 = Guitar, 2 = Bass)
   * @returns {Array} array of MIDI notes for the tuning (HIGH-to-LOW)
   */
  detectTuning(notes, instrumentType) {
    if (!notes || notes.length === 0) {
      return [];
    }

    // Piano and drums: no strings, no tuning to match
    if (!isStringInstrumentType(instrumentType)) {
      return [];
    }

    // Get the available tuning presets
    const allPresets = this.getAvailableTunings(instrumentType);
    if (!allPresets) {
      return [];
    }

    // Detect tuning from the lowest note of each string
    const result = {
      tuning: null,
      noteError: false
    };

    // Check each preset
    for (const [tuningName, tuningNotes] of Object.entries(allPresets)) {
      let isMatch = true;
      let hasNoteError = false;

      // Check each note group
      for (const group of notes) {
        for (const note of group.g) {
          if (!note.string || note.fret === undefined || note.midi === undefined) {
            continue;
          }

          const stringIndex = note.string - 1;
          if (stringIndex < 0 || stringIndex >= tuningNotes.length) {
            isMatch = false;
            break;
          }

          // Compute the expected note from tuning and fret
          const expectedNote = tuningNotes[stringIndex] + note.fret;

          // Check for an exact match or a possible +12 error
          if (note.midi !== expectedNote) {
            if (note.midi === expectedNote + 12) {
              hasNoteError = true; // Flag as a potential +12 error
            } else {
              isMatch = false;
              break;
            }
          }
        }

        if (!isMatch) break;
      }

      // If all groups match this tuning, return it
      if (isMatch) {
        result.tuning = tuningName;
        result.noteError = hasNoteError;
        
        // If there is a +12 error, fix the notes
        if (hasNoteError) {
          notes = this.fixNoteError(notes);
          // Re-check after the fix
          return this.detectTuning(notes, instrumentType);
        }
        
        // A copy: the preset table is shared, and the caller stores (and may edit) what it gets.
        return [...tuningNotes];
      }
    }

    // If no tuning matches, return an empty array
    return [];
  }

  /**
   * Fixes the +12 error in notes
   * @param {Array} notes - array of notes
   * @returns {Array} fixed notes
   */
  fixNoteError(notes) {
    return notes.map(group => {
      const fixedGroup = { ...group };
      fixedGroup.g = group.g.map(note => {
        const fixedNote = { ...note };
        // If the note is too high, lower it by 12 to fix the octave error
        if (fixedNote.midi > 127) return fixedNote; // MIDI range 0-127
        fixedNote.midi -= 12;
        return fixedNote;
      });
      return fixedGroup;
    });
  }


  /**
   * Fixes MIDI notes based on tuning
   * @param {Array} notes - array of notes
   * @param {Array} tuning - array of MIDI notes for the tuning (HIGH-to-LOW)
   * @returns {Array} fixed notes
   */
  fixMidiNotes(notes, tuning) {
    return notes.map(group => {
      const fixedGroup = { ...group };
      fixedGroup.g = group.g.map(note => {
        const fixedNote = { ...note };
        
        // If the MIDI note isn't computed (0), compute it from tuning and fret
        if (fixedNote.midi === 0 && fixedNote.string && fixedNote.fret !== undefined) {
          const stringIndex = fixedNote.string - 1;
          if (stringIndex >= 0 && stringIndex < tuning.length) {
            // tuning is stored HIGH-to-LOW, so invert the index
            const tuningIndex = tuning.length - 1 - stringIndex;
            fixedNote.midi = tuning[tuningIndex] + fixedNote.fret;
          }
        }
        
        return fixedNote;
      });
      return fixedGroup;
    });
  }

  /**
   * Releases resources
   */
  clear() {
    this.loader.clear();
  }
}

// Export a singleton for compatibility
export const scoreService = new ScoreService();
