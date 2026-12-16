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

/**
 * Part colour per type: the game's instrument colours. A copy of `FMusicThemeInstrumentColors` and
 * `FMusicThemePalette` (`Source/Louditude/Public/UI/MusicUI/MusicUITheme.h` in the game repo); change both together.
 */
const INSTRUMENT_COLOR = Object.freeze({
  [INSTRUMENT_TYPE.PIANO]: '#820082',
  [INSTRUMENT_TYPE.GUITAR]: '#fd6f00',
  [INSTRUMENT_TYPE.BASS]: '#10a5b5',
  [INSTRUMENT_TYPE.DRUMS]: '#cf0031',
});

/** The game's colour for an instrument type not set (`Instruments.Unknown`). */
const UNKNOWN_INSTRUMENT_COLOR = '#717171';

/** The colour of a part of this type, as `#rrggbb`. */
export function instrumentColor(type) {
  return INSTRUMENT_COLOR[type] || UNKNOWN_INSTRUMENT_COLOR;
}

/** Types whose parts have strings, a tuning and a tone preset chain. */
export function isStringInstrumentType(type) {
  return type === INSTRUMENT_TYPE.GUITAR || type === INSTRUMENT_TYPE.BASS;
}

/**
 * Types the game levels to the song: their sound comes through an audio input with the game's effect chain, so
 * the part's `loudnessCurve` and `loudnessAdjust` mean something. Keys (a MIDI synth) and drums (a microphone with
 * no monitor, or a MIDI kit) never reach the game's leveling (`SessionAllowsLoudnessAutoLevel`), so their parts
 * carry neither.
 */
export function isLeveledInstrumentType(type) {
  return isStringInstrumentType(type);
}

/** The count to show beside an extended guitar or bass part. */
export function extendedStringCount(type, tuning) {
  const count = tuning?.length ?? 0;
  if (type === INSTRUMENT_TYPE.GUITAR && count > 6) return count;
  if (type === INSTRUMENT_TYPE.BASS && count > 4) return count;
  return 0;
}
