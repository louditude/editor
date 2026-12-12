/**
 * Tuning detection from MusicXML files.
 * Works in both browser and Node.js environments.
 * 
 * @example
 * const tuning = new Tuning();
 * const midiTuning = tuning.detect(musicXmlString, 'P1');
 * // Returns array of MIDI numbers, e.g., [40, 45, 50, 55, 59, 64] for standard guitar (E2 to E4)
 */

import { noteToMidi } from './note-helpers-node.js';
import { isBassTuning } from './scoreTracks.js';

const GUITAR_STANDARD_LOW = { 6: 40, 7: 35, 8: 30 };
const BASS_STANDARD_LOW = { 4: 28, 5: 23, 6: 23 };

export function musicXmlProgram(scorePart) {
  const value = Number(scorePart?.getElementsByTagName('midi-program')[0]?.textContent);
  return Number.isInteger(value) && value > 0 && value <= 128 ? value - 1 : null;
}

/** Apply a detected written-octave correction to the loaded tab before extracting pitches. */
export function applyMusicXmlTuning(track, lowToHigh) {
  if (!lowToHigh?.length) return;
  const sounding = [...lowToHigh].reverse();
  const staff = track?.staves.find((item) => item.tuning.length === sounding.length
    && item.tuning.every((midi, index) => midi - 12 === sounding[index]));
  if (staff) staff.stringTuning.tunings = sounding;
}

/**
 * Get DOMParser - works in browser and Node.js (with jsdom)
 */
function getDOMParser() {
  // Browser environment
  if (typeof DOMParser !== 'undefined') {
    return new DOMParser();
  }
  
  // Node.js environment - try to use jsdom if available
  if (typeof window !== 'undefined' && window.DOMParser) {
    return new window.DOMParser();
  }
  
  throw new Error('DOMParser not available. In Node.js, ensure jsdom is set up or use fast-xml-parser.');
}

/**
 * Extract XML from Guitar Pro comments (<?GP ... ?>)
 * @param {string} text - Text that may contain GP comments
 * @returns {string|null} Extracted XML or null
 */
function extractGPComment(text) {
  const gpMatch = text.match(/<\?GP\s*([\s\S]*?)\?>/);
  if (gpMatch) {
    return gpMatch[1].trim();
  }
  return null;
}

/**
 * Parse Guitar Pro comment XML and extract staff-tuning elements
 * @param {string} gpXml - XML content from GP comment
 * @returns {Array<{line: number, step: string, octave: number, alter: number}>} Array of tuning info
 */
function parseGPTuning(gpXml) {
  const tunings = [];
  const parser = getDOMParser();
  
  try {
    // Wrap in root element if needed
    const wrappedXml = gpXml.includes('<root>') ? gpXml : `<root>${gpXml}</root>`;
    const doc = parser.parseFromString(wrappedXml, 'text/xml');
    
    const staffTunings = doc.getElementsByTagName('staff-tuning');
    for (let i = 0; i < staffTunings.length; i++) {
      const st = staffTunings[i];
      const line = parseInt(st.getAttribute('line') || '0', 10);
      const stepEl = st.getElementsByTagName('tuning-step')[0];
      const octaveEl = st.getElementsByTagName('tuning-octave')[0];
      
      if (stepEl && octaveEl) {
        const step = stepEl.textContent.trim();
        const octave = parseInt(octaveEl.textContent.trim(), 10);
        if (step && !isNaN(octave)) {
          const alter = Number(st.getElementsByTagName('tuning-alter')[0]?.textContent || 0);
          tunings.push({ line, step, octave, alter });
        }
      }
    }
  } catch (err) {
    console.warn('Failed to parse GP comment XML:', err);
  }
  
  return tunings;
}

export class Tuning {
  /**
   * Detect tuning from MusicXML file for a specific track/part.
   * When MusicXML was exported with capo, staff-tuning is "sounding" (base + capo).
   * Pass options.capo to get base tuning for display (e.g. "EADGBE + capo 3").
   *
   * @param {string} musicXmlString - MusicXML content as string
   * @param {string} trackID - Part ID (e.g., 'P1', 'P2', 'P3')
   * @param {{ capo?: number }} [options] - Optional. capo: if > 0, subtract from each string to return base tuning.
   * @returns {Array<number>} Array of MIDI note numbers (lowest to highest). With capo option, returns base tuning.
   * @throws {Error} If trackID not found or tuning cannot be detected
   */
  detect(musicXmlString, trackID, options = {}) {
    if (!musicXmlString || !trackID) {
      throw new Error('musicXmlString and trackID are required');
    }

    const parser = getDOMParser();
    let doc;
    
    try {
      doc = parser.parseFromString(musicXmlString, 'text/xml');
      
      // Check for parsing errors
      const parserError = doc.querySelector('parsererror');
      if (parserError) {
        throw new Error(`XML parsing error: ${parserError.textContent}`);
      }
    } catch (err) {
      throw new Error(`Failed to parse MusicXML: ${err.message}`);
    }

    // Find the part by ID
    const parts = doc.getElementsByTagName('part');
    let partElement = null;
    
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].getAttribute('id') === trackID) {
        partElement = parts[i];
        break;
      }
    }
    
    if (!partElement) {
      throw new Error(`Part with ID "${trackID}" not found`);
    }

    // Find staff-details elements
    const staffDetailsList = partElement.getElementsByTagName('staff-details');
    let tuning = null;

    // Try each staff-details element
    for (let i = 0; i < staffDetailsList.length; i++) {
      const staffDetails = staffDetailsList[i];
      
      // First, try to extract from Guitar Pro comments
      const staffDetailsText = staffDetails.textContent || '';
      const gpXml = extractGPComment(staffDetailsText);
      
      if (gpXml) {
        const gpTunings = parseGPTuning(gpXml);
        if (gpTunings.length > 0) {
          tuning = gpTunings;
          break;
        }
      }
      
      // Otherwise, try standard MusicXML staff-tuning elements
      const staffTunings = staffDetails.getElementsByTagName('staff-tuning');
      
      if (staffTunings.length > 0) {
        const tunings = [];
        
        for (let j = 0; j < staffTunings.length; j++) {
          const st = staffTunings[j];
          const line = parseInt(st.getAttribute('line') || '0', 10);
          const stepEl = st.getElementsByTagName('tuning-step')[0];
          const octaveEl = st.getElementsByTagName('tuning-octave')[0];
          const alterEl = st.getElementsByTagName('tuning-alter')[0];
          
          if (stepEl && octaveEl) {
            const step = stepEl.textContent.trim();
            const octave = parseInt(octaveEl.textContent.trim(), 10);
            const alter = alterEl ? parseFloat(alterEl.textContent.trim()) : 0;
            
            if (step && !isNaN(octave)) {
              tunings.push({ line, step, octave, alter });
            }
          }
        }
        
        if (tunings.length > 0) {
          tuning = tunings;
          break;
        }
      }
    }

    if (!tuning || tuning.length === 0) {
      throw new Error(`No tuning found for part "${trackID}"`);
    }

    const scorePart = Array.from(doc.getElementsByTagName('score-part'))
      .find(part => part.getAttribute('id') === trackID);
    // Line 1 is the bottom tab line. Keep string order for reentrant tunings as well.
    let midiTuning = tuning.sort((a, b) => a.line - b.line)
      .map(({ step, octave, alter = 0 }) => noteToMidi(`${step}${octave}`) + (alter || 0));
    const isBass = isBassTuning(midiTuning, musicXmlProgram(scorePart));
    const standardLow = (isBass ? BASS_STANDARD_LOW : GUITAR_STANDARD_LOW)[midiTuning.length];
    if (midiTuning[0] >= standardLow + 12) {
      midiTuning = midiTuning.map(m => m - 12);
    }

    const capo = options.capo != null ? Number(options.capo) : 0;
    if (capo > 0) {
      midiTuning = midiTuning.map(m => Math.max(0, m - capo));
    }

    return midiTuning;
  }

  /**
   * Detect tuning and return as note names (e.g., ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'])
   * 
   * @param {string} musicXmlString - MusicXML content as string
   * @param {string} trackID - Part ID (e.g., 'P1', 'P2', 'P3')
   * @returns {Array<string>} Array of note names
   */
  detectAsNotes(musicXmlString, trackID) {
    const midiTuning = this.detect(musicXmlString, trackID);
    
    // Convert MIDI back to note names (simplified, assumes standard tuning range)
    const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    
    return midiTuning.map(midi => {
      const octave = Math.floor(midi / 12) - 1;
      const note = noteNames[midi % 12];
      return `${note}${octave}`;
    });
  }
}
