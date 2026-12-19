import * as at from '@coderline/alphatab';

/**
 * Loads GP bytes the headless way (no DOM): ScoreLoader for the model,
 * MidiFileGenerator for the tick lookup ScoreDataExtractor needs.
 *
 * @param {Uint8Array} gpBytes
 */
export function loadScoreHeadless(gpBytes) {
  const settings = new at.Settings();
  const score = at.importer.ScoreLoader.loadScoreFromBytes(gpBytes, settings);

  const midiFile = new at.midi.MidiFile();
  const handler = new at.midi.AlphaSynthMidiFileHandler(midiFile);
  const generator = new at.midi.MidiFileGenerator(score, settings, handler);
  generator.generate();

  return { score, settings, tickCache: generator.tickLookup };
}
