import { INSTRUMENT_TYPE } from './instrumentTypes.js'

/**
 * Audio track order of a split project (sidebar / manifest `audios`): the six stems of the
 * stem engine (demucs-sidecar), whichever model made them.
 */
export const STEM_AUDIO_ROLE_ORDER = Object.freeze(['Drums', 'Bass', 'Vocals', 'Guitar', 'Piano', 'Other'])

/** Stem engine output name per role (lowercase), same order as STEM_AUDIO_ROLE_ORDER. */
export const STEM_ENGINE_NAMES = Object.freeze(STEM_AUDIO_ROLE_ORDER.map((role) => role.toLowerCase()))

/** Indices aligned with STEM_AUDIO_ROLE_ORDER */
export const STEM_DRUMS = 0
export const STEM_BASS = 1
export const STEM_VOCALS = 2
export const STEM_GUITAR = 3
export const STEM_PIANO = 4
/** Everything else (strings, winds, pads, percussion): no part plays it. */
export const STEM_OTHER = 5

/**
 * Stems a song can say it does not have (owner, 2026-10-30): the model hears one instrument as another
 * (Feeling Good's fuzz bass comes out as Guitar). Their sound goes into a stem of STEM_MOVE_TARGETS.
 * Since 2026-12-06 (owner: "no drums? where does the sound go then") every stem but Other: unticking
 * Drums, Bass, Guitar and Piano keeps only Vocals + Other, a vocal extract. Other always stays.
 */
export const STEM_MOVE_SOURCES = Object.freeze(['Drums', 'Bass', 'Vocals', 'Guitar', 'Piano'])
export const STEM_MOVE_TARGETS = Object.freeze(['Drums', 'Bass', 'Vocals', 'Guitar', 'Piano', 'Other'])

/** Audio tracks a song may hold in the game (its stem mixer). */
export const MAX_GAME_AUDIO_TRACKS = 8
/** Guitar tracks of a guitar split at most (owner, 2026-10-23); more parts fold into the closest. */
export const MAX_GUITAR_TRACKS = 3

/**
 * How many guitar tracks a stem split with "Split guitars by part" may make: the mix track gives
 * way to five other stems plus the guitar tracks, within MAX_GAME_AUDIO_TRACKS.
 *
 * @param {number} audioCount audio tracks of the project before the split (the mix included)
 */
export function guitarTrackBudget(audioCount) {
  const others = Math.max(audioCount - 1, 0) + STEM_AUDIO_ROLE_ORDER.length - 1
  return Math.max(0, Math.min(MAX_GUITAR_TRACKS, MAX_GAME_AUDIO_TRACKS - others))
}

/**
 * Pick which stem audio backs an arrangement / instrument row: the game mutes it while the part is played.
 *
 * @param {{ arrangement?: string|null, instrumentType: number, trackName?: string }} ctx
 * @returns {number} Index into STEM_AUDIO_ROLE_ORDER (add the index of the first stem track when the project has other audio first)
 */
export function resolveStemAudioIndexForInstrument(ctx) {
  const trackName = String(ctx.trackName ?? '').toLowerCase()
  const arrangement = String(ctx.arrangement ?? '').toLowerCase()

  if (ctx.instrumentType === INSTRUMENT_TYPE.DRUMS || arrangement === 'drums' || trackName.includes('drum')) return STEM_DRUMS
  if (trackName.includes('vocal')) return STEM_VOCALS

  if (
    arrangement.startsWith('bass') ||
    ctx.instrumentType === INSTRUMENT_TYPE.BASS ||
    trackName.includes('bass')
  ) {
    return STEM_BASS
  }

  if (ctx.instrumentType === INSTRUMENT_TYPE.PIANO || /piano|keys|keyboard|organ|synth/.test(trackName)) return STEM_PIANO

  // Lead / rhythm / combo and any other string part.
  return STEM_GUITAR
}
