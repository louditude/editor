/**
 * The project's guitar parts for a guitar split (demucs_sidecar/guitar_parts.py). Pure: used by
 * the renderer (StemSplit.vue, EditAudio.vue) and tests.
 */
import { INSTRUMENT_TYPE } from '../constants/instrumentTypes.js';

/** Note fields the split reads (`part_events` in guitar_parts.py). */
const NOTE_FIELDS = ['time', 'duration', 'midi', 'fret', 'harmonic', 'bend', 'maxBend', 'slide', 'slideTarget'];

/**
 * Guitar parts that have notes: [{ index, name, notes }]. Notes are flattened out of their chords
 * and cut down to what the split reads.
 * @param {object[]} instruments projectStore instruments
 */
export function guitarPartsForSplit(instruments) {
  const parts = [];
  (instruments || []).forEach((instrument, index) => {
    if (instrument?.type !== INSTRUMENT_TYPE.GUITAR) return;
    const notes = [];
    for (const chord of instrument.notes || []) {
      for (const note of chord?.g || []) {
        if (!Number.isFinite(note?.time) || !Number.isFinite(note?.midi)) continue;
        notes.push(Object.fromEntries(NOTE_FIELDS.filter((k) => note[k] !== undefined).map((k) => [k, note[k]])));
      }
    }
    if (notes.length) parts.push({ index, name: instrument.name || `Guitar ${index + 1}`, notes });
  });
  return parts;
}

/** Guitar arrangements in a PSARC song's arrangement list ("Lead", "Rhythm", "Combo", "Bass" ...). */
export function guitarArrangementCount(arrangements) {
  return (arrangements || []).filter((name) => /lead|rhythm|combo/i.test(String(name)) && !/bass/i.test(String(name))).length;
}
