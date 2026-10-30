/**
 * Manifest `instruments[].type` codes (formats/sngzip.md). The game maps them to its
 * own `EInstrumentType` in `FSongDataParser` (integration/game-contract.md).
 */
export const INSTRUMENT_TYPE = Object.freeze({
  PIANO: 0,
  GUITAR: 1,
  BASS: 2,
  DRUMS: 4,
});

/** Default arrangement name per type. */
export const INSTRUMENT_TYPE_NAME = Object.freeze({
  [INSTRUMENT_TYPE.PIANO]: 'Piano',
  [INSTRUMENT_TYPE.GUITAR]: 'Guitar',
  [INSTRUMENT_TYPE.BASS]: 'Bass',
  [INSTRUMENT_TYPE.DRUMS]: 'Drums',
});

/** Types whose parts have strings, a tuning and a tone preset chain. */
export function isStringInstrumentType(type) {
  return type === INSTRUMENT_TYPE.GUITAR || type === INSTRUMENT_TYPE.BASS;
}
