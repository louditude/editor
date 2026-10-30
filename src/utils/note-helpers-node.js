/**
 * Note conversion helpers for Node.js.
 * Extracted from EditorService.js for use in Node.js environment.
 */

/**
 * Convert note string (e.g., "E4") to MIDI number.
 * @param {string} note - Note string like "E4", "A#3", etc.
 * @returns {number} MIDI note number
 */
export function noteToMidi(note) {
  const noteMapping = {
    "C": 0,
    "C#": 1,
    "D": 2,
    "D#": 3,
    "E": 4,
    "F": 5,
    "F#": 6,
    "G": 7,
    "G#": 8,
    "A": 9,
    "A#": 10,
    "B": 11,
  };
  const match = note.match(/^([A-G]#?)(\d+)$/);
  if (!match) {
    throw new Error(`Invalid note format: ${note}`);
  }

  const [, pitch, octave] = match;
  return noteMapping[pitch] + (parseInt(octave, 10) + 1) * 12;
}

/**
 * Standard guitar and bass tunings (from projectStore).
 */
export const allGuitarTunings = {
  EADGBE: [64, 59, 55, 50, 45, 40], // Guitar Standard (E2 to E4)
  DADGBE: [64, 59, 55, 50, 45, 38], // Guitar Drop D (D2 to E4)
  "Drop D": [64, 59, 55, 50, 45, 38], // Alias of DADGBE
  "Open G": [62, 59, 55, 50, 43, 38], // Open G (D2 to D4)
  "Open D": [62, 57, 54, 50, 45, 38], // Open D (D2 to D4)
  "Open C": [64, 60, 55, 50, 43, 36], // Open C (C2 to E4)
  "D Standard": [62, 57, 53, 48, 43, 38], // Whole Step Down (D2 to D4)
  "C Standard": [60, 55, 51, 46, 41, 36], // Two Steps Down (C2 to C4)
  "Half Step Down": [63, 58, 54, 49, 44, 39], // Half Step Down (Eb2 to Eb4)
  "Full Step Down": [62, 57, 53, 48, 43, 38]
};

export const allBassTunings = {
  EADG: [43, 38, 33, 28], // Bass Standard (E1 to G2)
  DADG: [43, 38, 33, 26], // Drop D Bass (D1 to G2)
  "Open A": [50, 45, 38, 33], // Open A Bass (A1 to A3)
  "Open D Bass": [43, 38, 33, 26], // Open D Bass (D1 to G2)
};
