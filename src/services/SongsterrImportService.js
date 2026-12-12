import { editorService } from "@/EditorService";
import { projectStore } from "@/store/project";
import { scoreService } from "@/services/ScoreService";
import { importTrackToProject } from "@/services/ScoreImportService";
import { applyPsarcSyncPoints as computeSyncPoints } from "@/services/psarc-sync-points";
import { coverToPngDataUrl, applyCoverColorsToLights } from "@/services/AlbumLookupService";
import { lightsFromSections } from "@/utils/lights";
import { songSections } from "@/utils/songSections";
import { makeAutoPreview } from "@/services/PreviewService";
import { buildSongsterrPresets } from "@/songsterr/tones";
import { refreshSongLength } from "@/services/SongLengthService";
import { songsterrLyricsTrack } from "@/songsterr/lyrics";
import { sheetLyricSyllables } from "@/services/sheet/sheetLyrics";
import { INSTRUMENT_TYPE, isStringInstrumentType } from "@/constants/instrumentTypes";
import { applyImportChords } from "@/services/chords/ProjectChordService";
import { t } from "@/i18n/t";

/** Manifest instrument codes the editor and the game share (src/constants/instrumentTypes.js). */
const KIND_BY_TYPE = {
  [INSTRUMENT_TYPE.PIANO]: "piano",
  [INSTRUMENT_TYPE.GUITAR]: "guitar",
  [INSTRUMENT_TYPE.BASS]: "bass",
  [INSTRUMENT_TYPE.DRUMS]: "drums",
};

/**
 * Library preview (preview.mp3) cut from the recording at the first chorus, or a
 * third into the song when no chorus is marked. Songsterr ships no preview, and
 * the song selector plays nothing without one. Never fails the import.
 *
 * @param {Blob[]} audioFiles - the full recording, or the song's tracks (mixed first); project timeline = recording time
 * @param {number} durationSeconds
 */
async function applyAutoPreview(audioFiles, durationSeconds) {
  try {
    const { file, start, fromChorus } = await makeAutoPreview(audioFiles, durationSeconds);
    projectStore.setPreviewAudio(file);
    console.log("[songsterr-import] preview generated", { start, fromChorus });
  } catch (error) {
    console.warn("[songsterr-import] preview skipped:", error);
  }
}

/**
 * Lyrics track from the syllables the main process read off the vocal track
 * (src/songsterr/lyrics.js), or null. Never fails the import.
 *
 * @param {object|null} lyrics - prepared.lyrics
 * @param {number[]} scoreBarStarts - bar starts before sync
 * @param {number[]} recordingBarStarts - prepared.measureStarts
 * @param {number[]} audioIds
 */
function songsterrLyricsTrackOf(lyrics, scoreBarStarts, recordingBarStarts, audioIds) {
  if (!lyrics?.syllables?.length) return null;
  try {
    return songsterrLyricsTrack({
      name: lyrics.name,
      syllables: lyrics.syllables,
      scoreBarStarts,
      recordingBarStarts,
      audioIds,
    });
  } catch (error) {
    console.warn("[songsterr-import] lyrics skipped:", error);
    return null;
  }
}

/**
 * Album name/year and cover found by the main process (album-lookup.js), plus
 * stage light colours from the cover — same as the PSARC import does.
 * Nothing here may fail the import.
 */
async function applyAlbumAndCover(prepared) {
  if (prepared.album?.name) {
    projectStore.updateMeta({
      album: String(prepared.album.name),
      year: prepared.album.year ? String(prepared.album.year) : "",
    });
  }

  if (!prepared.cover?.bytes) return;

  try {
    const dataUrl = await coverToPngDataUrl(prepared.cover.bytes, prepared.cover.mime);
    projectStore.setCoverImage(dataUrl);
    await applyCoverColorsToLights(dataUrl);
  } catch (error) {
    console.warn("[songsterr-import] cover skipped:", error);
  }
}

/**
 * Import a Songsterr song into the editor (Full edition).
 *
 * This half is source-neutral: everything Songsterr/YouTube-specific already
 * happened in the Electron main process (electron/songsterr-ipc.cjs), which hands
 * over a GP file, the recording and one audio time per bar. From here on it is
 * the same flow as the PSARC import — the recording as one "Full song" track,
 * parts through importTrackToProject, bars warped onto the recording by the
 * shared sync-points core. Stems are made afterwards, in the background
 * (src/components/StemSplit.vue replaces the mix with them).
 *
 * @param {object} params
 * @param {object} params.prepared - result of musicEditorShell.songsterr.prepare()
 * @param {Array<{ label: string, type: number, partIds: number[], hands?: Array<string|null> }>} params.parts
 *   one entry per part; several partIds = tracks merged note by note (piano hands, split drums);
 *   guitars and basses merged by bars are one track here (barMerge.js). `hands`: the hand picked per track of a
 *   keys part ("R" / "L" / null, same order as `partIds`; ImportSongsterr.vue)
 * @param {Array<{ file: File, name: string }>|null} [params.audioFiles] - "Use my audio files"
 *   (ImportSongsterr.vue), in track order: one file is the "Full song", several keep their names (stems).
 *   Null: the downloaded recording (`prepared.mp3Bytes`)
 * @param {import('@/platform/types.js').PsarcImportHooks} [params.hooks] - `$platform.psarcImport`
 * @param {(message: string) => void} [params.onProgress]
 * @returns {Promise<{ mixFile: File|null, songKey: string, chords: object }>} the "Full song" track (input of a
 *   stem split; null with several own tracks) and the chord pass summary (src/services/chords: App asks whether
 *   found chords stay)
 */
export async function importSongsterr({
  prepared,
  parts,
  audioFiles = null,
  hooks = {},
  onProgress = () => {},
}) {
  const ownFiles = Array.isArray(audioFiles) ? audioFiles.filter((entry) => entry?.file instanceof Blob) : [];
  if (!prepared?.gpBytes || (!ownFiles.length && !prepared?.mp3Bytes)) {
    throw new Error(t("songsterr.errors.nothingPrepared"));
  }
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new Error(t("songsterr.errors.noParts"));
  }

  editorService.clear();
  projectStore.setBeats([]);
  projectStore.setBeatsOriginal([]);
  projectStore.setMultiSyncPoints([]);

  const { song, clip } = prepared;
  // No `seconds` from the clip: its last bar point is not the end of the recording (It's My Life: 274 s on a
  // 224.5 s recording, game T-259). The recording is measured below.
  projectStore.updateMeta({
    title: String(song?.title || ""),
    artist: String(song?.artist || ""),
  });
  onProgress(t("songsterr.progress.coverAndAlbum"));
  await applyAlbumAndCover(prepared);

  const songKey = `songsterr_${song?.songId ?? "song"}`;
  // The recording: the download, or the user's own file(s) as they are (the save encodes them to Ogg).
  let audioFile = null;
  if (ownFiles.length > 1) {
    // The song's tracks, in the order of the list; the names are the author's (song data, not translated).
    ownFiles.forEach((entry, index) => projectStore.addAudio(entry.file, String(entry.name || "").trim() || `Track ${index + 1}`));
  } else {
    audioFile = ownFiles.length
      ? ownFiles[0].file
      : new File([new Blob([prepared.mp3Bytes], { type: "audio/mpeg" })], `${songKey}_full.mp3`, { type: "audio/mpeg" });
    // Saved into the song: stays English (docs/architecture/localization.md).
    projectStore.addAudio(audioFile, "Full song");
  }
  const { seconds: songSeconds } = await refreshSongLength();
  if (audioFile && hooks.onAfterMainAudioImported) {
    await hooks.onAfterMainAudioImported({
      songKey,
      audioFile,
      mp3Blob: audioFile,
      cutSilence: false,
    });
  }

  const gpBytes = prepared.gpBytes instanceof Uint8Array ? prepared.gpBytes : new Uint8Array(prepared.gpBytes);
  const gpFile = new File([gpBytes], "score.gp", { type: "application/octet-stream" });
  projectStore.setScoreFile(gpFile, "score.gp");
  const gpArrayBuffer = gpBytes.buffer.slice(gpBytes.byteOffset, gpBytes.byteOffset + gpBytes.byteLength);

  const scoreIndexByPartId = new Map((prepared.tracks || []).map((track) => [track.partId, track.scoreIndex]));
  const trackByPartId = new Map((prepared.tracks || []).map((track) => [track.partId, track]));
  let chords = null;
  let lyricsTrack = null;

  try {
    // Load once with every track, so merged parts can render several at a time.
    onProgress(t("songsterr.progress.loadingScore"));
    await scoreService.loader.loadScore(gpArrayBuffer, [-1]);

    // Chord names before the parts are made, so their notes and sheets carry them (src/services/chords).
    const chordPass = applyImportChords(
      scoreService.loader.getScore(),
      parts.map((part) => ({ trackIndexes: part.partIds.map((partId) => scoreIndexByPartId.get(partId)), type: part.type })),
      {
        extraSources: prepared.chordSources || [],
        // Songsterr frets are relative to the capo; the score has no staff capo.
        extraCapoByTrack: new Map((prepared.tracks || []).map((track) => [track.scoreIndex, Number(track.capo) || 0])),
      }
    );
    chords = chordPass.summary;
    if (chordPass.scoreFile) projectStore.setScoreFile(chordPass.scoreFile, "score.gp");

    // The lyrics before the parts too: every part's sheet shows them with its notes
    // (src/services/sheet/sheetLyrics.js). Bar starts on the score's own tempo, before the bars are warped.
    const loadedScoreBarStarts = scoreService.extractor
      .extractBeats(scoreService.loader.getScore(), scoreService.loader.getApi()?.tickCache)
      .map((bar) => Number(bar?.data?.[0]));
    lyricsTrack = songsterrLyricsTrackOf(prepared.lyrics, loadedScoreBarStarts, prepared.measureStarts, []);
    const sheetLyrics = lyricsTrack ? sheetLyricSyllables({ tracks: [lyricsTrack] }) : null;

    for (const [index, part] of parts.entries()) {
      onProgress(t("songsterr.progress.part", { index: index + 1, count: parts.length, name: part.label }));

      const trackIndexes = part.partIds.map((partId) => scoreIndexByPartId.get(partId));
      if (trackIndexes.some((value) => !Number.isInteger(value))) {
        throw new Error(t("songsterr.errors.trackNotInScore", { name: part.label }));
      }

      // Guitars and basses merged by bars arrive as one track with their sounds in order (barMerge.js);
      // parts merged note by note (piano hands, split drums) take the sounds of their first track.
      const headTrack = trackByPartId.get(part.partIds[0]);
      const presets = buildSongsterrPresets({
        schedule: headTrack?.sounds,
        kind: KIND_BY_TYPE[part.type],
        trackName: headTrack?.name || part.label,
      });

      const { instrumentIndex } = await importTrackToProject({
        source: gpArrayBuffer,
        trackIndex: trackIndexes[0],
        trackIndexes: trackIndexes.length > 1 ? trackIndexes : null,
        // Keys: the hands the author picked (no guess by name or pitch); other parts have none.
        trackHands: part.type === INSTRUMENT_TYPE.PIANO && Array.isArray(part.hands) ? part.hands : null,
        instrumentType: part.type,
        // Songsterr frets are relative to the capo; the score has no staff capo.
        extraCapo: headTrack?.capo || 0,
        trackName: part.label,
        presets,
        audioIds: [],
        useLoadedScore: true,
        sheetLyrics,
      });

      // Keyboards and drums have no strings; alphaTab reports a made-up guitar tuning.
      if (!isStringInstrumentType(part.type) && projectStore._instruments[instrumentIndex]) {
        projectStore._instruments[instrumentIndex].tuning = [];
      }
    }
  } finally {
    scoreService.loader.clear();
  }

  onProgress(t("songsterr.progress.fittingBars"));
  const { beats: nextBeats, syncPoints } = computeSyncPoints({
    beats: projectStore.getBeats(),
    instruments: projectStore.getInstruments(),
    originalMeasureStarts: prepared.measureStarts,
  });
  projectStore.setBeats(nextBeats);
  projectStore.setMultiSyncPoints(syncPoints);

  if (lyricsTrack) {
    projectStore.addLyricsTrack(lyricsTrack);
    console.log("[songsterr-import] lyrics", { track: lyricsTrack.name, lines: lyricsTrack.lines.length });
  }

  // The lights cut at the song's sections, primary and secondary swapped in a chorus (owner, 2026-11-14)
  const sections = songSections(projectStore.getInstruments());
  if (sections.length > 1) projectStore.updateMeta({ lights: lightsFromSections(projectStore.getMetaSnapshot().lights, sections) });

  onProgress(t("songsterr.progress.cuttingPreview"));
  await applyAutoPreview(audioFile ? [audioFile] : ownFiles.map((entry) => entry.file), songSeconds ?? clip?.endsAt);
  return { mixFile: audioFile, songKey, chords };
}
