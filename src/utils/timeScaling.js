// Utility helpers to keep note and beat time rescaling readable.
// Functions modify the provided collections in-place for simplicity.

export function calculateNewTime(value, oldMin, oldMax, newMin, newMax, minNoteValue, maxNoteValue) {
  if (oldMin === minNoteValue) {
    const diff = newMax - oldMax;
    return value + diff;
  }
  if (newMin === maxNoteValue) {
    const diff = newMin - oldMin;
    return value + diff;
  }
  const range = oldMax - oldMin;
  if (range === 0) {
    return newMin;
  }
  const scaleRatio = (newMax - newMin) / range;
  return newMin + ((value - oldMin) * scaleRatio);
}

export function rescaleTime(value, borders, minNoteValue, maxNoteValue) {
  const { leftBorder, rightBorder, oldStart, newStart } = borders;
  const EPS = 1e-9;

  // Always remap the anchor point exactly, even when it sits on a border.
  if (Math.abs(value - oldStart) <= EPS) {
    return newStart;
  }

  if (value <= leftBorder) {
    return value;
  }
  if (value >= rightBorder) {
    return value;
  }
  if (value < oldStart) {
    return calculateNewTime(value, leftBorder, oldStart, leftBorder, newStart, minNoteValue, maxNoteValue);
  }
  return calculateNewTime(value, oldStart, rightBorder, newStart, rightBorder, minNoteValue, maxNoteValue);
}

export function scaleInstrumentNotes(instrument, borders, minNoteValue, maxNoteValue) {
  if (!instrument) {
    return;
  }
  if (Array.isArray(instrument.notes)) {
    instrument.notes.forEach((group, groupIndex) => {
      group.time = rescaleTime(group.time, borders, minNoteValue, maxNoteValue);
      group.g.forEach((note, noteIndex) => {
        const startTime = note.time;
        const endTime = note.time + note.duration;
        const newStart = rescaleTime(startTime, borders, minNoteValue, maxNoteValue);
        const newEnd = rescaleTime(endTime, borders, minNoteValue, maxNoteValue);
        instrument.notes[groupIndex].g[noteIndex].time = newStart;
        instrument.notes[groupIndex].g[noteIndex].duration = newEnd - newStart;
      });
    });
  }
  if (Array.isArray(instrument.measures)) {
    instrument.measures.forEach((measureValue, measureIndex) => {
      instrument.measures[measureIndex] = rescaleTime(measureValue, borders, minNoteValue, maxNoteValue);
    });
  }
}

export function scaleAllInstrumentNotes(instruments, borders, minNoteValue, maxNoteValue) {
  instruments.forEach((instrument) => {
    scaleInstrumentNotes(instrument, borders, minNoteValue, maxNoteValue);
  });
}

export function scaleBeats(beats, borders, minNoteValue, maxNoteValue) {
  beats.forEach((beatGroup, groupIndex) => {
    if (!Array.isArray(beatGroup?.data)) {
      return;
    }
    beatGroup.data.forEach((beatValue, beatIndex) => {
      beats[groupIndex].data[beatIndex] = rescaleTime(beatValue, borders, minNoteValue, maxNoteValue);
    });
  });
}
