/**
 * Guitar score track -> piano score track (two hands), on the alphaTab model.
 *
 * Plain ESM, no store and no DOM: the editor (PianoPartService) and Node tests use it.
 * The new track copies the guitar's rhythm beat for beat; every note goes to the right
 * hand (MIDI >= 60 after the shift) or the left hand, the other hand gets a rest of the
 * same length. Notes and sheet of the new part are then made by the regular import
 * (ScoreService), so they match like any imported piano part. See docs/flows/piano-from-guitar.md.
 */
import * as alphaTab from '@coderline/alphatab';

const at = alphaTab;

/** Right hand from middle C up. */
export const HAND_SPLIT_MIDI = 60;
/** Piano keys A0..C8. */
const PIANO_LOW = 21;
const PIANO_HIGH = 108;

/**
 * Guitar techniques the generator looks for, in the order the dialog lists them.
 * `choice: true` = the author's Map / Remove choice changes the result; the others become plain notes either way.
 */
export const GUITAR_TECHNIQUES = Object.freeze([
  { key: 'bend', choice: true },
  { key: 'harmonic', choice: true },
  { key: 'palmMute', choice: true },
  { key: 'tremolo', choice: true },
  { key: 'slide', choice: false },
  { key: 'vibrato', choice: false },
  { key: 'hammerPull', choice: false },
  { key: 'tap', choice: false },
  { key: 'slapPop', choice: false },
  { key: 'letRing', choice: false },
  { key: 'deadNote', choice: false },
]);

/** Harmonics whose sounding pitch is defined (alphaTab realValue); pinch / tap / semi / feedback stay fretted. */
function hasPitchedHarmonic(note) {
  return note.harmonicType === at.model.HarmonicType.Natural
    || note.harmonicType === at.model.HarmonicType.Artificial;
}

function noteTechniques(note, beat) {
  const found = [];
  if (note.isDead) found.push('deadNote');
  if (note.hasBend) found.push('bend');
  if (note.harmonicType && note.harmonicType !== at.model.HarmonicType.None) found.push('harmonic');
  if (note.isPalmMute) found.push('palmMute');
  if (beat.isTremolo) found.push('tremolo');
  if ((note.slideOutType && note.slideOutType !== at.model.SlideOutType.None)
    || (note.slideInType && note.slideInType !== at.model.SlideInType.None)) found.push('slide');
  if ((note.vibrato && note.vibrato !== at.model.VibratoType.None)
    || (beat.vibrato && beat.vibrato !== at.model.VibratoType.None)) found.push('vibrato');
  if (note.isHammerPullOrigin || note.isHammerPullDestination) found.push('hammerPull');
  if (beat.tap || note.isLeftHandTapped) found.push('tap');
  if (beat.slap || beat.pop) found.push('slapPop');
  if (note.isLetRing) found.push('letRing');
  return found;
}

function forEachSourceBeat(track, callback) {
  const staff = track?.staves?.[0];
  (staff?.bars || []).forEach((bar) => {
    (bar.voices || []).forEach((voice) => {
      (voice.beats || []).forEach((beat) => callback(beat));
    });
  });
}

/**
 * How many notes of the track carry each technique (only techniques that occur).
 *
 * @param {object} track - alphaTab guitar track
 * @returns {Record<string, number>}
 */
export function countGuitarTechniques(track) {
  const counts = {};
  forEachSourceBeat(track, (beat) => {
    if (beat.isEmpty) return;
    (beat.notes || []).forEach((note) => {
      noteTechniques(note, beat).forEach((key) => {
        counts[key] = (counts[key] || 0) + 1;
      });
    });
  });
  return counts;
}

/** Bend in semitones at the note's start and its highest point (alphaTab bend values are quarter tones). */
function bendRange(note) {
  const points = Array.isArray(note.bendPoints) ? note.bendPoints : [];
  if (!points.length) return { start: 0, max: 0 };
  const start = Math.round(points[0].value / 2);
  const max = Math.round(Math.max(...points.map((point) => point.value)) / 2);
  return { start, max };
}

function clampKey(midi) {
  let value = midi;
  while (value < PIANO_LOW) value += 12;
  while (value > PIANO_HIGH) value -= 12;
  return value;
}

function makeNote(midi) {
  const note = new at.model.Note();
  note.octave = Math.floor(midi / 12);
  note.tone = midi % 12;
  return note;
}

function copyRhythm(source, target) {
  target.duration = source.duration;
  target.dots = source.dots;
  target.tupletNumerator = source.tupletNumerator;
  target.tupletDenominator = source.tupletDenominator;
  target.graceType = source.graceType;
  target.dynamics = source.dynamics;
}

/**
 * Appends a two-staff piano track built from a guitar track.
 *
 * @param {object} score - alphaTab score (loaded with every track)
 * @param {number} sourceTrackIndex - the guitar track
 * @param {{ octaveShift?: number, techniques?: 'map'|'remove', name?: string, settings?: object, pitchOffset?: number }} [options]
 *   octaveShift: semitones added to the sounding pitch (12 = as the guitar is written, 0 = as it sounds);
 *   pitchOffset: semitones the score's pitches lack (a capo kept on the part: frets relative to the capo, no staff capo)
 * @returns {{ trackIndex: number, stats: { notes: number, dropped: number, graces: number, clamped: number } }}
 */
export function appendPianoTrack(score, sourceTrackIndex, options = {}) {
  const source = score?.tracks?.[sourceTrackIndex];
  const sourceStaff = source?.staves?.[0];
  if (!sourceStaff) throw new Error(`Score track ${sourceTrackIndex} not found`);

  const shift = Number.isFinite(options.octaveShift) ? options.octaveShift : 12;
  const pitchOffset = Number(options.pitchOffset) || 0;
  const mapTechniques = options.techniques !== 'remove';
  const settings = options.settings || new at.Settings();
  const stats = { notes: 0, dropped: 0, graces: 0, clamped: 0 };

  const track = new at.model.Track();
  track.name = options.name || `Piano (${source.name || 'Guitar'})`;
  track.shortName = 'Pno.';
  track.playbackInfo.program = 0;
  const channel = freeChannel(score);
  track.playbackInfo.primaryChannel = channel;
  track.playbackInfo.secondaryChannel = channel;

  const hands = [new at.model.Staff(), new at.model.Staff()]; // 0 = right, 1 = left
  hands.forEach((staff) => {
    staff.showTablature = false;
    staff.showStandardNotation = true;
    track.addStaff(staff);
  });

  /** source note id -> { hand, voiceIndex, midi } of what it became, for ties */
  const placed = new Map();

  sourceStaff.bars.forEach((sourceBar) => {
    const bars = hands.map((staff, hand) => {
      const bar = new at.model.Bar();
      bar.clef = hand === 0 ? at.model.Clef.G2 : at.model.Clef.F4;
      bar.keySignature = sourceBar.keySignature;
      bar.keySignatureType = sourceBar.keySignatureType;
      staff.addBar(bar);
      return bar;
    });

    sourceBar.voices.forEach((sourceVoice, voiceIndex) => {
      const voices = bars.map((bar) => {
        const voice = new at.model.Voice();
        bar.addVoice(voice);
        return voice;
      });

      sourceVoice.beats.forEach((sourceBeat) => {
        const perHand = [[], []];
        const gracePerHand = [[], []];

        if (!sourceBeat.isEmpty) {
          sourceBeat.notes.forEach((note) => {
            if (note.isDead) {
              stats.dropped += 1;
              return;
            }

            let midi;
            let tie = false;
            const origin = note.isTieDestination ? note.tieOrigin : null;
            const originPlaced = origin ? placed.get(origin.id) : null;
            if (originPlaced) {
              midi = originPlaced.midi;
              tie = originPlaced.voiceIndex === voiceIndex;
            } else {
              const fretted = Math.round(note.realValueWithoutHarmonic) + pitchOffset;
              midi = fretted;
              if (mapTechniques && hasPitchedHarmonic(note)) {
                midi = Math.round(note.realValue) + pitchOffset;
              }
              if (mapTechniques && note.hasBend) {
                const { start, max } = bendRange(note);
                midi = fretted + max;
                // A bend that rises: a grace note at the pitch it starts from (not under a grace note itself).
                if (max > start && !sourceBeat.graceType) {
                  const graceMidi = clampKey(fretted + start + shift);
                  gracePerHand[graceMidi >= HAND_SPLIT_MIDI ? 0 : 1].push(graceMidi);
                }
              }
              const shifted = midi + shift;
              midi = clampKey(shifted);
              if (midi !== shifted) stats.clamped += 1;
            }

            const hand = midi >= HAND_SPLIT_MIDI ? 0 : 1;
            placed.set(note.id, { hand, voiceIndex, midi });
            perHand[hand].push({
              midi,
              tie: tie && originPlaced.hand === hand,
              staccato: note.isStaccato || (mapTechniques && note.isPalmMute),
              ghost: note.isGhost,
              accent: note.accentuated,
            });
          });
        }

        voices.forEach((voice, hand) => {
          const graces = [...new Set(gracePerHand[hand])];
          if (graces.length) {
            const grace = new at.model.Beat();
            grace.duration = at.model.Duration.Sixteenth;
            grace.graceType = at.model.GraceType.BeforeBeat;
            grace.dynamics = sourceBeat.dynamics;
            graces.forEach((value) => grace.addNote(makeNote(value)));
            voice.addBeat(grace);
            stats.graces += graces.length;
          }

          const beat = new at.model.Beat();
          copyRhythm(sourceBeat, beat);
          const seen = new Set();
          perHand[hand].forEach((entry) => {
            if (seen.has(entry.midi)) return;
            seen.add(entry.midi);
            const note = makeNote(entry.midi);
            note.isTieDestination = entry.tie;
            note.isStaccato = entry.staccato;
            note.isGhost = entry.ghost;
            note.accentuated = entry.accent;
            beat.addNote(note);
            stats.notes += 1;
          });
          if (!beat.notes.length) {
            beat.isEmpty = sourceBeat.isEmpty;
          } else if (mapTechniques && sourceBeat.isTremolo) {
            beat.tremoloPicking = sourceBeat.tremoloPicking;
          }
          voice.addBeat(beat);
        });
      });
    });
  });

  score.addTrack(track);
  track.finish(settings, new Map());
  return { trackIndex: score.tracks.indexOf(track), stats };
}

/** A MIDI channel no track uses (never 9, the drum channel). */
function freeChannel(score) {
  const used = new Set();
  (score.tracks || []).forEach((track) => {
    used.add(track.playbackInfo?.primaryChannel);
    used.add(track.playbackInfo?.secondaryChannel);
  });
  for (let channel = 0; channel < 16; channel += 1) {
    if (channel !== 9 && !used.has(channel)) return channel;
  }
  return 0;
}

/**
 * Guitar Pro 7 bytes of a score (the project keeps one score file).
 *
 * @param {object} score
 * @param {object} [settings]
 * @returns {Uint8Array}
 */
export function exportScoreGp7(score, settings = new at.Settings()) {
  return new at.exporter.Gp7Exporter().export(score, settings);
}

/**
 * Score time -> project time, read from a part that is already synced (its groups have
 * `originalTime` and `time`). Linear between the part's groups, a constant offset past its ends.
 *
 * @param {Array<{ time: number, originalTime: number }>} groups
 * @returns {(seconds: number) => number}
 */
export function timeMapFromGroups(groups) {
  const pairs = [];
  (groups || []).forEach((group) => {
    const from = Number(group?.originalTime);
    const to = Number(group?.time);
    if (Number.isFinite(from) && Number.isFinite(to)) pairs.push([from, to]);
  });
  pairs.sort((a, b) => a[0] - b[0]);
  const points = pairs.filter((pair, i) => i === 0 || pair[0] - pairs[i - 1][0] > 1e-6);

  if (!points.length) return (seconds) => seconds;
  return (seconds) => {
    if (seconds <= points[0][0]) return seconds + (points[0][1] - points[0][0]);
    const last = points[points.length - 1];
    if (seconds >= last[0]) return seconds + (last[1] - last[0]);
    let low = 0;
    let high = points.length - 1;
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (points[mid][0] <= seconds) low = mid;
      else high = mid;
    }
    const [x0, y0] = points[low];
    const [x1, y1] = points[high];
    return y0 + ((seconds - x0) / (x1 - x0)) * (y1 - y0);
  };
}

/**
 * Note groups in score time -> project time (`time`, `duration` moved; `original*` kept).
 *
 * @param {Array<object>} groups
 * @param {(seconds: number) => number} map
 */
export function applyTimeMap(groups, map) {
  return (groups || []).map((group) => {
    const out = { ...group, time: map(group.originalTime) };
    if (Number.isFinite(group.duration) && Number.isFinite(group.originalTime)) {
      out.duration = map(group.originalTime + group.duration) - out.time;
    }
    out.g = (group.g || []).map((note) => {
      const start = map(note.originalTime);
      const end = map(note.originalTime + (note.originalDuration ?? note.duration ?? 0));
      return { ...note, time: start, duration: Math.max(0, end - start) };
    });
    return out;
  });
}
