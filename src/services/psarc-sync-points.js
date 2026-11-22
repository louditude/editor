/**
 * PSARC sync-points core — the stage that stretches the imported (relative-time)
 * arrangement so each bar lands on its true audio time (`originalMeasureStarts`).
 *
 * Extracted verbatim from PsarcImportService.applyPsarcSyncPoints so the exact
 * production algorithm can run headless (tools/psarc-verify) without a DOM or the
 * projectStore. PsarcImportService now delegates here; do not fork the logic.
 *
 * Pure: takes { beats, instruments, originalMeasureStarts }, mutates beats and
 * instruments IN PLACE (same as the legacy code did against the live store), and
 * returns { beats, instruments, syncPoints }. Uses only relative imports so it
 * stays importable from plain Node.
 */
import { scaleAllInstrumentNotes, scaleBeats } from "../utils/timeScaling.js";
import { MIN_SYNC_POINT_GAP_SECONDS } from "../utils/syncPointLimits.js";

function isFiniteNumber(value) {
  return Number.isFinite(value);
}

function getBarStartsFromBeats(beats) {
  if (!Array.isArray(beats)) return [];
  return beats
    .map((bar) => Number(bar?.data?.[0]))
    .filter((value) => isFiniteNumber(value));
}

function getTimelineBounds(instruments, beats) {
  let min = Infinity;
  let max = -Infinity;

  if (Array.isArray(beats)) {
    beats.forEach((bar) => {
      if (!Array.isArray(bar?.data)) return;
      bar.data.forEach((time) => {
        const t = Number(time);
        if (!isFiniteNumber(t)) return;
        if (t < min) min = t;
        if (t > max) max = t;
      });
    });
  }

  if (Array.isArray(instruments)) {
    instruments.forEach((instrument) => {
      (instrument?.notes || []).forEach((group) => {
        const groupTime = Number(group?.time);
        if (isFiniteNumber(groupTime)) {
          if (groupTime < min) min = groupTime;
          if (groupTime > max) max = groupTime;
        }
        (group?.g || []).forEach((note) => {
          const start = Number(note?.time);
          const duration = Number(note?.duration);
          if (!isFiniteNumber(start)) return;
          const end = isFiniteNumber(duration) ? start + duration : start;
          if (start < min) min = start;
          if (end > max) max = end;
        });
      });
      (instrument?.measures || []).forEach((measure) => {
        const t = Number(measure);
        if (!isFiniteNumber(t)) return;
        if (t < min) min = t;
        if (t > max) max = t;
      });
    });
  }

  if (!isFiniteNumber(min) || !isFiniteNumber(max)) {
    return { min: 0, max: 0 };
  }
  if (max <= min) {
    return { min, max: min + 0.001 };
  }
  return { min, max };
}

function findMoveBorders(syncPoints, pointIndex, minValue, maxValue) {
  const point = syncPoints[pointIndex];
  const oldStart = point.start;
  let leftBorder = minValue;
  let rightBorder = maxValue;

  syncPoints.forEach((candidate, idx) => {
    if (idx === pointIndex) return;
    const current = candidate.start;
    if (current < oldStart && current > leftBorder) leftBorder = current;
    if (current > oldStart && current < rightBorder) rightBorder = current;
  });

  return { leftBorder, rightBorder };
}

/**
 * Where a point moving from `oldStart` towards `desired` stops: at least the sync gap inside its borders (a point on
 * a border squeezed the whole stretch to one time, T-355), and never past where it was in the other direction.
 */
function clampMove(desired, oldStart, leftBorder, rightBorder) {
  if (desired < oldStart) return Math.min(oldStart, Math.max(desired, leftBorder + MIN_SYNC_POINT_GAP_SECONDS));
  if (desired > oldStart) return Math.max(oldStart, Math.min(desired, rightBorder - MIN_SYNC_POINT_GAP_SECONDS));
  return oldStart;
}

function roundDebug(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 1000) / 1000;
}

function calcSafeScale(beforeLength, afterLength) {
  if (!isFiniteNumber(beforeLength) || !isFiniteNumber(afterLength)) return 1;
  // Nothing between the borders: nothing to stretch.
  if (beforeLength <= 1e-6) return 1;
  // A stretch squeezed to nothing puts every item in it on one time: the most extreme scale (it read as 1 before).
  if (afterLength <= 1e-6) return Infinity;
  return afterLength / beforeLength;
}

function estimateBarEndFromBeats(beats, barIndex, fallbackDuration = 1) {
  const bar = beats?.[barIndex];
  const data = Array.isArray(bar?.data) ? bar.data.map((v) => Number(v)).filter((v) => isFiniteNumber(v)) : [];
  if (!data.length) return null;
  const start = data[0];
  const last = data[data.length - 1];
  if (data.length >= 2) {
    const prev = data[data.length - 2];
    const beatLen = Math.max(0.001, last - prev);
    return last + beatLen;
  }
  return start + Math.max(0.001, fallbackDuration);
}

/**
 * Apply PSARC sync points to an already-imported arrangement.
 *
 * @param {object} params
 * @param {Array<{data:number[]}>} params.beats - per-bar beat times (mutated in place).
 * @param {Array<{notes:Array, measures:number[]}>} params.instruments - imported instruments (mutated in place).
 * @param {number[]} params.originalMeasureStarts - true audio bar-start times to align to.
 * @param {boolean} [params.debug] - emit the legacy [sync-debug] traces.
 * @returns {{ beats: Array, instruments: Array, syncPoints: Array<{start:number, reg:null}> }}
 */
export function applyPsarcSyncPoints({ beats, instruments, originalMeasureStarts, debug = false }) {
  const debugEnabled = debug;
  const importedMeasureStarts = getBarStartsFromBeats(beats);
  if (!importedMeasureStarts.length) {
    if (debugEnabled) {
      console.warn("[sync-debug] no imported measure starts");
    }
    return { beats, instruments, syncPoints: [{ start: 0, reg: null }] };
  }

  const sourceStarts = Array.isArray(originalMeasureStarts)
    ? originalMeasureStarts.map((value) => Number(value)).filter((value) => isFiniteNumber(value))
    : [];
  const barsCount = Math.min(importedMeasureStarts.length, sourceStarts.length);
  if (barsCount <= 0) {
    if (debugEnabled) {
      console.warn("[sync-debug] alignment failed", {
        importedBars: importedMeasureStarts.length,
        sourceBars: sourceStarts.length
      });
    }
    return { beats, instruments, syncPoints: [{ start: 0, reg: null }] };
  }

  const syncPoints = [];
  let bounds = getTimelineBounds(instruments, beats);
  const maxScaleFactor = 3;
  const mappedLastSourceIndex = barsCount - 1;
  const mappedPrevSourceIndex = Math.max(0, mappedLastSourceIndex - 1);
  const sourceTailDuration = Math.max(
    0.001,
    Number(sourceStarts[mappedLastSourceIndex] ?? 0) - Number(sourceStarts[mappedPrevSourceIndex] ?? 0)
  );
  const sourceLastStart = Number(sourceStarts[mappedLastSourceIndex] ?? 0);
  const sourceNextStart = Number(sourceStarts[barsCount] ?? (sourceLastStart + sourceTailDuration));
  const desiredEndSyncStart = Math.max(sourceNextStart, sourceLastStart + 1e-6);
  const virtualTimelineMax = Math.max(bounds.max, desiredEndSyncStart + sourceTailDuration);

  if (debugEnabled) {
    console.log("[sync-debug] alignment", {
      importedBars: importedMeasureStarts.length,
      sourceBars: sourceStarts.length,
      mapping: { importStart: 0, sourceStart: 0, count: barsCount, shift: 0, error: 0 },
      importedSample: importedMeasureStarts.slice(0, 5).map(roundDebug),
      sourceSample: sourceStarts.slice(0, 5).map(roundDebug),
    });
  }

  for (let i = 0; i < barsCount; i++) {
    const importedIndex = i;
    const sourceIndex = i;
    if (importedIndex < 0 || importedIndex >= beats.length) continue;
    if (sourceIndex < 0 || sourceIndex >= sourceStarts.length) continue;

    const oldStart = Number(beats[importedIndex]?.data?.[0]);
    const desiredStart = sourceStarts[sourceIndex];
    if (!isFiniteNumber(oldStart) || !isFiniteNumber(desiredStart)) continue;

    // Emulate legacy flow: create point in actual current bar start, then move it.
    syncPoints.push({ start: oldStart, reg: null });
    const pointIndex = syncPoints.length - 1;
    const { leftBorder, rightBorder } = findMoveBorders(syncPoints, pointIndex, bounds.min, virtualTimelineMax);
    const newStart = clampMove(desiredStart, oldStart, leftBorder, rightBorder);
    if (Math.abs(newStart - oldStart) <= 1e-9) continue;

    const oldLeftLen = oldStart - leftBorder;
    const newLeftLen = newStart - leftBorder;
    const oldRightLen = rightBorder - oldStart;
    const newRightLen = rightBorder - newStart;
    const leftScale = calcSafeScale(oldLeftLen, newLeftLen);
    const rightScale = calcSafeScale(oldRightLen, newRightLen);
    const hasRightAnchor = syncPoints.some((point, idx) => idx !== pointIndex && point.start > oldStart + 1e-9);
    const worstScale = hasRightAnchor
      ? Math.max(leftScale, rightScale, 1 / leftScale, 1 / rightScale)
      : Math.max(leftScale, 1 / leftScale);
    const barsLeft = barsCount - i;
    const dynamicScaleLimit = barsLeft <= 8 ? 10 : maxScaleFactor;

    if (!isFiniteNumber(worstScale) || worstScale > dynamicScaleLimit) {
      if (debugEnabled) {
        console.warn("[sync-debug] skip extreme scale", {
          importedIndex,
          sourceIndex,
          oldStart: roundDebug(oldStart),
          desiredStart: roundDebug(desiredStart),
          clampedStart: roundDebug(newStart),
          leftBorder: roundDebug(leftBorder),
          rightBorder: roundDebug(rightBorder),
          leftScale: roundDebug(leftScale),
          rightScale: roundDebug(rightScale),
          worstScale: roundDebug(worstScale),
          hasRightAnchor,
          dynamicScaleLimit,
        });
      }
      continue;
    }

    const borders = { leftBorder, rightBorder, oldStart, newStart };
    // Avoid edge-mode in timeScaling when border equals global min/max:
    // for the first/last sync points we still need real proportional stretch.
    const scalingMin = bounds.min - 1e-6;
    const scalingMax = Math.max(bounds.max, virtualTimelineMax) + 1e-6;
    scaleAllInstrumentNotes(instruments, borders, scalingMin, scalingMax);
    scaleBeats(beats, borders, scalingMin, scalingMax);
    syncPoints[pointIndex].start = newStart;
    bounds = getTimelineBounds(instruments, beats);

    if (debugEnabled && (i < 8 || i % 16 === 0)) {
      console.log("[sync-debug] moved", {
        step: i,
        importedIndex,
        sourceIndex,
        oldStart: roundDebug(oldStart),
        newStart: roundDebug(newStart),
        desiredStart: roundDebug(desiredStart),
        leftScale: roundDebug(leftScale),
        rightScale: roundDebug(rightScale),
        rightBorder: roundDebug(rightBorder),
      });
    }
  }

  // Add and move final end-of-last-bar sync point so the last bar tail is also stretched.
  const currentLastBarStart = Number(beats[mappedLastSourceIndex]?.data?.[0] ?? 0);
  const currentPrevBarStart = Number(beats[mappedPrevSourceIndex]?.data?.[0] ?? currentLastBarStart);
  const currentTailDuration = Math.max(0.001, currentLastBarStart - currentPrevBarStart);
  const estimatedBarEnd = estimateBarEndFromBeats(beats, mappedLastSourceIndex, currentTailDuration);
  const oldEndSyncStart = isFiniteNumber(estimatedBarEnd)
    ? Math.max(estimatedBarEnd, currentLastBarStart + 1e-6)
    : Math.max(currentLastBarStart + currentTailDuration, currentLastBarStart + 1e-6);

  if (isFiniteNumber(oldEndSyncStart) && isFiniteNumber(desiredEndSyncStart)) {
    syncPoints.push({ start: oldEndSyncStart, reg: null });
    const endPointIndex = syncPoints.length - 1;
    const { leftBorder, rightBorder } = findMoveBorders(syncPoints, endPointIndex, bounds.min, virtualTimelineMax);
    const oldStart = oldEndSyncStart;
    const newStart = clampMove(desiredEndSyncStart, oldStart, leftBorder, rightBorder);

    if (Math.abs(newStart - oldStart) > 1e-9) {
      const oldLeftLen = oldStart - leftBorder;
      const newLeftLen = newStart - leftBorder;
      const leftScale = calcSafeScale(oldLeftLen, newLeftLen);
      const worstScale = Math.max(leftScale, 1 / leftScale);

      if (!isFiniteNumber(worstScale) || worstScale > 20) {
        if (debugEnabled) {
          console.warn("[sync-debug] skip end sync point move", {
            oldStart: roundDebug(oldStart),
            desiredStart: roundDebug(desiredEndSyncStart),
            clampedStart: roundDebug(newStart),
            leftBorder: roundDebug(leftBorder),
            rightBorder: roundDebug(rightBorder),
            leftScale: roundDebug(leftScale),
            worstScale: roundDebug(worstScale),
          });
        }
      } else {
        const borders = { leftBorder, rightBorder, oldStart, newStart };
        const scalingMin = bounds.min - 1e-6;
        const scalingMax = Math.max(bounds.max, virtualTimelineMax) + 1e-6;
        scaleAllInstrumentNotes(instruments, borders, scalingMin, scalingMax);
        scaleBeats(beats, borders, scalingMin, scalingMax);
        syncPoints[endPointIndex].start = newStart;
        bounds = getTimelineBounds(instruments, beats);
        if (debugEnabled) {
          console.log("[sync-debug] moved end sync point", {
            oldStart: roundDebug(oldStart),
            newStart: roundDebug(newStart),
            desiredStart: roundDebug(desiredEndSyncStart),
            leftScale: roundDebug(leftScale),
          });
        }
      }
    }
  }

  if (debugEnabled) {
    console.log("[sync-debug] done", {
      totalSyncPoints: syncPoints.length,
      appliedMoves: barsCount,
    });
  }

  return { beats, instruments, syncPoints };
}
