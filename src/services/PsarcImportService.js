import { editorService } from "@/EditorService";
import { projectStore } from "@/store/project";
import { getSongMetadata, getCoverDdsFromPsarc, getWemIdsForSong, getRocksmithXmlForArrangement } from "@/psarc";
import { ARRANGEMENT_ORDER } from "@/psarc/arrangements";
import { adjustPresetsForTrim, collectToneScheduleAndPresetsFromSng } from "@/psarc/tone-presets";
import { convertPsarcToGp5 } from "@/psarc/psarc-to-gp5";
import { ddsToPngDataUrl } from "@/utils/ddsToPng";
import { parseRocksmithXml } from "@/psarc/core/rocksmith-xml";
import { loadCodebook, wemToMp3, wemToMp3WithIntroDetection } from "@/utils/wemToMp3";
import { processExistingPreviewMp3 } from "@/utils/previewAudio";
import { scoreService } from "@/services/ScoreService";
import { importTrackToProject, resolveInstrumentTypeFromTrack } from "@/services/ScoreImportService";
import { applyImportChords } from "@/services/chords/ProjectChordService";
import { readPsarcLyricsTracks } from "@/services/psarc-lyrics";
import { extractAndAssignColors } from "@/utils/colorExtractor";
import { lightsFromSections, recolorLights } from "@/utils/lights";
import { songSections } from "@/utils/songSections";
import { applyPsarcSyncPoints as computePsarcSyncPoints } from "@/services/psarc-sync-points";
import { detectStartBeatShiftFromStarts, guessStartBeatShiftFromStarts, shiftSongEbeats } from "@/services/start-beat-shift";
import { t } from "@/i18n/t";
import { localizeError } from "@/i18n/errors";

function roundDebug(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 1000) / 1000;
}

/**
 * Convert CentOffset (cents) to frequency in Hz
 * Formula: frequency = 440 * 2^(centOffset/1200)
 * @param {string|number} centOffset - Cent offset from A4=440Hz (e.g., "-32" for 432Hz)
 * @returns {number} Frequency in Hz (default: 440)
 */
function centOffsetToHz(centOffset) {
  const cents = Number(centOffset);
  if (!Number.isFinite(cents) || cents === 0) return 440;
  // frequency = 440 * 2^(cents/1200)
  return 440 * Math.pow(2, cents / 1200);
}

function getEntryNames(psarc) {
  return Array.isArray(psarc?.entries) ? psarc.entries.map((e) => String(e?.name || "")) : [];
}

function findEntryNameCaseInsensitive(psarc, expectedName) {
  const expected = String(expectedName || "").toLowerCase();
  if (!expected) return null;
  const names = getEntryNames(psarc);
  const exact = names.find((name) => name === expectedName);
  if (exact) return exact;
  return names.find((name) => name.toLowerCase() === expected) || null;
}

async function getFileByPossibleNames(psarc, possibleNames) {
  for (const possibleName of possibleNames) {
    const resolvedName = findEntryNameCaseInsensitive(psarc, possibleName);
    if (!resolvedName) continue;
    const buf = await psarc.getFileData(resolvedName);
    if (buf && buf.length > 0) {
      return { name: resolvedName, buf };
    }
  }
  return null;
}

async function findWemInArchive(psarc, wemId, { preview = false } = {}) {
  const id = Number(wemId);
  if (!Number.isFinite(id)) return null;
  const idStr = String(id);
  const names = getEntryNames(psarc);
  const lowerToOriginal = new Map(names.map((name) => [name.toLowerCase(), name]));

  const candidates = preview
    ? [
        `audio/windows/${idStr}_preview.wem`,
        `audio/windows/${idStr}.wem`,
        `audio/mac/${idStr}_preview.wem`,
        `audio/mac/${idStr}.wem`,
      ]
    : [
        `audio/windows/${idStr}.wem`,
        `audio/mac/${idStr}.wem`,
      ];
  const byDirectPath = await getFileByPossibleNames(psarc, candidates);
  if (byDirectPath) return byDirectPath;

  const suffixes = preview
    ? [`/${idStr}_preview.wem`, `/${idStr}.wem`]
    : [`/${idStr}.wem`];
  for (const suffix of suffixes) {
    const matchedLower = Array.from(lowerToOriginal.keys()).find((name) => name.endsWith(suffix));
    if (!matchedLower) continue;
    const matchedName = lowerToOriginal.get(matchedLower);
    const buf = await psarc.getFileData(matchedName);
    if (buf && buf.length > 0) {
      return { name: matchedName, buf };
    }
  }

  return null;
}

function extractMeasureStartsFromRsSong(song) {
  if (!song || !Array.isArray(song.Ebeats)) return [];
  const starts = song.Ebeats
    .filter((ebeat) => Number.isFinite(ebeat?.Time) && Number.isFinite(ebeat?.Measure) && Number(ebeat.Measure) >= 0)
    .map((ebeat) => Number(ebeat.Time))
    .sort((a, b) => a - b);
  // Ebeat times are absolute song times, like the notes. (Adding the negative SongOffset when the
  // first ebeat is 0 moved the whole chart seconds early: 2 of 1,204 DLC, e.g. "The Lost Art of
  // Keeping a Secret", -8.61 s.)
  const unique = [];
  for (const time of starts) {
    if (!unique.length || Math.abs(unique[unique.length - 1] - time) > 1e-6) unique.push(time);
  }
  return unique;
}

function getFirstPlayableTimeFromRsSong(song) {
  const level = Array.isArray(song?.Levels) && song.Levels.length > 0 ? song.Levels[0] : null;
  const noteTimes = Array.isArray(level?.Notes) ? level.Notes.map((note) => Number(note?.Time)) : [];
  const chordTimes = Array.isArray(level?.Chords) ? level.Chords.map((chord) => Number(chord?.Time)) : [];
  const all = [...noteTimes, ...chordTimes].filter((time) => Number.isFinite(time) && time >= 0);
  if (!all.length) return null;
  return Math.min(...all);
}

function findBarByTime(barStarts, time) {
  const safeStarts = Array.isArray(barStarts) ? barStarts : [];
  if (!safeStarts.length || !Number.isFinite(time)) {
    return { barNumber: 1, barStartTime: Number(safeStarts[0] ?? 0) || 0 };
  }
  let idx = 0;
  for (let i = 0; i < safeStarts.length; i++) {
    if (safeStarts[i] <= time + 1e-9) idx = i;
    else break;
  }
  return { barNumber: idx + 1, barStartTime: safeStarts[idx] };
}

function findNearestBarToTime(barStarts, time) {
  const safeStarts = Array.isArray(barStarts) ? barStarts : [];
  if (!safeStarts.length || !Number.isFinite(time)) {
    return { barNumber: 1, barStartTime: Number(safeStarts[0] ?? 0) || 0 };
  }
  let bestIndex = 0;
  let bestDistance = Math.abs(safeStarts[0] - time);
  for (let i = 1; i < safeStarts.length; i++) {
    const distance = Math.abs(safeStarts[i] - time);
    if (distance < bestDistance - 1e-9) {
      bestDistance = distance;
      bestIndex = i;
    }
  }
  return { barNumber: bestIndex + 1, barStartTime: safeStarts[bestIndex] };
}

async function getAudioBlobDurationSeconds(blob) {
  if (!(blob instanceof Blob)) return null;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  const ctx = new AudioContextClass();
  try {
    const buffer = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(buffer.slice(0));
    return Number.isFinite(decoded?.duration) ? decoded.duration : null;
  } catch (_) {
    return null;
  } finally {
    if (typeof ctx.close === "function") {
      try {
        await ctx.close();
      } catch (_) {
        // Ignore close errors on browsers that auto-close contexts.
      }
    }
  }
}

/** Maps GP5 track DisplayName to arrangement key (for preset lookup). */
const TRACK_NAME_TO_ARRANGEMENT = {
  lead: "lead",
  "lead 1": "lead1",
  "lead 2": "lead2",
  "lead 3": "lead3",
  rhythm: "rhythm",
  "rhythm 1": "rhythm1",
  "rhythm 2": "rhythm2",
  "rhythm 3": "rhythm3",
  bass: "bass",
  "bass 1": "bass1",
  "bass 2": "bass2",
  "bass 3": "bass3",
  combo: "combo",
  "combo 1": "combo1",
  "combo 2": "combo2",
  "combo 3": "combo3",
  "combo 4": "combo4",
};

function resolveArrangementFromTrackName(trackName) {
  const key = String(trackName ?? "")
    .trim()
    .toLowerCase();
  if (!key) return null;
  return TRACK_NAME_TO_ARRANGEMENT[key] ?? key;
}

async function collectArrangementTimingFromXml(psarc, songKey, songInfo) {
  const order = ARRANGEMENT_ORDER;
  const declared = Array.isArray(songInfo?.arrangements)
    ? songInfo.arrangements.map((arr) => String(arr).toLowerCase())
    : [];
  const arranged = order.filter((arr) => declared.includes(arr));
  const candidates = arranged.length ? arranged : order;
  const arrangementTiming = [];
  let referenceMeasureStarts = [];
  let referenceEbeats = [];
  let referenceOffset = 0;
  let detectedCentOffset = null;

  for (const arrangement of candidates) {
    try {
      const xml = await getRocksmithXmlForArrangement(psarc, songKey, arrangement);
      if (!xml) continue;
      const parsed = parseRocksmithXml(xml);
      const starts = extractMeasureStartsFromRsSong(parsed);
      if (!referenceMeasureStarts.length && starts.length > 1) {
        referenceMeasureStarts = starts;
        // Keep the full ebeats of this reference arrangement so a start-beat shift can
        // rotate the SYNC grid by the same N as the GP5 — otherwise audio desyncs.
        referenceEbeats = Array.isArray(parsed?.Ebeats) ? parsed.Ebeats : [];
        referenceOffset = Number(parsed?.Offset ?? 0) || 0;
      }
      // Extract CentOffset if available
      if (parsed.CentOffset != null && detectedCentOffset == null) {
        const centOffsetStr = String(parsed.CentOffset || '0').trim();
        if (centOffsetStr && centOffsetStr !== '0') {
          detectedCentOffset = centOffsetStr;
        }
      }
      const firstPlayableTime = getFirstPlayableTimeFromRsSong(parsed);
      if (!Number.isFinite(firstPlayableTime)) continue;
      const firstPlayableBar = findBarByTime(starts, firstPlayableTime);
      arrangementTiming.push({
        arrangement,
        firstPlayableTime,
        firstPlayableBarNumber: firstPlayableBar.barNumber,
        firstPlayableBarStartTime: firstPlayableBar.barStartTime,
        measureStartsCount: starts.length,
      });
    } catch (_) {
      // Try next arrangement.
    }
  }

  if (!arrangementTiming.length) {
    if (!referenceMeasureStarts.length) {
      console.warn("[psarc-import] XML measure starts not found, fallback to SNG-derived starts");
    } else {
      console.warn("[psarc-import] XML first note/bar metrics not found, only measure starts extracted");
    }
    return {
      referenceMeasureStarts,
      referenceEbeats,
      referenceOffset,
      startBar1: { barNumber: 1, barStartTime: Number(referenceMeasureStarts[0] ?? 0) || 0 },
      arrangementTiming: [],
    };
  }

  const startBar1 = arrangementTiming.reduce((best, current) => {
    if (!best) return current;
    if (current.firstPlayableBarNumber < best.firstPlayableBarNumber) return current;
    if (current.firstPlayableBarNumber > best.firstPlayableBarNumber) return best;
    if (current.firstPlayableBarStartTime < best.firstPlayableBarStartTime) return current;
    return best;
  }, null);

  console.log("[psarc-import] XML arrangement timing", {
    candidates,
    arrangementsFound: arrangementTiming.length,
    referenceMeasureStartsCount: referenceMeasureStarts.length,
    startBar1: {
      arrangement: startBar1?.arrangement,
      barNumber: startBar1?.firstPlayableBarNumber,
      barStartTime: roundDebug(startBar1?.firstPlayableBarStartTime),
      firstPlayableTime: roundDebug(startBar1?.firstPlayableTime),
    },
    arrangements: arrangementTiming.map((item) => ({
      arrangement: item.arrangement,
      firstPlayableTime: roundDebug(item.firstPlayableTime),
      firstPlayableBarNumber: item.firstPlayableBarNumber,
      firstPlayableBarStartTime: roundDebug(item.firstPlayableBarStartTime),
      measureStartsCount: item.measureStartsCount,
    })),
  });

  return {
    referenceMeasureStarts,
    startBar1: {
      barNumber: startBar1?.firstPlayableBarNumber ?? 1,
      barStartTime: Number(startBar1?.firstPlayableBarStartTime ?? referenceMeasureStarts[0] ?? 0) || 0,
      arrangement: startBar1?.arrangement ?? null,
      firstPlayableTime: Number(startBar1?.firstPlayableTime ?? 0) || 0,
    },
    arrangementTiming,
    referenceEbeats,
    referenceOffset,
    centOffset: detectedCentOffset,
  };
}

function applyPsarcSyncPoints(originalMeasureStarts) {
  // Algorithm lives in @/services/psarc-sync-points (shared with the headless
  // verifier). Keep this a thin store<->core adapter; do not re-inline the logic.
  const beats = projectStore.getBeats();
  const instruments = projectStore.getInstruments();
  const { beats: nextBeats, syncPoints } = computePsarcSyncPoints({
    beats,
    instruments,
    originalMeasureStarts,
  });
  projectStore.setBeats(nextBeats);
  projectStore.setMultiSyncPoints(syncPoints);
}

/**
 * Main function to import PSARC file
 * @param {Object} params - Import parameters
 * @param {Object} params.psarc - PSARC instance
 * @param {Uint8Array} params.psarcRawBytes - Raw PSARC bytes
 * @param {string} params.songKey - Song key
 * @param {Object} params.song - Song info
 * @param {Object} params.metadata - Optional metadata
 * @param {string} params.coverDataUrl - Optional cover image data URL
 * @param {boolean} params.cutSilence - Whether to cut silence (default: true)
 * @param {boolean} params.twoFilesMode - Whether import uses a second PSARC for audio
 * @param {Object|null} params.audioPsarc - Optional second PSARC used for audio files
 * @param {import('@/platform/types.js').PsarcImportHooks} [params.hooks] Platform lifecycle hooks (from `$platform.psarcImport`); must not reference Electron inside this module.
 * @param {(message: string) => void} [params.onProgress] current step, for the "Processing..." dialog
 * @returns {Promise<{ mixFile: File|null, songKey: string }>} the "Full song" track (input of a stem split, made afterwards by src/components/StemSplit.vue)
 */
export async function importPsarc({
  psarc,
  psarcRawBytes,
  songKey,
  song,
  metadata: payloadMetadata,
  coverDataUrl,
  cutSilence = true,
  twoFilesMode = false,
  audioPsarc = null,
  startBeatShift = 0,
  hooks = {},
  onProgress,
}) {
  /** @type {File|null} the "Full song" track, once the main WEM is decoded */
  let mixFile = null;
  try {
    onProgress?.(t("psarc.progress.readingSong"));
    // Clear existing project
    editorService.clear();
    projectStore.setBeats([]);
    projectStore.setBeatsOriginal([]);
    projectStore.setMultiSyncPoints([]);

    // Metadata: use payload from modal or fetch
    const metadata = payloadMetadata || await getSongMetadata(psarc, songKey);
    if (metadata) {
      const normalizedMetadata = {
        title: String(metadata.title || ""),
        artist: String(metadata.artist || ""),
        album: String(metadata.album || ""),
        year: String(metadata.year || ""),
        seconds: Number(metadata.seconds ?? 0),
        credits: String(metadata.credits || ""),
      };
      console.log("[psarc-import] metadata candidate", {
        songKey,
        source: payloadMetadata ? "modal-payload" : "manifest-utils",
        hasTitle: Boolean(normalizedMetadata.title),
        hasArtist: Boolean(normalizedMetadata.artist),
        hasAlbum: Boolean(normalizedMetadata.album),
        year: normalizedMetadata.year || null,
        seconds: Number.isFinite(normalizedMetadata.seconds) ? normalizedMetadata.seconds : null,
      });
      projectStore.updateMeta({
        title: normalizedMetadata.title,
        artist: normalizedMetadata.artist,
        album: normalizedMetadata.album,
        year: normalizedMetadata.year,
        seconds: Math.round(normalizedMetadata.seconds).toString(),
        credits: normalizedMetadata.credits,
      });
    } else {
      console.warn("[psarc-import] metadata is null", { songKey });
    }

    // Cover: use payload from modal or extract DDS from psarc and convert
    let finalCoverDataUrl = null;
    if (coverDataUrl) {
      projectStore.setCoverImage(coverDataUrl);
      finalCoverDataUrl = coverDataUrl;
    } else {
      const ddsBuf = await getCoverDdsFromPsarc(psarc, songKey);
      if (ddsBuf && ddsBuf.length > 0) {
        try {
          const dataUrl = await ddsToPngDataUrl(ddsBuf);
          projectStore.setCoverImage(dataUrl);
          finalCoverDataUrl = dataUrl;
        } catch (e) {
          console.warn("Failed to convert DDS cover:", e.message);
        }
      }
    }

    // Extract colors from cover and assign to lights
    if (finalCoverDataUrl) {
      try {
        const colors = await extractAndAssignColors(finalCoverDataUrl);
        if (colors.palette?.length) {
          projectStore.updateMeta({ lights: recolorLights(projectStore.getMetaSnapshot().lights, colors.palette) });
        }
      } catch (e) {
        // Ignore cover color extraction failures: not critical for import.
      }
    }
    
    const xmlTiming = await collectArrangementTimingFromXml(psarc, songKey, song);
    let referenceMeasureStarts = xmlTiming.referenceMeasureStarts;

    // Start-beat fix: a squeezed first bar means the authored grid is rotated relative to
    // the music (notes play right, but bar lines / metronome / partitura / audio-sync are
    // off). The fix is a whole-beat rotation of the bar starts, decided HERE (before audio
    // trim + GP5 conversion) so the GP5, the sync grid and cutSilence all see the same grid.
    // Amount is a human call: explicit `startBeatShift` (import modal) or the dialog hook
    // (browser/Electron). Headless/node has neither, so import stays untouched.
    let startBeatShiftBeats = Math.trunc(Number(startBeatShift) || 0);
    if (startBeatShiftBeats === 0 && typeof hooks.confirmStartBeatShift === "function") {
      const detection = detectStartBeatShiftFromStarts(referenceMeasureStarts);
      if (detection?.squeezed) {
        const guessBeats = guessStartBeatShiftFromStarts(
          referenceMeasureStarts,
          xmlTiming?.startBar1?.firstPlayableTime,
        );
        const decision = await hooks.confirmStartBeatShift({ ratio: detection.ratio, guessBeats });
        if (decision?.apply) startBeatShiftBeats = Math.trunc(Number(decision.beats) || 0);
      }
    }
    // Rotate the SYNC grid (XML reference ebeats) by the same N, so it matches the GP5 the
    // conversion will rotate. Without this the audio desyncs from notes/metronome.
    let effectiveStartBar1 = xmlTiming?.startBar1;
    if (startBeatShiftBeats !== 0 && Array.isArray(xmlTiming?.referenceEbeats) && xmlTiming.referenceEbeats.length) {
      const rotated = shiftSongEbeats(xmlTiming.referenceEbeats, startBeatShiftBeats);
      const rotatedStarts = extractMeasureStartsFromRsSong({ Ebeats: rotated, Offset: xmlTiming.referenceOffset });
      if (rotatedStarts.length > 1) {
        referenceMeasureStarts = rotatedStarts;
        // First-playable bar moves with the grid; recompute it for the cutSilence metrics.
        const fp = Number(xmlTiming?.startBar1?.firstPlayableTime ?? 0) || 0;
        const bar = findBarByTime(referenceMeasureStarts, fp);
        effectiveStartBar1 = { ...xmlTiming.startBar1, barNumber: bar.barNumber, barStartTime: bar.barStartTime };
      }
      console.log("[psarc-import] start-beat shift", { beats: startBeatShiftBeats });
    }

    // Extract detune frequency from CentOffset
    const centOffset = xmlTiming.centOffset;
    const detuneHz = centOffset ? centOffsetToHz(centOffset) : 440;
    if (centOffset) {
      console.log("[psarc-import] Detected detune", {
        centOffset,
        frequencyHz: roundDebug(detuneHz),
      });
    }

    // Get full song MP3 and preview MP3.
    // In two-files mode we still parse song data from main PSARC,
    // but audio (.wem) is read from songs.psarc.
    if (twoFilesMode && !audioPsarc) {
      throw new Error(t("psarc.errors.twoFilesNeedsSongs"));
    }
    const audioSourcePsarc = (twoFilesMode && audioPsarc) ? audioPsarc : psarc;
    const { mainWemId, previewWemId, mainVolumeDb } = await getWemIdsForSong(psarc, songKey, audioSourcePsarc);
    console.log("[psarc-import] mainVolumeDb for presets", {
      songKey,
      mainVolumeDb,
      mainVolumeDbType: typeof mainVolumeDb,
      twoFilesMode,
      willUseAsTrackVolumeDb: mainVolumeDb ?? 0,
    });
    onProgress?.(t("psarc.progress.convertingAudio"));
    const codebook = await loadCodebook();

    // Convert and add full song MP3 and preview MP3 in parallel
    const audioPromises = [];
    let finalCutSeconds = 0;
    let barsToTrimBeforeGp5 = 0;
    let importedMainMp3DurationSeconds = null;
    if (mainWemId != null) {
      audioPromises.push(
        findWemInArchive(audioSourcePsarc, mainWemId).then(async (mainWem) => {
          const mainBuf = mainWem?.buf || null;
          if (mainBuf && mainBuf.length > 0) {
            console.log("[psarc-import] main wem resolved", {
              wemId: mainWemId,
              path: mainWem?.name || null,
              source: twoFilesMode ? "songs.psarc" : "main psarc",
            });
            const detection = await wemToMp3WithIntroDetection(mainBuf, codebook, {
              threshold: 0.02,
              minActiveMs: 100,
            });
            const introSilenceEndSeconds = Number(detection.introSilenceEndSeconds ?? 0);
            console.log(`[psarc-import] Intro silence ends at ${introSilenceEndSeconds.toFixed(3)}s (threshold: 2%)`);

            let mp3Blob = detection.mp3Blob;
            if (cutSilence) {
              const delta1 = Math.max(introSilenceEndSeconds - 0.1, 0);
              const startBar1 = Number(effectiveStartBar1?.barNumber ?? 1) || 1;
              const delta2 = Number(effectiveStartBar1?.barStartTime ?? 0) || 0;
              const nearestByDelta1 = findNearestBarToTime(referenceMeasureStarts, delta1);
              const startBar2 = nearestByDelta1.barNumber;
              const delta3 = nearestByDelta1.barStartTime;

              const cutCandidates = [delta1, delta2, delta3].filter((value) => Number.isFinite(value) && value >= 0);
              finalCutSeconds = cutCandidates.length ? Math.min(...cutCandidates) : 0;
              barsToTrimBeforeGp5 = Math.max(0, Math.min(startBar1, startBar2) - 1);

              console.log("[psarc-import] cut silence metrics", {
                introSilenceEndSeconds: roundDebug(introSilenceEndSeconds),
                delta1: roundDebug(delta1),
                startBar1,
                delta2: roundDebug(delta2),
                startBar2,
                delta3: roundDebug(delta3),
                cutCandidates: cutCandidates.map(roundDebug),
                finalCutSeconds: roundDebug(finalCutSeconds),
                barsToTrimBeforeGp5,
              });

              const trimmed = await wemToMp3WithIntroDetection(mainBuf, codebook, {
                threshold: 0.02,
                minActiveMs: 100,
                trimStartSeconds: finalCutSeconds,
              });
              if (trimmed?.mp3Blob) {
                mp3Blob = trimmed.mp3Blob;
              }
              console.log("[psarc-import] full audio trimmed", {
                requestedCutSeconds: roundDebug(finalCutSeconds),
                originalDurationSeconds: roundDebug(trimmed?.originalDurationSeconds),
                trimmedDurationSeconds: roundDebug(trimmed?.trimmedDurationSeconds),
              });
            } else {
              console.log("[psarc-import] cut silence disabled; importing full audio without trim");
            }

            const audioFile = new File([mp3Blob], `${songKey}_full.mp3`, { type: 'audio/mpeg' });
            projectStore.addAudio(audioFile, 'Full song');
            mixFile = audioFile;
            if (hooks.onAfterMainAudioImported) {
              await hooks.onAfterMainAudioImported({
                songKey,
                audioFile,
                mp3Blob,
                cutSilence,
                twoFilesMode,
              });
            }

            const decodedDuration = await getAudioBlobDurationSeconds(audioFile);
            importedMainMp3DurationSeconds = Number.isFinite(decodedDuration)
              ? decodedDuration
              : Number(detection?.trimmedDurationSeconds ?? null);
            console.log("[psarc-import] main mp3 duration", {
              decodedDurationSeconds: roundDebug(decodedDuration),
              fallbackDurationSeconds: roundDebug(detection?.trimmedDurationSeconds),
              chosenDurationSeconds: roundDebug(importedMainMp3DurationSeconds),
            });
          } else {
            console.warn("[psarc-import] main wem not found in archive", {
              wemId: mainWemId,
              source: twoFilesMode ? "songs.psarc" : "main psarc",
            });
          }
        })
      );
    } else {
      console.warn("[psarc-import] mainWemId is null, full song audio import skipped");
    }
    
    if (previewWemId != null) {
      audioPromises.push(
        findWemInArchive(audioSourcePsarc, previewWemId, { preview: true }).then(async (previewWem) => {
          const previewBuf = previewWem?.buf || null;
          if (previewBuf && previewBuf.length > 0) {
            console.log("[psarc-import] preview wem resolved", {
              wemId: previewWemId,
              path: previewWem?.name || null,
              source: twoFilesMode ? "songs.psarc" : "main psarc",
            });
            const previewMp3Blob = await wemToMp3(previewBuf, codebook);
            const rawPreviewFile = new File([previewMp3Blob], 'preview.mp3', { type: 'audio/mpeg' });
            try {
              const processed = await processExistingPreviewMp3(rawPreviewFile);
              console.log("[psarc-import] preview processed", {
                appliedFadeIn: processed.appliedFadeIn,
                appliedFadeOut: processed.appliedFadeOut,
                targetPeakDb: processed.targetPeakDb,
              });
              projectStore.setPreviewAudio(processed.file);
            } catch (previewProcessError) {
              console.warn("[psarc-import] preview process failed, using raw preview", previewProcessError);
              projectStore.setPreviewAudio(rawPreviewFile);
            }
          } else {
            console.warn("[psarc-import] preview wem not found in archive", {
              wemId: previewWemId,
              source: twoFilesMode ? "songs.psarc" : "main psarc",
            });
          }
        })
      );
    }
    
    // Wait for audio conversion (can run in parallel with GP5 conversion)
    await Promise.all(audioPromises);
    if (Number.isFinite(importedMainMp3DurationSeconds)) {
      const manifestSeconds = Math.max(0, Math.round(importedMainMp3DurationSeconds));
      projectStore.updateMeta({ seconds: String(manifestSeconds) });
      console.log("[psarc-import] manifest seconds updated from imported mp3", {
        exactDurationSeconds: roundDebug(importedMainMp3DurationSeconds),
        manifestSeconds,
      });
    } else {
      console.warn("[psarc-import] main mp3 duration is unavailable, keeping manifest seconds unchanged");
    }
    
    onProgress?.(t("psarc.progress.readingTones"));
    const trackVolumeDbForPresets = mainVolumeDb ?? 0;
    const { presetsByArrangement } = await collectToneScheduleAndPresetsFromSng(psarc, songKey, song, trackVolumeDbForPresets);

    const adjustedPresetsByArrangement = {};
    for (const [arr, presets] of Object.entries(presetsByArrangement)) {
      adjustedPresetsByArrangement[arr] = adjustPresetsForTrim(presets ?? [], cutSilence, finalCutSeconds);
    }
    if (cutSilence && finalCutSeconds > 0) {
      const totalCount = Object.values(adjustedPresetsByArrangement).reduce((sum, p) => sum + (p?.length ?? 0), 0);
      console.log("[psarc-import] presets timestamps adjusted after intro trim", {
        finalCutSeconds: roundDebug(finalCutSeconds),
        arrangements: Object.keys(adjustedPresetsByArrangement),
        presetsCount: totalCount,
      });
    }

    // Convert PSARC to GP5 format
    if (!psarcRawBytes) {
      throw new Error(t("psarc.errors.noRawBytes"));
    }
    
    onProgress?.(t("psarc.progress.buildingNotation"));
    // startBeatShiftBeats was decided early (before audio trim) so every grid agrees.
    const { gp5Bytes, originalMeasureStarts, trimmedLeadingBars } = await convertPsarcToGp5(
      psarcRawBytes,
      `${songKey}.psarc`,
      {
        songKey,
        trimLeadingBars: cutSilence ? barsToTrimBeforeGp5 : 0,
        startBeatShift: startBeatShiftBeats,
      }
    );
    
    // Store GP5 file
    const gp5Blob = new Blob([gp5Bytes], { type: 'application/octet-stream' });
    const gp5File = new File([gp5Blob], 'score.gp5', { type: 'application/octet-stream' });
    projectStore.setScoreFile(gp5File, 'score.gp5');

    let chords = null;
    const gp5ArrayBuffer = gp5Bytes.buffer.slice(
      gp5Bytes.byteOffset,
      gp5Bytes.byteOffset + gp5Bytes.byteLength
    );

    try {
      // Load once with all tracks so tickCache is available for every arrangement.
      await scoreService.loader.loadScore(gp5ArrayBuffer, [-1]);

      const score = scoreService.loader.getScore();

      if (!score || !score.tracks || score.tracks.length === 0) {
        throw new Error(t("psarc.errors.noTracksInGp5"));
      }

      // Chord names (src/services/chords): Rocksmith names its chord shapes; guitars keep shapes, with the
      // sounding name beside them off E standard; found chords fill the rest. Before the parts are made.
      const chordPass = applyImportChords(
        score,
        score.tracks.map((track, index) => ({
          trackIndexes: [index],
          type: resolveInstrumentTypeFromTrack(track, track.name || ''),
        }))
      );
      chords = chordPass.summary;
      if (chordPass.scoreFile) projectStore.setScoreFile(chordPass.scoreFile, 'score.gp');
      
      // Process each track
      for (let i = 0; i < score.tracks.length; i++) {
        const track = score.tracks[i];
        const trackName = track.name || `Track ${i + 1}`;
        const instrumentType = resolveInstrumentTypeFromTrack(track, trackName);

        onProgress?.(t("psarc.progress.importingTrack", { name: trackName, index: i + 1, count: score.tracks.length }));
        const arrangement = resolveArrangementFromTrackName(trackName);
        const trackPresets =
          (arrangement && adjustedPresetsByArrangement[arrangement]) ??
          adjustedPresetsByArrangement["lead"] ??
          adjustedPresetsByArrangement["bass"] ??
          Object.values(adjustedPresetsByArrangement)[0] ??
          [];

        // The capo comes from the GP5 staff (rs-to-score writes the frets relative to it): importTrackToProject.
        await importTrackToProject({
          source: gp5ArrayBuffer,
          trackIndex: i,
          instrumentType,
          trackName,
          presets: trackPresets,
          hz: detuneHz,
          audioIds: [],
          useLoadedScore: true,
        });
      }
    } finally {
      scoreService.loader.clear();
    }
    
    // convertPsarcToGp5 returns its starts without the trimmed bars already; only the reference grid is cut here.
    const sourceMeasureStarts = referenceMeasureStarts.length
      ? referenceMeasureStarts.slice(cutSilence ? trimmedLeadingBars : 0)
      : originalMeasureStarts;
    const effectiveMeasureStarts = sourceMeasureStarts.map((time) => Math.max(0, Number(time) - (cutSilence ? finalCutSeconds : 0)));
    applyPsarcSyncPoints(effectiveMeasureStarts);

    onProgress?.(t("psarc.progress.readingLyrics"));
    // Lyrics: SNG vocals are already in audio time; only the intro cut moves them.
    const lyricsTracks = await readPsarcLyricsTracks(psarc, songKey, {
      timeOffset: cutSilence ? -finalCutSeconds : 0,
      audioIds: [],
    });
    lyricsTracks.forEach((track) => projectStore.addLyricsTrack(track));
    // The lights cut at the song's sections, primary and secondary swapped in a chorus (owner, 2026-11-14)
    const sections = songSections(projectStore.getInstruments());
    if (sections.length > 1) projectStore.updateMeta({ lights: lightsFromSections(projectStore.getMetaSnapshot().lights, sections) });
    console.log("[psarc-import] lyrics", {
      tracks: lyricsTracks.map((t) => ({ name: t.name, lang: t.lang, lines: t.lines.length })),
    });

    if (hooks.onImportComplete) {
      await hooks.onImportComplete({
        songKey,
        song,
        metadata: payloadMetadata ?? null,
        cutSilence,
      });
    }
    return { mixFile, songKey, chords };
  } catch (error) {
    console.error('PSARC import error:', error);
    // Coded errors of src/psarc / src/sng (Node-safe, no translator there) in the editor's language.
    throw localizeError(error);
  }
}
