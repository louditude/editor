import JSZip from "jszip";
import { projectStore } from "@/store/project";
import { scoreService } from "@/services/ScoreService";
import { resizeImageToPng } from "@/utils/image";
import { COVER_SIZE } from "@/constants/project";
import { openFileDialog, triggerDownload } from "@/utils/domHelpers";
import { computeVolumes } from "@/utils/volumeAnalysis";
import { encodeStemToOgg } from "@/utils/stemEncoding";
import { LYRICS_FILENAME, lyricsToSaveObject } from "@/services/LyricsService";
import { refreshPresetLoudness } from "@/services/PresetLoudnessService";
import { refreshSongLength } from "@/services/SongLengthService";
import { ensurePreview } from "@/services/PreviewService";
import { songLengthWarnings } from "@/utils/songLength";
import { beforeZeroWarnings, itemsBeforeZero } from "@/utils/syncPointLimits";
import { t } from "@/i18n/t";
import { sanitizeForFilename } from "@/utils/fileNames";
import {
    AUDIO_FILENAME_PREFIX,
    NOTES_FILENAME_PREFIX,
    SHEET_FILENAME_PREFIX,
    COVER_FILENAME,
    MUSIC_XML_FILENAME,
    DEFAULT_PROJECT_VERSION,
} from "@/constants/project";

export const editorService = {

    async openFile(callbackOnSuccess, callbackOnFail, accept = "*/*") {
        try {
            const file = await openFileDialog({ accept });
            if (file) {
                callbackOnSuccess?.(file);
            } else {
                callbackOnFail?.(t("editor.errors.noFileSelected"));
            }
        } catch (error) {
            callbackOnFail?.(error instanceof Error ? error.message : String(error));
        }
    },

    async resizeImage(imageFile, width = COVER_SIZE, height = COVER_SIZE) {
        if (!(imageFile instanceof Blob)) {
            throw new Error("Expected an image file to resize.");
        }

        try {
            const { blob } = await resizeImageToPng(imageFile, width, height);
            return blob;
        } catch (error) {
            throw new Error(`Failed to resize image: ${error.message}`);
        }
    },
    clear: function () {
        projectStore.clear();
        scoreService.clear();
    },

    /**
     * @returns {Promise<{ ok: boolean, error?: string, warnings?: string[] }>} the caller shows the error (it was only
     * logged) and the warnings (saved anyway).
     */
    async save() {
        try {
            const { blob, filename, warnings } = await buildProjectZipFromStore();
            const download = await triggerDownload(blob, filename);
            if (download === "interrupted") return { ok: false, error: t("editor.errors.fileNotWritten") };
            return { ok: true, cancelled: download === "cancelled", warnings };
        } catch (error) {
            console.error("Failed to save project:", error);
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
    },

    /** @returns {Promise<{ ok: boolean, error?: string }>} on an error the store is cleared; the caller says so. */
    async loadProject(file) {
        if (!(file instanceof Blob)) {
            console.warn("loadProject expected a File or Blob.");
            return { ok: false, error: t("editor.errors.notAFile") };
        }
        try {
            const parseResult = await parseProjectZip(file);
            if (!parseResult.success) {
                console.error("Cannot load project:", parseResult.error);
                return { ok: false, error: String(parseResult.error || t("editor.errors.notAProject")) };
            }
            projectStore.clear();
            await projectStore.applyProjectObject(parseResult.zip);
            return { ok: true };
        } catch (error) {
            console.error("Cannot load project:", error);
            projectStore.clear();
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
    },

    noteToMidi(note) {
        const noteMapping = {
            "C": 0,
            "C#": 1,
            "D": 2,
            "D#": 3,
            "E": 4,
            "F": 5,
            "F#": 6,
            "G": 7,
            "G#": 8,
            "A": 9,
            "A#": 10,
            "B": 11,
        };
        const match = note.match(/^([A-G]#?)(\d+)$/);
        if (!match) {
            throw new Error(`Invalid note format: ${note}`);
        }

        const [, pitch, octave] = match;
        return noteMapping[pitch] + (parseInt(octave, 10) + 1) * 12;
    },
    midiToNote(midiKey) {
        const notes = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
        if (midiKey < 0 || midiKey > 127) {
            throw new Error(`Invalid MIDI key: ${midiKey}`);
        }

        const pitch = notes[midiKey % 12];
        const octave = Math.floor(midiKey / 12) - 1;
        return `${pitch}${octave}`;
    }
};

function ensureValidProjectState(meta, audios) {
    if (!meta.title?.trim()) {
        throw new Error(t("editor.errors.titleRequired"));
    }
    const hasAudioFile = audios.some((entry) => entry?.file instanceof Blob);
    if (!hasAudioFile) {
        throw new Error(t("editor.errors.audioRequired"));
    }
}

/** The open song as a .sngzip: for Save, and for a batch import (src/importers/batch/buildSong.js). */
export async function buildProjectZipFromStore() {
    const meta = projectStore.getMetaSnapshot();
    const audios = projectStore.getAudios() || [];
    ensureValidProjectState(meta, audios);

    // manifestMeta.seconds = the length of the audio: the game ends the song there (game T-259)
    const warnings = songLengthWarnings(await refreshSongLength(), projectStore.getInstruments());
    // Notes, beats or lyrics before 0:00 (the first sync point dragged left in an older version, game T-355): said,
    // saved as they are.
    warnings.push(...beforeZeroWarnings(itemsBeforeZero({
        instruments: projectStore.getInstruments(),
        beats: projectStore.getBeats(),
        lyrics: projectStore.getLyrics(),
    })));

    if (!projectStore.getVolumes().length) {
        const audioBlobs = audios
            .map((a) => a?.file)
            .filter((f) => f instanceof Blob);
        if (audioBlobs.length) {
            const volumes = await computeVolumes(audioBlobs);
            projectStore.setVolumes(volumes);
        }
    }

    // presets[].loudness from the current timestamps (decoded stems are cached for the session)
    await refreshPresetLoudness();

    // No preview picked: cut one from the song (the song list plays nothing without it).
    await ensurePreview();

    const zip = new JSZip();
    zip.file("manifest.json", JSON.stringify(projectStore.getSaveObject(), null, 2));

    for (let i = 0; i < audios.length; i++) {
        const audioEntry = audios[i];
        const audioFile = audioEntry?.file;
        if (!(audioFile instanceof Blob)) {
            continue;
        }
        // Stems are always stored as Ogg Vorbis: the game uses them without re-encoding (see stemEncoding.js)
        const oggStem = await encodeStemToOgg(audioFile);
        const customName = `${AUDIO_FILENAME_PREFIX}${i}.ogg`;
        const content = await oggStem.arrayBuffer();
        zip.file(customName, content, { compression: "STORE" });
    }

    // Score file (GP5, GPX, GP3, GP4, MusicXML)
    const scoreFile = projectStore.getScoreFile();
    if (scoreFile instanceof Blob) {
        const scoreFileName = projectStore.getScoreFileName();
        zip.file(scoreFileName, scoreFile);
    } else {
        // Backward compatibility: save music.xml if score file not set
    const musicXml = projectStore.getMusicXml();
    if (musicXml instanceof Blob) {
        zip.file(MUSIC_XML_FILENAME, musicXml);
        }
    }

    const instruments = projectStore.getInstruments();
    instruments.forEach((instrument, index) => {
        const instrumentPayload = {
            notes: instrument.notes,
            notesOriginal: instrument.notesOriginal,
            measures: instrument.measures,
        };
        zip.file(`${NOTES_FILENAME_PREFIX}${index}.json`, JSON.stringify(instrumentPayload, null, 2));
        // Sheet layout v2: beats / notes / bars on the sheet pages (game: HUD sheet view)
        if (instrument.sheetLayout) {
            zip.file(`sheet${index}.json`, JSON.stringify(instrument.sheetLayout));
        }

        if (Array.isArray(instrument.sheets)) {
            instrument.sheets.forEach((sheet, sheetIndex) => {
                if (sheet?.image instanceof Blob) {
                    zip.file(`${SHEET_FILENAME_PREFIX}${index}_${sheetIndex}.png`, sheet.image);
                }
            });
        }
    });

    const lyrics = lyricsToSaveObject(projectStore.getLyrics());
    if (lyrics.tracks.length) {
        zip.file(LYRICS_FILENAME, JSON.stringify(lyrics, null, 2));
    }

    const coverImage = projectStore.getCoverImage();
    if (typeof coverImage === "string" && coverImage.startsWith("data:image")) {
        const base64Data = coverImage.replace(/^data:image\/(png|jpeg);base64,/, "");
        zip.file(COVER_FILENAME, base64Data, { base64: true });
    }

    const previewAudio = projectStore.getPreviewAudio();
    if (previewAudio instanceof Blob) {
        const previewBuffer = await previewAudio.arrayBuffer();
        zip.file("preview.mp3", previewBuffer);
    }

    // JSZip stores uncompressed by default: notes / sheet JSON went in raw (a song of 7.3 MB became 10.2 MB after
    // an open + save). Audio is added with STORE above (already compressed); the game reads DEFLATE packages.
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
    // The version is typed in Song info: it may hold a character a file name cannot.
    const version = sanitizeForFilename(meta.version, DEFAULT_PROJECT_VERSION);
    const filename = `${sanitizeForFilename(meta.artist)} - ${sanitizeForFilename(meta.title)} v${version}.sngzip`;

    return { blob, filename, warnings };
}

async function parseProjectZip(file) {
    try {
        const zip = await new JSZip().loadAsync(file);
        const manifestFile = zip.file("manifest.json");

        if (!manifestFile) {
            return { success: false, error: t("editor.errors.manifestMissing") };
        }

        let manifestContent;
        try {
            const manifestString = await manifestFile.async("string");
            manifestContent = JSON.parse(manifestString);
        } catch (error) {
            return { success: false, error: t("editor.errors.manifestInvalid") };
        }

        if (!manifestContent?.manifestMeta) {
            return { success: false, error: t("editor.errors.manifestNoMeta") };
        }

        return { success: true, zip, manifest: manifestContent };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
}