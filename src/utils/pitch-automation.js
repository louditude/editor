function fretToMidi(note, fret) {
  return note.midi + (fret - note.fret);
}

function effectiveSlidePosition(note) {
  if (note.slideOutType > 0 && note.slidePosition === 0) {
    return 1;
  }
  if (note.slideInType > 0 && note.slidePosition === 1) {
    return 0;
  }
  return note.slidePosition;
}

function getBendStepAt(bendValues, position) {
  if (!Array.isArray(bendValues) || bendValues.length === 0) {
    return 0;
  }

  if (position <= bendValues[0].position) {
    return bendValues[0].step;
  }

  const last = bendValues[bendValues.length - 1];
  if (position >= last.position) {
    return last.step;
  }

  for (let i = 0; i < bendValues.length - 1; i++) {
    const a = bendValues[i];
    const b = bendValues[i + 1];
    if (position >= a.position && position <= b.position) {
      const span = b.position - a.position;
      if (span <= 0) {
        return b.step;
      }
      const t = (position - a.position) / span;
      return a.step + t * (b.step - a.step);
    }
  }

  return 0;
}

function resolveSlideTargetFret(note, allNotes) {
  if (Number.isFinite(note._resolvedSlideTargetFret) && note._resolvedSlideTargetFret >= 0) {
    return note._resolvedSlideTargetFret;
  }
  if (
    Number.isFinite(note.slideTarget) &&
    note.slideTarget >= 0 &&
    note.slideTarget !== note.fret
  ) {
    return note.slideTarget;
  }

  const slidePosition = effectiveSlidePosition(note);
  if (
    note.slideType === "toNext" &&
    slidePosition === 1 &&
    Number.isFinite(note.slideId) &&
    note.slideId >= 0
  ) {
    const landing = allNotes.find(
      (candidate) =>
        candidate.slideId === note.slideId &&
        candidate !== note &&
        candidate.string === note.string &&
        effectiveSlidePosition(candidate) === 0
    );
    if (landing && Number.isFinite(landing.fret)) {
      return landing.fret;
    }

    const noteIndex = allNotes.indexOf(note);
    if (noteIndex >= 0) {
      for (let i = noteIndex + 1; i < allNotes.length; i++) {
        const next = allNotes[i];
        if (next.isCursorOnly) {
          continue;
        }
        if (next.string !== note.string) {
          break;
        }
        const gap = next.time - (note.time + (note.duration || 0));
        if (gap > 0.05) {
          break;
        }
        if (Number.isFinite(next.fret) && next.fret !== note.fret) {
          return next.fret;
        }
      }
    }
  }

  if (slidePosition === 0) {
    if (note.slideType === "unpitchUp" || note.slideInType === 2) {
      return Math.min(24, note.fret + 3);
    }
    if (note.slideType === "unpitchDown" || note.slideInType === 1) {
      return Math.max(0, note.fret - 3);
    }
  }

  return -1;
}

function interpolateSlideMidi(note, position, targetFret, slidePosition) {
  const startMidi = slidePosition === 1 ? note.midi : fretToMidi(note, targetFret);
  const endMidi = slidePosition === 1 ? fretToMidi(note, targetFret) : note.midi;
  return startMidi + (endMidi - startMidi) * position;
}

function buildKeyframesFromPositions(note, positions, baseMidiAtPosition) {
  const bendValues = Array.isArray(note.bendValues) ? note.bendValues : [];
  const sortedPositions = [...positions].sort((a, b) => a - b);
  const keyframes = sortedPositions.map((position) => ({
    position,
    midi: baseMidiAtPosition(position) + getBendStepAt(bendValues, position),
  }));

  if (keyframes.length === 1) {
    keyframes.push({ position: 1, midi: keyframes[0].midi });
  }

  return keyframes;
}

function buildPitchAutomation(note, allNotes) {
  const bendValues = Array.isArray(note.bendValues) ? note.bendValues : [];
  const hasBend = bendValues.length > 0;
  const positions = new Set([0, 1]);
  bendValues.forEach((point) => {
    if (Number.isFinite(point.position)) {
      positions.add(Math.max(0, Math.min(1, point.position)));
    }
  });

  if (Number.isFinite(note._slideInFromFret) && note._slideInFromFret >= 0) {
    const startMidi = fretToMidi(note, note._slideInFromFret);
    if (Math.abs(startMidi - note.midi) > 0.01) {
      return buildKeyframesFromPositions(note, positions, (position) => {
        return startMidi + (note.midi - startMidi) * position;
      });
    }
  }

  const hasSlide = Boolean(note.slide && note.slideType && note.slideType !== "none");
  if (note._slideGlideOnLanding && hasSlide) {
    return buildKeyframesFromPositions(note, positions, () => note.midi);
  }

  if (!hasSlide && !hasBend) {
    return [{ position: 0, midi: note.midi }];
  }

  const slidePosition = effectiveSlidePosition(note);
  const targetFret = hasSlide ? resolveSlideTargetFret(note, allNotes) : -1;
  const canSlide = hasSlide && targetFret >= 0 && targetFret !== note.fret;

  return buildKeyframesFromPositions(note, positions, (position) => {
    let baseMidi = note.midi;
    if (canSlide) {
      baseMidi = interpolateSlideMidi(note, position, targetFret, slidePosition);
    }
    return baseMidi;
  });
}

function resolveSlideTargets(collected) {
  collected.forEach((note) => {
    if (!note.slide) {
      return;
    }

    const hasValidTarget =
      Number.isFinite(note.slideTarget) &&
      note.slideTarget >= 0 &&
      note.slideTarget !== note.fret;
    if (hasValidTarget) {
      return;
    }
    if (!Number.isFinite(note.slideId) || note.slideId < 0) {
      return;
    }

    const landing = collected.find(
      (candidate) =>
        candidate.slideId === note.slideId &&
        candidate !== note &&
        candidate.string === note.string &&
        effectiveSlidePosition(candidate) === 0
    );
    if (landing && Number.isFinite(landing.fret) && landing.fret !== note.fret) {
      note._resolvedSlideTargetFret = landing.fret;
      return;
    }

    const noteIndex = collected.indexOf(note);
    if (noteIndex < 0 || effectiveSlidePosition(note) !== 1) {
      return;
    }

    for (let i = noteIndex + 1; i < collected.length; i++) {
      const next = collected[i];
      if (next.isCursorOnly) {
        continue;
      }
      if (next.string !== note.string) {
        break;
      }
      const gap = next.time - (note.time + (note.duration || 0));
      if (gap > 0.05) {
        break;
      }
      if (Number.isFinite(next.fret) && next.fret !== note.fret) {
        note._resolvedSlideTargetFret = next.fret;
        break;
      }
    }
  });
}

function enrichSlideLandings(collected) {
  collected.forEach((note, index) => {
    if (note.slide || note.isCursorOnly) {
      return;
    }

    for (let i = index - 1; i >= 0; i--) {
      const prev = collected[i];
      if (prev.isCursorOnly) {
        continue;
      }
      if (prev.string !== note.string) {
        break;
      }

      const prevEnd = prev.time + (prev.duration || 0);
      const gap = note.time - prevEnd;
      if (gap > 0.05) {
        break;
      }
      if (!prev.slide || prev.slideType !== "toNext" || effectiveSlidePosition(prev) !== 1) {
        break;
      }

      const targetFret = resolveSlideTargetFret(prev, collected);
      if (targetFret < 0 || targetFret !== note.fret || prev.fret === note.fret) {
        break;
      }

      note._slideInFromFret = prev.fret;
      prev._slideGlideOnLanding = true;
      break;
    }
  });
}

function prepareNotesForPlayback(collected) {
  resolveSlideTargets(collected);
  enrichSlideLandings(collected);
}

export {
  buildPitchAutomation,
  resolveSlideTargetFret,
  resolveSlideTargets,
  enrichSlideLandings,
  prepareNotesForPlayback,
  effectiveSlidePosition,
  fretToMidi,
};
