/**
 * Builds the project from an importer's song draft (songDraft.js, docs/architecture/importers.md): the recording, the
 * score, the parts, the bars fitted to the recording, lyrics, lights and preview.
 */
import { toRaw } from "vue";
import { editorService } from "@/EditorService";
import { projectStore } from "@/store/project";
import { scoreService } from "@/services/ScoreService";
import { importTrackToProject } from "@/services/ScoreImportService";
import { fitToRecording } from "@/services/fit-to-recording";
import { applyImportChords, scoreToFile } from "@/services/chords/ProjectChordService";
import { draftTimesOnEveryPass, lyricsOnEveryPass, playedBarStarts } from "@/services/scoreRepeats";
import { applyCoverColorsToLights, coverToPngDataUrl, findAlbumAndCover } from "@/services/AlbumLookupService";
import { makeAutoPreview } from "@/services/PreviewService";
import { processExistingPreviewMp3 } from "@/utils/previewAudio";
import { audioFileSeconds, refreshSongLength } from "@/services/SongLengthService";
import { sheetLyricSyllables } from "@/services/sheet/sheetLyrics";
import { lightsFromSections } from "@/utils/lights";
import { songSections } from "@/utils/songSections";
import { isStringInstrumentType } from "@/constants/instrumentTypes";
import { importerError } from "./packageFormat";
import { t } from "@/i18n/t";

/** Album, year and cover as Song info → Find cover gives them, for an importer whose service has none. */
async function applyFoundAlbum({ artist, title }) {
  try {
    const found = await findAlbumAndCover({ artist, title });
    if (!found) return;
    projectStore.updateMeta({ album: found.album, year: found.year });
    if (!found.cover) return;
    projectStore.setCoverImage(found.cover);
    await applyCoverColorsToLights(found.cover);
  } catch (error) {
    console.warn("[importers] album skipped:", error);
  }
}

async function applyCover(cover) {
  if (!cover) return;
  try {
    const dataUrl = await coverToPngDataUrl(new Uint8Array(await cover.arrayBuffer()), cover.type);
    projectStore.setCoverImage(dataUrl);
    await applyCoverColorsToLights(dataUrl);
  } catch (error) {
    console.warn("[importers] cover skipped:", error);
  }
}

/** Some song files carry the whole song as their preview: the song list plays a clip of 30 s. */
const MAX_PREVIEW_SECONDS = 60;

/**
 * The importer's preview, or one of our own. Ours starts at the chorus: without bar times nobody knows yet where that is,
 * so the save cuts it then.
 */
async function applyPreview({ preview, barStarts }, files, seconds) {
  try {
    const given = preview && new File([preview], "preview.mp3", { type: preview.type || "audio/mpeg" });
    const isClip = given && (await audioFileSeconds(given)) <= MAX_PREVIEW_SECONDS;
    if (!isClip && barStarts.length < 2) return;
    const { file } = isClip ? await processExistingPreviewMp3(given) : await makeAutoPreview(files, seconds);
    projectStore.setPreviewAudio(file);
  } catch (error) {
    console.warn("[importers] preview skipped:", error);
  }
}

/** A file name for an audio track; its extension tells the save and the stem engine what it is. */
function audioFileName(file, index) {
  const known = { "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg", "audio/flac": "flac", "audio/mp4": "m4a" };
  return `audio${index + 1}.${known[file.type] || "mp3"}`;
}

/**
 * A part's times, copied out of the store: the fit goes through every note once per bar, and through the store's proxies
 * that took seconds.
 */
function plainTimes(instrument) {
  const { notes, measures } = toRaw(instrument);
  return {
    ...(Array.isArray(notes) && { notes: toRaw(notes).map((group) => ({ ...toRaw(group), g: toRaw(group).g.map((note) => ({ ...toRaw(note) })) })) }),
    ...(Array.isArray(measures) && { measures: [...toRaw(measures)] }),
  };
}

/** A part's preset changes on every pass of their bars (draftTimesOnEveryPass). */
const presetsOnEveryPass = (presets, passes) =>
  (presets ?? []).map((preset) => ({ ...preset, timestamps: preset.timestamps.flatMap((time) => passes.change(time)).sort((a, b) => a - b) }));

/**
 * @param {object} draft - readSongDraft()'s result
 * @param {(message: string) => void} [onProgress]
 * @returns {Promise<{ mixFile: File|null, chords: object|null }>} the one recording (input of a stem split) and the
 *   chord pass's summary
 */
export async function importSongDraft(draft, onProgress = () => {}) {
  editorService.clear();
  projectStore.setBeats([]);
  projectStore.setBeatsOriginal([]);
  projectStore.setMultiSyncPoints([]);
  projectStore.updateMeta({ title: draft.title, artist: draft.artist, album: draft.album, year: draft.year, credits: draft.credits, author: draft.author });
  await applyCover(draft.cover);
  if (draft.findAlbum && !draft.album && !draft.cover) {
    onProgress(t("importers.progress.album"));
    await applyFoundAlbum(draft);
  }

  onProgress(t("importers.progress.audio"));
  const files = draft.audio.map(({ file }, index) => new File([file], audioFileName(file, index), { type: file.type || "audio/mpeg" }));
  // Track names are saved into the song: English, like the other imports'.
  files.forEach((file, index) => projectStore.addAudio(file, draft.audio[index].name || (files.length === 1 ? "Full song" : `Track ${index + 1}`)));
  const { seconds } = await refreshSongLength();

  onProgress(t("importers.progress.notes"));
  const bytes = await draft.score.file.arrayBuffer();
  projectStore.setScoreFile(new File([bytes], draft.score.name, { type: "application/octet-stream" }), draft.score.name);
  let chords = null;
  let playedBars = null;
  try {
    await scoreService.loader.loadScore(bytes, [-1], { repeatsWrittenOut: true });
    playedBars = scoreService.loader.playedBars;
    const score = scoreService.loader.getScore();
    const trackCount = score?.tracks?.length || 0;
    if (draft.parts.some((part) => part.tracks.some((track) => track >= trackCount))) {
      const detail = `a part names a track the score does not have (${trackCount})`;
      throw importerError("badSong", `The importer returned a song the editor cannot use: ${detail}`, { detail });
    }
    const chordPass = applyImportChords(score, draft.parts.map((part) => ({ trackIndexes: part.tracks, type: part.type })), {
      extraCapoByTrack: new Map(draft.parts.flatMap((part) => part.tracks.map((track) => [track, part.capo]))),
    });
    chords = chordPass.summary;
    // An importer gives its lyrics and preset changes on the written bars (bar times one per written bar, or none):
    // written out, each goes on every pass of its bar (game T-478; docs/architecture/importers.md).
    const passes =
      playedBars && draft.barStarts.length < playedBars.length ? draftTimesOnEveryPass(new Uint8Array(bytes), playedBars, draft.barStarts) : null;
    const lyrics = passes ? draft.lyrics.map((track) => lyricsOnEveryPass(track, passes)) : draft.lyrics;
    const scoreFile = chordPass.scoreFile ?? (playedBars ? scoreToFile(score) : null);
    if (scoreFile) projectStore.setScoreFile(scoreFile, "score.gp");

    // Before the parts, so their sheets show the words. Audio times: the bars are fitted to the recording afterwards.
    lyrics.forEach((track) => projectStore.addLyricsTrack(track));
    const sheetLyrics = lyrics.some((track) => track?.timing === "score") ? sheetLyricSyllables({ tracks: lyrics }) : null;

    for (const [index, part] of draft.parts.entries()) {
      onProgress(t("importers.progress.part", { index: index + 1, count: draft.parts.length, name: part.name }));
      const { instrumentIndex } = await importTrackToProject({
        source: bytes,
        trackIndex: part.tracks[0],
        trackIndexes: part.tracks.length > 1 ? part.tracks : null,
        trackHands: part.hands,
        instrumentType: part.type,
        extraCapo: part.capo,
        trackName: part.name || score.tracks[part.tracks[0]]?.name || "",
        presets: passes ? presetsOnEveryPass(part.presets, passes) : part.presets,
        hz: draft.a4,
        audioIds: part.audioIds,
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

  // Without bar times the score's own tempo stays: music made from the score, or a song the user syncs by hand.
  if (draft.barStarts.length > 1) {
    onProgress(t("importers.progress.bars"));
    const instruments = projectStore.getInstruments();
    const plain = instruments.map(plainTimes);
    const { beats, syncPoints } = fitToRecording({
      beats: projectStore.getBeats().map((bar) => ({ ...toRaw(bar), data: [...toRaw(bar).data] })),
      instruments: plain,
      originalMeasureStarts: playedBars
        ? playedBarStarts(draft.barStarts, playedBars, projectStore.getBeats().map((bar) => bar.data[0]))
        : draft.barStarts,
    });
    instruments.forEach((instrument, index) => Object.assign(instrument, plain[index]));
    projectStore.setBeats(beats);
    projectStore.setMultiSyncPoints(syncPoints);
  }

  const sections = songSections(projectStore.getInstruments());
  if (sections.length > 1) projectStore.updateMeta({ lights: lightsFromSections(projectStore.getMetaSnapshot().lights, sections) });

  if (draft.preview || draft.barStarts.length > 1) {
    onProgress(t("importers.progress.preview"));
    await applyPreview(draft, files, seconds);
  }
  projectStore.setSongKind(files.length > 1 ? "stems" : "single");
  return { mixFile: files.length === 1 ? files[0] : null, chords };
}
