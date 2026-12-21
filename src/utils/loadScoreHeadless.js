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
  return { score, settings, tickCache: tickLookupOf(score, settings) };
}

/** The tick lookup of a score made or changed in memory (a written-out one). */
export function tickLookupOf(score, settings = new at.Settings()) {
  const handler = new at.midi.AlphaSynthMidiFileHandler(new at.midi.MidiFile());
  const generator = new at.midi.MidiFileGenerator(score, settings, handler);
  generator.generate();
  return generator.tickLookup;
}
