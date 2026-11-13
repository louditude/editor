/**
 * The project's parts for a split by their notes (demucs_sidecar/guitar_parts.py): the guitar split after a stem
 * split, and Split by notes on any audio track. Pure: used by the renderer (StemSplit.vue, SplitByNotes.vue, App.vue)
 * and tests.
 */
import { INSTRUMENT_TYPE } from '../constants/instrumentTypes.js';

/** Note fields the split reads (`part_events` in guitar_parts.py). */
const NOTE_FIELDS = ['time', 'duration', 'midi', 'fret', 'harmonic', 'bend', 'maxBend', 'slide', 'slideTarget'];

/**
 * Keys read pitch and time only: a keys part taken from a tab (Songsterr writes synths on strings) still carries
 * frets, and a "harmonic" or "slide" there would move the comb the split looks for.
 */
const KEYS_NOTE_FIELDS = ['time', 'duration', 'midi'];

/** Parts with pitched notes; drum hits are kit pieces, not pitches. */
export const NOTE_SPLIT_TYPES = Object.freeze([INSTRUMENT_TYPE.GUITAR, INSTRUMENT_TYPE.BASS, INSTRUMENT_TYPE.PIANO]);

/**
 * Parts of the given types that have notes: [{ index, name, type, notes }]. Notes are flattened out of their chords
 * and cut down to what the split reads.
 * @param {object[]} instruments projectStore instruments
 * @param {number[]} [types] INSTRUMENT_TYPE values (default: guitar, bass and keys)
 * @param {string} [fallbackName] the name of a part without one, before its number
 */
export function partsForSplit(instruments, types = NOTE_SPLIT_TYPES, fallbackName = 'Part') {
  const parts = [];
  (instruments || []).forEach((instrument, index) => {
    if (!types.includes(instrument?.type)) return;
    const fields = instrument.type === INSTRUMENT_TYPE.PIANO ? KEYS_NOTE_FIELDS : NOTE_FIELDS;
    const notes = [];
    for (const chord of instrument.notes || []) {
      for (const note of chord?.g || []) {
        if (!Number.isFinite(note?.time) || !Number.isFinite(note?.midi)) continue;
        notes.push(Object.fromEntries(fields.filter((k) => note[k] !== undefined).map((k) => [k, note[k]])));
      }
    }
    if (notes.length) parts.push({ index, name: instrument.name || `${fallbackName} ${index + 1}`, type: instrument.type, notes });
  });
  return parts;
}

/** Guitar parts that have notes: [{ index, name, type, notes }] (the guitar split after a stem split). */
export function guitarPartsForSplit(instruments) {
  return partsForSplit(instruments, [INSTRUMENT_TYPE.GUITAR], 'Guitar');
}

/** Guitar arrangements in a PSARC song's arrangement list ("Lead", "Rhythm", "Combo", "Bass" ...). */
export function guitarArrangementCount(arrangements) {
  return (arrangements || []).filter((name) => /lead|rhythm|combo/i.test(String(name)) && !/bass/i.test(String(name))).length;
}
