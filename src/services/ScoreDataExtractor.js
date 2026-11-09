/**
 * ScoreDataExtractor - service for extracting score data (notes, measures, beats, tuning)
 * Uses the AlphaTab API and tickCache to get precise timing
 */
import { applyBendValues, bendValuesFromPoints, getRawBendPoints, mergeTieChainBend } from './bendCurve.js';
import { assignTomLanes, drumHitKey, drumVelocity, isPercussionTrack, resolveDrumHit } from './drums/drumHits.js';
import { attachChordNames } from './chords/chordAttach.js';
import { isDetectedChordId } from './chords/chordSources.js';

const TICKS_PER_QUARTER = 480;
const FALLBACK_BPM = 120;

export class ScoreDataExtractor {
  /**
   * Builds a stable key for looking up a tied chain.
   * @param {object} note
   * @returns {string}
   */
  buildTieKey(note) {
    return `${note.string}_${note.fret}_${note.midi}`;
  }

  /**
   * Merges tied notes into one long note to avoid duplicates at measure boundaries.
   * @param {Array} noteGroups
   * @returns {Array}
   */
  mergeTiedNotes(noteGroups) {
    if (!Array.isArray(noteGroups) || noteGroups.length === 0) {
      return noteGroups;
    }

    const activeTieOrigins = new Map();
    // Origins that took tied notes: their bend is rebuilt from the whole chain at the end (bendCurve.mergeTieChainBend)
    const mergedOrigins = new Set();

    noteGroups.forEach((group) => {
      if (group?.cursorOnly) {
        return;
      }

      if (!group || !Array.isArray(group.g) || group.g.length === 0) {
        return;
      }

      const mergedVoiceGroup = [];

      group.g.forEach((note) => {
        const tieKey = this.buildTieKey(note);
        const hasTieOrigin = Boolean(note._hasTieOrigin);
        const hasTieDestination = Boolean(note._hasTieDestination);

        if (hasTieDestination) {
          const originNote = activeTieOrigins.get(tieKey);
          if (originNote) {
            // Bend across ties: every tied note keeps its own curve until the chain is complete (game T-159)
            if (!originNote._tieChainBend) {
              originNote._tieChainBend = [originNote._bendFragment];
            }
            originNote._tieChainBend.push(note._bendFragment);
            mergedOrigins.add(originNote);
            originNote.duration += note.duration;
            originNote.originalDuration = originNote.duration;
            originNote.tie = '';

            // If the tied destination note has a slide, keep the slide info on the origin note
            // (the tied destination note will be removed, but the slide belongs to the end of the tied note)
            if (note.slide) {
              originNote.slide = note.slide;
              if (note.slideType && note.slideType !== 'none') {
                originNote.slideType = note.slideType;
              }
              if (note.slideTarget !== undefined && note.slideTarget >= 0) {
                originNote.slideTarget = note.slideTarget;
              }
              if (note.slideId !== undefined && note.slideId >= 0) {
                originNote.slideId = note.slideId;
              }
              if (note.slidePosition !== undefined && note.slidePosition >= 0) {
                originNote.slidePosition = note.slidePosition;
              }
              console.log('[ScoreDataExtractor] Tied destination note slide moved to origin note:', {
                originFret: originNote.fret,
                originString: originNote.string,
                destinationFret: note.fret,
                destinationString: note.string,
                slideType: note.slideType,
                slideTarget: note.slideTarget
              });
            }

            if (hasTieOrigin) {
              activeTieOrigins.set(tieKey, originNote);
            } else {
              activeTieOrigins.delete(tieKey);
            }
            return; // Tied destination note is dropped since it is merged into the origin
          } else {
            // If the origin note is not found, the tied destination note stays as a separate note
            // (this can happen if the origin note is in another group or not processed yet)
            console.warn('[ScoreDataExtractor] Tied destination note has no origin note, kept separate:', {
              fret: note.fret,
              string: note.string,
              tieKey,
              slide: note.slide
            });
          }
        }

        if (hasTieOrigin) {
          activeTieOrigins.set(tieKey, note);
        }

        if (!hasTieOrigin && !hasTieDestination) {
          activeTieOrigins.delete(tieKey);
        }

        // Internal tie flags are only needed during the merge.
        delete note._hasTieOrigin;
        delete note._hasTieDestination;
        mergedVoiceGroup.push(note);
      });

      group.g = mergedVoiceGroup;
    });

    mergedOrigins.forEach((originNote) => {
      if (originNote._tieChainBend.every(Boolean)) {
        applyBendValues(originNote, mergeTieChainBend(originNote._tieChainBend));
      }
    });
    noteGroups.forEach((group) => {
      (group?.g || []).forEach((note) => {
        delete note._bendFragment;
        delete note._tieChainBend;
      });
    });

    return noteGroups.filter((group) => {
      if (!group) {
        return false;
      }
      if (group.cursorOnly) {
        return true;
      }
      return Array.isArray(group.g) && group.g.length > 0;
    });
  }

  /**
   * Checks whether a note is simple (no bend, harmonic or slide).
   * @param {object} note
   * @returns {boolean}
   */
  _isSimpleNote(note) {
    const hasBend = (note.bend && note.bend > 0) ||
      (note.maxBend && note.maxBend > 0) ||
      (Array.isArray(note.bendValues) && note.bendValues.length > 0);
    const hasHarmonic = note.harmonic || note.pinchHarmonic;
    const hasSlide = note.slide;
    return !hasBend && !hasHarmonic && !hasSlide;
  }

  /**
   * Returns a note group signature for comparison (whether notes are identical).
   * @param {Array} notes
   * @returns {string}
   */
  _getNoteGroupSignature(notes) {
    if (!Array.isArray(notes) || notes.length === 0) return '';
    const keys = notes.map((n) => this._noteKey(n)).sort();
    return keys.join(',');
  }

  /**
   * What a note plays: string + fret, or the kit piece of a drum hit (whose string / fret are -1).
   * @param {object} note
   * @returns {string}
   */
  _noteKey(note) {
    return note.piece ? drumHitKey(note) : `${note.string}_${note.fret}`;
  }

  /**
   * Adds hidden and weight properties to each note group.
   * hidden: true if all 4 conditions hold (not first in measure, multiple notes, previous group has the same notes, all notes simple).
   *   Never on drum hits: every hit is struck again, nothing is held like a repeated chord.
   * weight: 1 (simple + prev is the same), 3 (simple + prev differs, or multiple notes), 6 (single note, not simple).
   * @param {Array} noteGroups
   * @returns {Array}
   */
  enrichNoteGroupsWithHiddenAndWeight(noteGroups) {
    if (!Array.isArray(noteGroups) || noteGroups.length === 0) {
      return noteGroups;
    }

    const measureFirstIndex = new Map(); // measure -> index of the first group in this measure
    let prevGroup = null;
    let prevGroupIndex = -1;

    noteGroups.forEach((group, index) => {
      if (group?.cursorOnly || !Array.isArray(group.g) || group.g.length === 0) {
        return;
      }

      const notes = group.g;
      const measure = notes[0]?.measure ?? 0;
      const noteCount = notes.length;
      const signature = this._getNoteGroupSignature(notes);
      const allSimple = notes.every((n) => this._isSimpleNote(n));

      // Condition 1: not the first group in the current measure
      let isFirstInMeasure = false;
      if (!measureFirstIndex.has(measure)) {
        measureFirstIndex.set(measure, index);
        isFirstInMeasure = true;
      }
      const cond1 = !isFirstInMeasure;

      // Condition 2: the group has multiple notes
      const cond2 = noteCount > 1;

      // Condition 3: the previous group contained the same notes
      let cond3 = false;
      if (prevGroup && Array.isArray(prevGroup.g) && prevGroup.g.length > 0) {
        const prevSignature = this._getNoteGroupSignature(prevGroup.g);
        cond3 = prevSignature === signature;
      }

      // Condition 4: all notes in the group are simple
      const cond4 = allSimple;

      const isDrumGroup = notes.some((n) => n.piece);
      if (cond1 && cond2 && cond3 && cond4 && !isDrumGroup) {
        group.hidden = true;
      }

      // weight
      let weight;
      if (noteCount > 1) {
        weight = 3;
      } else if (!allSimple) {
        weight = 6;
      } else {
        // A single simple note
        if (prevGroup && Array.isArray(prevGroup.g) && prevGroup.g.length === 1) {
          const prevNote = prevGroup.g[0];
          const currNote = notes[0];
          const sameNote = this._noteKey(prevNote) === this._noteKey(currNote);
          weight = sameNote ? 1 : 3;
        } else {
          weight = 3;
        }
      }
      group.weight = weight;

      prevGroup = group;
      prevGroupIndex = index;
    });

    return noteGroups;
  }

  /**
   * Converts ticks to seconds, accounting for tempo changes
   * @param {number} tick - position in ticks
   * @param {object} tickCache - tickCache from the AlphaTab API
   * @returns {number} time in seconds
   */
  ticksToSeconds(tick, tickCache) {
    if (!tickCache || !tickCache.masterBars || tickCache.masterBars.length === 0) {
      return 0;
    }

    let totalSeconds = 0;
    let currentTick = 0;

    // Find the master bar that contains this tick
    for (const masterBarLookup of tickCache.masterBars) {
      if (tick < masterBarLookup.start) {
        break;
      }

      if (tick >= masterBarLookup.start && tick <= masterBarLookup.end) {
        // This tick lies within this master bar
        const tickInBar = tick - masterBarLookup.start;

        // Handle tempo changes within this master bar
        const tempoChanges = masterBarLookup.tempoChanges || [];
        let lastTempoChangeTick = 0;
        let currentTempo = tempoChanges.length > 0 ? tempoChanges[0].tempo : FALLBACK_BPM;

        for (let i = 0; i < tempoChanges.length; i++) {
          const tempoChange = tempoChanges[i];
          const nextTempoChangeTick = i + 1 < tempoChanges.length
            ? tempoChanges[i + 1].tick
            : masterBarLookup.end - masterBarLookup.start;

          if (tickInBar >= tempoChange.tick && tickInBar < nextTempoChangeTick) {
            // Compute time for the segment before this tempo change
            const segmentTicks = tempoChange.tick - lastTempoChangeTick;
            // AlphaTab may store tempo as "quarter notes per minute" instead of "beats per minute"
            // Multiply by 2 as a correction
            const segmentSeconds = (segmentTicks / TICKS_PER_QUARTER) * (60 / (currentTempo * 2));
            totalSeconds += segmentSeconds;

            // Update for the current segment
            currentTempo = tempoChange.tempo;
            const remainingTicks = tickInBar - tempoChange.tick;
            const remainingSeconds = (remainingTicks / TICKS_PER_QUARTER) * (60 / (currentTempo * 2));
            totalSeconds += remainingSeconds;

            return totalSeconds;
          }

          // Add time for this tempo segment
          const segmentTicks = tempoChange.tick - lastTempoChangeTick;
          // AlphaTab may store tempo as "quarter notes per minute" instead of "beats per minute"
          // Multiply by 2 as a correction
          const segmentSeconds = (segmentTicks / TICKS_PER_QUARTER) * (60 / (currentTempo * 2));
          totalSeconds += segmentSeconds;

          lastTempoChangeTick = tempoChange.tick;
          currentTempo = tempoChange.tempo;
        }

        // Add the remaining time within this master bar
        const remainingTicks = tickInBar - lastTempoChangeTick;
        // AlphaTab may store tempo as "quarter notes per minute" instead of "beats per minute"
        // Multiply by 2 as a correction
        const remainingSeconds = (remainingTicks / TICKS_PER_QUARTER) * (60 / (currentTempo * 2));
        totalSeconds += remainingSeconds;

        return totalSeconds;
      }

      // Add the full time for this master bar (a preceding bar)
      // Simplified logic: use the first tempo for the whole bar
      // (preceding bars don't need detailed tempo-change handling)
      const barDuration = masterBarLookup.end - masterBarLookup.start;
      const tempoChanges = masterBarLookup.tempoChanges || [];
      const barTempo = tempoChanges.length > 0 ? tempoChanges[0].tempo : FALLBACK_BPM;
      
      // AlphaTab may store tempo as "quarter notes per minute" instead of "beats per minute"
      // Multiply by 2 as a correction
      const barSeconds = (barDuration / TICKS_PER_QUARTER) * (60 / (barTempo * 2));
      totalSeconds += barSeconds;
      
      // Log for diagnostics (only for the first few bars)
      const barIndex = tickCache.masterBars.indexOf(masterBarLookup);
      
      currentTick = masterBarLookup.end;
    }

    return totalSeconds;
  }

  /**
   * Returns beat coordinates from AlphaTab bounds lookup.
   * @param {object} beat - AlphaTab beat
   * @param {object|null} boundsLookup - AlphaTab bounds lookup
   * @returns {{left: number, top: number, height: number}}
   */
  getBeatPosition(beat, boundsLookup) {
    if (!beat || !boundsLookup || typeof boundsLookup.findBeat !== 'function') {
      return { left: 0, top: 0, height: 0 };
    }

    const beatBounds = boundsLookup.findBeat(beat);
    if (!beatBounds) {
      return { left: 0, top: 0, height: 0 };
    }

    const visualBounds = beatBounds.visualBounds || beatBounds.realBounds;
    if (!visualBounds) {
      return { left: 0, top: 0, height: 0 };
    }

    const masterBarBounds = beatBounds?.barBounds?.masterBarBounds || null;
    const lineAlignedBounds = masterBarBounds?.lineAlignedBounds || null;
    const realBounds = beatBounds.realBounds || null;

    const left = Number.isFinite(beatBounds.onNotesX) ? beatBounds.onNotesX : visualBounds.x;
    // lineAlignedBounds is the most stable vertical anchor across SVG/HTML5 render engines.
    const top = Number.isFinite(lineAlignedBounds?.y)
      ? lineAlignedBounds.y
      : (Number.isFinite(realBounds?.y) ? realBounds.y : (Number.isFinite(visualBounds.y) ? visualBounds.y : 0));
    const height = Number.isFinite(lineAlignedBounds?.h) && lineAlignedBounds.h > 0
      ? lineAlignedBounds.h
      : (Number.isFinite(realBounds?.h) && realBounds.h > 0 ? realBounds.h : (Number.isFinite(visualBounds.h) ? visualBounds.h : 0));

    return { left, top, height };
  }

  /**
   * Extracts notes from a track
   * @param {object} track - track from the AlphaTab score
   * @param {object} score - score from AlphaTab
   * @param {object} tickCache - tickCache from the AlphaTab API
   * @param {Array} tuning - array of MIDI notes for tuning (optional, for MIDI computation)
   * @param {object|null} boundsLookup - AlphaTab bounds lookup (optional)
   * @returns {Array} array of notes in the project format
   */
  extractNotes(track, score, tickCache, tuning = null, boundsLookup = null) {
    if (!track || !score || !tickCache) {
      return [];
    }

    const notes = [];
    const allNotesAndTimings = {};
    // Chord names on any beat (rests too), attached to the groups at the end (chords/chordAttach.js).
    const chordMarks = [];
    // Drum part: notes are kit hits (drums/drumHits.js), grace notes are flams of the next hit.
    const isDrums = isPercussionTrack(track);

    // Iterate over all bars (process all staves, e.g. for piano: right + left hand)
    const staves = track.staves || [];
    const numBars = score.masterBars?.length || 0;
    const handByStaff = !isDrums && staves.length === 2;

    for (let barIndex = 0; barIndex < numBars; barIndex++) {
      const masterBar = score.masterBars[barIndex];
      if (!masterBar) continue;

      const masterBarLookup = tickCache.getMasterBar(masterBar);
      if (!masterBarLookup) {
        continue;
      }

      const barStartTick = masterBarLookup.start;
      const barStartTime = this.ticksToSeconds(barStartTick, tickCache);
      let barStartBeat = null;
      let nextTickAfterBarStart = null;
      let hasBarStartNotes = false;

      // Find a beat located exactly at the bar start across all staves.
      staves.forEach((staff) => {
        if (!staff?.bars?.[barIndex]) return;
        const staffBar = staff.bars[barIndex];
        staffBar.voices.forEach((voice) => {
          voice.beats.forEach((beat) => {
            const beatStartTick = tickCache.getBeatStart(beat);
            if (!Number.isFinite(beatStartTick) || beatStartTick < 0) {
              return;
            }
            if (beatStartTick === barStartTick && !barStartBeat) {
              barStartBeat = beat;
            }
            if (beatStartTick > barStartTick && (nextTickAfterBarStart === null || beatStartTick < nextTickAfterBarStart)) {
              nextTickAfterBarStart = beatStartTick;
            }
          });
        });
      });

      // Iterate over all staves (for piano: staff 0 = right hand, staff 1 = left hand)
      staves.forEach((staff, staffIndex) => {
        if (!staff?.bars?.[barIndex]) return;
        const bar = staff.bars[barIndex];

      bar.voices.forEach((voice) => {
        // Drums: pieces of the grace note(s) before the next beat (a flam), and where an on-beat grace sat
        let pendingFlam = null;
        // Iterate over beats
        voice.beats.forEach((beat) => {
          // A blank name is a chord shape without a name (PSARC: UNNAMED_CHORD), nothing to show.
          const chordName = String(beat.chord?.name ?? '').trim();
          if (beat.chordId && chordName && !beat.graceType) {
            const chordTick = tickCache.getBeatStart(beat);
            if (Number.isFinite(chordTick) && chordTick >= 0) {
              chordMarks.push({
                time: this.ticksToSeconds(chordTick, tickCache),
                name: chordName,
                detected: isDetectedChordId(beat.chordId),
                bar: barIndex,
              });
            }
          }
          if (beat.isEmpty || beat.notes.length === 0) {
            return;
          }

          // Get precise timing from tickCache
          let beatStartTick = tickCache.getBeatStart(beat);
          if (beatStartTick < 0) {
            return;
          }

          let flamPieces = null;
          if (isDrums) {
            if (beat.graceType) {
              // A grace note is no hit of its own: it marks the next hit of the same piece as a flam.
              // An on-beat grace delays the main beat; the hit belongs where the grace stands.
              if (!pendingFlam) pendingFlam = { pieces: new Set(), tick: beatStartTick, onBeat: false };
              beat.notes.forEach((note) => {
                const hit = resolveDrumHit(note);
                if (hit) pendingFlam.pieces.add(hit.piece);
              });
              pendingFlam.onBeat = pendingFlam.onBeat || beat.graceType === 1;
              return;
            }
            if (pendingFlam) {
              flamPieces = pendingFlam.pieces;
              if (pendingFlam.onBeat) beatStartTick = pendingFlam.tick;
              pendingFlam = null;
            }
          }

          // Get the beat duration
          // Note: playbackDuration and displayDuration may be wrong
          // Try to find the next beat to compute the duration
          let beatEndTick;
          let durationTicks;
          
          // Look for the next beat in the same voice
          const currentBeatIndex = voice.beats.indexOf(beat);
          if (currentBeatIndex < voice.beats.length - 1) {
            const nextBeat = voice.beats[currentBeatIndex + 1];
            const nextBeatStartTick = tickCache.getBeatStart(nextBeat);
            if (nextBeatStartTick > beatStartTick && nextBeatStartTick > 0) {
              beatEndTick = nextBeatStartTick;
              durationTicks = nextBeatStartTick - beatStartTick;
            }
          }
          
          // If no next beat was found, use the end of the measure
          if (!beatEndTick || beatEndTick === 0) {
            const barEndTick = masterBarLookup.end;
            if (barEndTick > beatStartTick) {
              beatEndTick = barEndTick;
              durationTicks = barEndTick - beatStartTick;
            } else {
              // If that fails too, use playbackDuration or displayDuration
              durationTicks = beat.playbackDuration || beat.displayDuration || TICKS_PER_QUARTER;
              beatEndTick = beatStartTick + durationTicks;
            }
          }

          // Convert to seconds
          const startTimeSeconds = this.ticksToSeconds(beatStartTick, tickCache);
          const endTimeSeconds = this.ticksToSeconds(beatEndTick, tickCache);
          const durationSeconds = endTimeSeconds - startTimeSeconds;

          if (beatStartTick === barStartTick) {
            hasBarStartNotes = true;
          }

          // Get the tempo for this beat
          const tempoChanges = masterBarLookup.tempoChanges || [];
          const currentTempo = tempoChanges.length > 0 ? tempoChanges[0].tempo : FALLBACK_BPM;

          // Process all notes in this beat
          const voiceGroup = [];
          beat.notes.forEach((note) => {
            const hasStringFret = note.string && note.fret !== undefined;
            const hasPitch = note.realValue !== undefined;
            if (!hasStringFret && !hasPitch) {
              return;
            }
            // Drums: only kit pieces; for a percussion note realValue is the articulation index, not a pitch.
            // A tied drum note only lengthens the notation: never a hit of its own.
            const drumHit = isDrums ? resolveDrumHit(note) : null;
            if (isDrums && (!drumHit || note.isTieDestination)) {
              return;
            }

            // Check whether the note is a duplicate
            const noteKey = `s${staffIndex}_${note.fret}_${note.string}_${note.realValue ?? ''}_${startTimeSeconds}`;
            if (allNotesAndTimings[noteKey]) {
              // Log tied destination notes with a slide
              if (note.isTieDestination && (note.slideOutType === 3 || note.slideOutType === 4)) {
                console.warn('[ScoreDataExtractor] Tied destination note with slide skipped as duplicate:', {
                  fret: note.fret,
                  string: note.string,
                  time: startTimeSeconds,
                  slideOutType: note.slideOutType,
                  noteKey
                });
              }
              return;
            }
            allNotesAndTimings[noteKey] = true;

            // Compute the MIDI note
            // In AlphaTab note.realValue is the actual note pitch in semitones
            // Alternatively, note.tone + (note.octave + 1) * 12 can be used
            let midiNote;
            if (drumHit) {
              midiNote = drumHit.midi;
            } else if (note.realValue !== undefined) {
              // realValue is semitones from C-1 (MIDI 0), use it without adding 12
              midiNote = Math.round(note.realValue);
            } else if (note.tone !== undefined && note.octave !== undefined) {
              // Alternative approach: tone (0-11) + octave
              midiNote = note.tone + (note.octave + 1) * 12;
            } else {
              // If no info is available, compute from tuning and fret
              // This is done later when processing the tuning
              midiNote = 0; // Placeholder
            }

            // Bend: the points as the file has them (alphaTab's typed bends drop the moment a bend reaches its
            // value, bendCurve.installRawBendCapture), offset 0-60 over the note's own duration -> position 0-1,
            // value in 1/4 tones -> semitones (game T-109, T-159). Tied notes: mergeTiedNotes rebuilds the chain's curve.
            const bendValues = note.hasBend ? bendValuesFromPoints(getRawBendPoints(note)) : [];
            const bendFragment = {
              duration: durationSeconds,
              hasBend: Boolean(note.hasBend),
              vibrato: Boolean(note.vibrato),
              values: bendValues
            };

            // Slide handling (extended)
            let slideId = -1;
            let slidePosition = -1;
            let slide = false;
            let slideType = 'none';
            let slideTarget = -1;
            const hasSlideIn = note.slideInType !== undefined && note.slideInType !== 0;
            const hasSlideOut = note.slideOutType !== undefined && note.slideOutType !== 0;
            const hasSlideOrigin = Boolean(note.slideOrigin);
            const hasSlideTargetNote = Boolean(note.slideTarget);
            // A pure slide landing (an origin note slides INTO this note, but it does not
            // itself slide out) is not its own slide — the slide already lives on the origin
            // note. Flagging it double-marks every pitched slide (origin + landing).
            const isPureSlideLanding = hasSlideOrigin && !hasSlideIn && !hasSlideOut && !hasSlideTargetNote;
            if ((hasSlideIn || hasSlideOut || hasSlideOrigin || hasSlideTargetNote) && !isPureSlideLanding) {
              slide = true;

              if (hasSlideTargetNote && note.slideTarget) {
                // Slide to a specific note
                slideType = 'toNext';
                slideTarget = note.slideTarget.fret ?? -1;
                slideId = note.id;
                // A note that slides is a playable start (game T-110); the landing note is not flagged at all
                slidePosition = 0;
              } else if (hasSlideOrigin && note.slideOrigin) {
                // Slide from the previous note
                slideType = 'toNext';
                slideTarget = note.fret;
                slideId = note.slideOrigin?.id ?? note.id;
                // Lands from the previous slide and slides on itself: still a note of its own (game T-110)
                slidePosition = 0;
              } else if (hasSlideOut) {
                // slideOutType: 1 = Shift, 2 = Legato, 3 = OutUp, 4 = OutDown
                if (note.slideOutType === 3) {
                  // Slide up without a specific target note (OutUp)
                  slideType = 'unpitchUp';
                  // Set slideTarget 3 frets higher (but not above 24)
                  slideTarget = Math.min(24, note.fret + 3);
                } else if (note.slideOutType === 4) {
                  // Slide down without a specific target note (OutDown)
                  slideType = 'unpitchDown';
                  // Set slideTarget 3 frets lower (but not below 0)
                  slideTarget = Math.max(0, note.fret - 3);
                } else {
                  // Shift (1) or Legato (2) - expect a specific target note
                  slideType = 'toNext';
                }
                slideId = note.id;
                slidePosition = 0; // slide out / shift / legato start: a playable note (game T-110)
              } else if (hasSlideIn) {
                // A slide in alone (slideInType: 1 = IntoFromBelow, 2 = IntoFromAbove). Not a slide out: the game reads the
                // raw slideInType (game T-153; it used to be written as an unpitched slide out, up / down swapped).
                slideType = 'none';
                slideTarget = -1;
                slideId = note.id;
                slidePosition = 0;
              }
            }

            const vibrato = note.vibrato !== undefined ? note.vibrato : (beat.vibrato || 0);
            
            // Playing techniques
            const tremolo = beat.isTremolo || (beat.tremoloPicking !== undefined && beat.tremoloPicking !== null);
            const hopo = note.isHammerPullOrigin || note.hammerPullOrigin !== null;
            const isHarmonic = note.isHarmonic || (note.harmonicType !== undefined && note.harmonicType !== 0);
            const harmonic = isHarmonic && note.harmonicType !== 3; // 3 = Pinch
            const pinchHarmonic = isHarmonic && note.harmonicType === 3; // 3 = Pinch
            const palmMuted = note.isPalmMute || beat.isPalmMute;
            const tapped = note.isLeftHandTapped || beat.tap;
            const slapped = beat.slap || false;
            const popped = beat.pop || false;
            const accent = note.accentuated !== undefined && note.accentuated !== 0; // 0 = None
            
            // Fingering
            const leftFingering = note.leftHandFinger !== undefined ? note.leftHandFinger : -1;
            const rightFingering = note.rightHandFinger !== undefined ? note.rightHandFinger : -1;
            
            // Pick direction
            let pickDirection = null;
            if (beat.pickStroke !== undefined) {
              if (beat.pickStroke === 1) pickDirection = 'up';
              else if (beat.pickStroke === 2) pickDirection = 'down';
            }

            // Tie handling
            // AlphaTab uses isTieOrigin/isTieDestination (without "d")
            // and the tieOrigin/tieDestination references.
            let tie = '';
            const hasTieOrigin = Boolean(note.isTieOrigin || note.tieDestination);
            const hasTieDestination = Boolean(note.isTieDestination || note.tieOrigin);
            if (hasTieOrigin && hasTieDestination) {
              tie = 'continue';
            } else if (hasTieOrigin) {
              tie = 'start';
            } else if (hasTieDestination) {
              tie = 'stop';
            }

            const noteData = {
              midi: midiNote,
              time: startTimeSeconds,
              originalTime: startTimeSeconds,
              duration: durationSeconds,
              originalDuration: durationSeconds,
              string: note.string,
              fret: note.fret,
              // Legacy max bend (semitones); bendValues / maxBend below
              bend: 0,
              // Basic
              vibrato: vibrato,
              muted: note.isDead || false,
              measure: barIndex,
              tie: tie,
              _hasTieOrigin: hasTieOrigin,
              _hasTieDestination: hasTieDestination,
              _bendFragment: bendFragment
            };
            // Logging for tied destination notes with a slide
            if (note.isTieDestination && (note.slideOutType === 3 || note.slideOutType === 4)) {
              console.log('[ScoreDataExtractor] Processing tied destination note with slide:', {
                id: note.id,
                fret: note.fret,
                string: note.string,
                slideOutType: note.slideOutType,
                slide: slide,
                slideType: slideType,
                slideTarget: slideTarget,
                hasTieDestination: hasTieDestination,
                time: startTimeSeconds
              });
            }
            
            // Add extended fields only if they have a value (not false/null/undefined/empty)
            applyBendValues(noteData, bendValues);
            if (slide) {
              noteData.slide = true; // add only if true
              if (slideType !== 'none') {
                noteData.slideType = slideType;
              }
              if (slideTarget >= 0) {
                noteData.slideTarget = slideTarget;
              }
              if (slideId >= 0) {
                noteData.slideId = slideId;
              }
              if (slidePosition >= 0) {
                noteData.slidePosition = slidePosition;
              }
              if (hasSlideIn) {
                noteData.slideInType = note.slideInType;
              }
              if (hasSlideOut) {
                noteData.slideOutType = note.slideOutType;
              }
            }
            if (tremolo) {
              noteData.tremolo = tremolo;
            }
            if (hopo) {
              noteData.hopo = hopo;
            }
            if (harmonic) {
              noteData.harmonic = harmonic;
            }
            if (pinchHarmonic) {
              noteData.pinchHarmonic = pinchHarmonic;
            }
            if (palmMuted) {
              noteData.palmMuted = palmMuted;
            }
            if (tapped) {
              noteData.tapped = tapped;
            }
            if (slapped) {
              noteData.slapped = slapped;
            }
            if (popped) {
              noteData.popped = popped;
            }
            if (accent) {
              noteData.accent = accent;
            }
            if (leftFingering >= 0) {
              noteData.leftFingering = leftFingering;
            }
            if (rightFingering >= 0) {
              noteData.rightFingering = rightFingering;
            }
            if (pickDirection !== null) {
              noteData.pickDirection = pickDirection;
            }
            // Two staves (a grand staff): 0 = right hand, 1 = left hand. Kept for keys parts with both hands only
            // (pianoPart/hands.js finalizeHands, game ADR 0080).
            if (handByStaff) {
              noteData.hand = staffIndex === 0 ? 'R' : 'L';
            }
            if (drumHit) {
              noteData.piece = drumHit.piece;
              if (drumHit.hihat) noteData.hihat = drumHit.hihat;
              if (drumHit.art) noteData.art = drumHit.art;
              noteData.velocity = drumVelocity(beat, note);
              if (note.isGhost) noteData.ghost = true;
              if (flamPieces?.has(drumHit.piece)) {
                noteData.flam = true;
              }
            }
            
            voiceGroup.push(noteData);
          });

          if (voiceGroup.length > 0) {
            const beatPosition = this.getBeatPosition(beat, boundsLookup);

            // Get the section (if any)
            let section = null;
            if (masterBar.section !== null && masterBar.section !== undefined) {
              section = masterBar.section.text || null;
            }
            
            notes.push({
              g: voiceGroup,
              time: voiceGroup[0].time,
              originalTime: voiceGroup[0].time,
              left: beatPosition.left,
              top: beatPosition.top,
              height: beatPosition.height,
              // Section (if any)
              ...(section ? { section } : {})
            });
          }
        });
      });
      }); // staves.forEach

      if (!hasBarStartNotes && barStartBeat) {
        const cursorBeatPosition = this.getBeatPosition(barStartBeat, boundsLookup);
        const barStartEndTick = nextTickAfterBarStart || masterBarLookup.end;
        const barStartDuration = Math.max(0, this.ticksToSeconds(barStartEndTick, tickCache) - barStartTime);
        notes.push({
          g: [],
          time: barStartTime,
          originalTime: barStartTime,
          duration: barStartDuration,
          left: cursorBeatPosition.left,
          top: cursorBeatPosition.top,
          height: cursorBeatPosition.height,
          cursorOnly: true
        });
      }
    }

    // Sort by time
    notes.sort((a, b) => a.time - b.time);

    // Merge groups with identical time (from different staves, e.g. piano right/left hand)
    const mergedByTime = [];
    for (const group of notes) {
      if (group.cursorOnly) {
        if (mergedByTime.length > 0 && mergedByTime[mergedByTime.length - 1].time === group.time && mergedByTime[mergedByTime.length - 1].cursorOnly) {
          continue;
        }
        mergedByTime.push(group);
        continue;
      }
      const lastGroup = mergedByTime.length > 0 ? mergedByTime[mergedByTime.length - 1] : null;
      if (lastGroup && !lastGroup.cursorOnly && lastGroup.time === group.time) {
        lastGroup.g.push(...group.g);
        if (group.section && !lastGroup.section) lastGroup.section = group.section;
      } else {
        mergedByTime.push(group);
      }
    }

    if (isDrums) {
      assignTomLanes(mergedByTime);
    }
    const merged = this.mergeTiedNotes(mergedByTime);
    const enriched = this.enrichNoteGroupsWithHiddenAndWeight(merged);
    // Chord-level fret-hand mute: when every note of a real chord (>1 note) is a dead
    // note, flag the whole group so it round-trips as one muted "chuck" instead of N
    // independently muted notes. Computed after merge so it reflects the final chord.
    for (const group of enriched) {
      if (group.cursorOnly || !Array.isArray(group.g) || group.g.length <= 1) continue;
      if (group.g.every((n) => n.muted)) group.fretMute = true;
    }
    attachChordNames(enriched, chordMarks);
    return enriched;
  }

  /**
   * Extracts measures from the score
   * @param {object} score - score from AlphaTab
   * @param {object} tickCache - tickCache from the AlphaTab API
   * @returns {Array} array of measure timestamps in seconds
   */
  extractMeasures(score, tickCache) {
    if (!score || !tickCache || !score.masterBars) {
      return [];
    }

    const measures = [];

    score.masterBars.forEach((masterBar, index) => {
      const masterBarLookup = tickCache.getMasterBar(masterBar);
      if (masterBarLookup) {
        const startTick = masterBarLookup.start;
        const startTimeSeconds = this.ticksToSeconds(startTick, tickCache);
        measures.push(startTimeSeconds);
      }
    });

    return measures;
  }

  /**
   * Extracts beats from the score
   * @param {object} score - score from AlphaTab
   * @param {object} tickCache - tickCache from the AlphaTab API
   * @returns {Array} array of beats in the project format
   */
  extractBeats(score, tickCache) {
    if (!score || !tickCache || !score.masterBars) {
      return [];
    }

    const beats = [];

    score.masterBars.forEach((masterBar, barIndex) => {
      const masterBarLookup = tickCache.getMasterBar(masterBar);
      if (!masterBarLookup) {
        return;
      }

      const startTick = masterBarLookup.start;
      const endTick = masterBarLookup.end;
      const startTimeSeconds = this.ticksToSeconds(startTick, tickCache);
      const endTimeSeconds = this.ticksToSeconds(endTick, tickCache);

      // Get the tempo
      const tempoChanges = masterBarLookup.tempoChanges || [];
      const tempo = tempoChanges.length > 0 ? tempoChanges[0].tempo : FALLBACK_BPM;
      

      // Compute the number of beats in the measure (depends on time signature)
      const timeSignature = masterBar.timeSignatureNumerator || 4;
      
      // Duration of one beat in seconds
      // For 4/4: beatDuration = (60 / tempo) / 1 = 60 / tempo (one quarter = one beat)
      // For 3/4: beatDuration = (60 / tempo) / 1 = 60 / tempo (one quarter = one beat)
      // Formula: (60 / tempo) / (timeSignature / 4) means beat = quarter note
      const beatDuration = (60 / tempo) / (timeSignature / 4);
      
      // Alternatively, compute it from the measure duration
      const barDurationSeconds = endTimeSeconds - startTimeSeconds;
      const beatDurationFromBar = barDurationSeconds / timeSignature;

      const currentBeats = [];
      for (let i = 0; i < timeSignature; i++) {
        // Use the measure-duration computation for accuracy
        currentBeats.push(startTimeSeconds + i * beatDurationFromBar);
      }

      beats.push({ data: currentBeats });
    });

    return beats;
  }

  /**
   * Extracts tuning from a track
   * @param {object} track - track from the AlphaTab score
   * @returns {Array} array of MIDI notes for string tuning (HIGH-to-LOW)
   */
  extractTuning(track) {
    if (!track || !track.staves || track.staves.length === 0) {
      return [];
    }

    const staff = track.staves[0];
    if (!staff || !staff.tuning) {
      return [];
    }

    // AlphaTab stores tuning as an array of MIDI notes
    // AlphaTab returns tuning in LOW-to-HIGH order, but we need HIGH-to-LOW
    // No reverse needed, since AlphaTab already returns it in the correct order
    return [...staff.tuning];
  }
}
