import { reactive } from "vue";
import { DEFAULT_PROJECT_VERSION } from "@/constants/project";
import { INSTRUMENT_TYPE, INSTRUMENT_TYPE_NAME } from "@/constants/instrumentTypes";
import { STANDARD_A4, clampSongA4 } from "@/constants/songPitch";
import { hasBothHands, splitHandsByPitch, swapHands } from "@/services/pianoPart/hands";
import { serializeLoudnessAdjust } from "@/utils/loudnessAdjust";
import { LIGHT_CHANNELS, createDefaultLights, normalizeLights, remapLightAudioIds } from "@/utils/lights";
import { mapLightTimes, mapPresetTimes, unsyncMap } from "@/utils/songSections";
import { LYRICS_FILENAME, normalizeLyrics, normalizeLyricsTrack, resetLyricsToOriginal } from "@/services/LyricsService";
import { nextScoreFileName, partScoreFileName, primaryScoreFileName, sameScoreBytes, scoreFileExtension } from "@/utils/scoreFiles";

function slugifyPresetCode(value, fallback) {
    if (typeof value === "string") {
        const trimmed = value.trim();
        if (trimmed) {
            const slug = trimmed
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/^-+|-+$/g, "");
            if (slug) {
                return slug;
            }
        }
    }
    return fallback;
}

function toNumberTimeline(list) {
    if (!Array.isArray(list)) {
        return [];
    }
    const numbers = list
        .map((value) => {
            const parsed = Number(value);
            return Number.isFinite(parsed) ? parsed : null;
        })
        .filter((value) => value !== null)
        .sort((a, b) => a - b);

    const unique = [];
    numbers.forEach((value) => {
        if (!unique.length || unique[unique.length - 1] !== value) {
            unique.push(value);
        }
    });
    return unique;
}

/** Template link of a preset made from a template (src/songsterr/tones.js), kept through saves; empty otherwise. */
function templateLink(entry) {
    if (!entry || typeof entry.template !== "string" || !entry.template) {
        return {};
    }
    return {
        template: entry.template,
        templateVersion: Number(entry.templateVersion) || 0,
        templatePedals: Array.isArray(entry.templatePedals) ? entry.templatePedals.map(String) : [],
        templateHash: typeof entry.templateHash === "string" ? entry.templateHash : "",
    };
}

/** Integrated loudness of the preset's zones (LUFS, src/utils/presetLoudness.js), written at save; empty when unknown. */
function presetLoudnessField(entry) {
    return entry && typeof entry.loudness === "number" && Number.isFinite(entry.loudness)
        ? { loudness: entry.loudness }
        : {};
}

function normalizePresetEntry(entry, index) {
    const fallbackName = `Preset ${index + 1}`;

    if (typeof entry === "string") {
        const trimmed = entry.trim();
        const name = trimmed || fallbackName;
        return { name, code: "", timestamps: [] };
    }

    if (entry && typeof entry === "object") {
        const rawName = typeof entry.name === "string" ? entry.name : "";
        const name = rawName.trim() || fallbackName;
        const code = typeof entry.code === "string" ? entry.code : "";
        const timestamps = toNumberTimeline(entry.timestamps);
        return { name, code, timestamps, ...templateLink(entry), ...presetLoudnessField(entry) };
    }

    return { name: fallbackName, code: "", timestamps: [] };
}

function normalizePresetList(presets) {
    if (!Array.isArray(presets) || !presets.length) {
        return [];
    }

    const normalized = presets.map((entry, index) => normalizePresetEntry(entry, index));
    return normalized.map((preset) => ({
        name: preset.name,
        code: typeof preset.code === "string" ? preset.code : "",
        timestamps: [...preset.timestamps],
        ...templateLink(preset),
        ...presetLoudnessField(preset),
    }));
}

function clonePresetList(presets) {
    return normalizePresetList(presets);
}

/** @param {unknown[]} arr */
function normalizeAudioIdArray(arr) {
    if (!Array.isArray(arr)) {
        return [];
    }
    const out = [];
    const seen = new Set();
    arr.forEach((raw) => {
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 0 || seen.has(n)) {
            return;
        }
        seen.add(n);
        out.push(n);
    });
    out.sort((a, b) => a - b);
    return out;
}

/**
 * Normalize instrument → audio track links from manifest or runtime object.
 * Supports legacy single `audioId` (-1 = none, else index).
 * If `audioIds` is present on the object (even empty), it wins over `audioId`.
 * @param {{ audioIds?: unknown, audioId?: unknown }} source
 * @returns {number[]}
 */
export function normalizeInstrumentAudioIds(source = {}) {
    if (!source || typeof source !== "object") {
        return [];
    }
    if (Object.prototype.hasOwnProperty.call(source, "audioIds") && Array.isArray(source.audioIds)) {
        return normalizeAudioIdArray(source.audioIds);
    }
    const legacy = Number(source.audioId);
    if (Number.isInteger(legacy) && legacy >= 0) {
        return [legacy];
    }
    return [];
}

export const projectStore =
        reactive({
            _manifestMeta: reactive({
                artist: "",
                title: "",
                album: "",
                year: "",
                seconds: "",
                credits: "",
                version: DEFAULT_PROJECT_VERSION,
                lights: createDefaultLights(),
            }),
            //_version: 1,
            _audios: [],
            _instruments: [],
            _beats: [],
            _beatsOriginal: [],
            _cover: null,
            _previewAudio: null,
            /**
             * The song's score files (GP, GP5, GPX, GP3, GP4, MusicXML), in the order they came: [{ name, file }]. The
             * first is the manifest's `scoreFileName`; a part's `scoreFile` names its own, null = the first
             * (docs/formats/sngzip.md § Score files).
             */
            _scoreFiles: [],

            _volumes: [],

            _multiSyncPoints: [],

            _lyrics: { tracks: [] }, // lyrics.json, see services/LyricsService.js

            /**
             * What audio the song was made from (New song's first question, docs/flows/new-song.md):
             * "stems" | "split" | "single", null when unknown (an older song). Saved as manifest `editor.kind`.
             */
            _songKind: null,
            /**
             * The mix a stem split replaced, kept until the song is closed (never saved): { file, songKey,
             * beatsKey, splitGuitars, stemMoves }. A sync change after a guitar split offers to split again.
             */
            _splitSource: null,

            //components
            waveformComponent: null, // Waveform
            regionsComponent: null, // Waveform regions
            watchLoopComponent: null, // Waveform watchLoop


            activeAudioID: null,
            activeInstrumentID: null,
            /** Bumped when audio files are replaced in place (stems for the mix): the waveform reloads. */
            audioRevision: 0,

            // functions
            getVolumes() {
                return this._volumes;
            },
            setVolumes(volumes) {
                this._volumes = Array.isArray(volumes) ? volumes : [];
            },
            clearVolumes() {
                this._volumes = [];
            },
            addAudio(file, description) {
                this._audios.push({file: file, description: description});
                this.clearVolumes();
            },
            getAudios() {
                return this._audios;
            },
            getAudioCount() {
                return this._audios.length;
            },
            getActiveAudioId() {
                return Number.isInteger(this.activeAudioID) ? this.activeAudioID : -1;
            },
            setActiveAudioId(index) {
                if (Number.isInteger(index) && index >= 0 && index < this._audios.length) {
                    this.activeAudioID = index;
                } else {
                    this.activeAudioID = null;
                }
            },
            /**
             * @param {object} [sheetInfo] - from ScoreService: `sheetLayout` (sheet{i}.json), `scoreTracks`
             */
            addInstrument(type, notes, sheets, tuning = [], measures = [], hz = 440, capo = 0, name="", presets = [], audioIds = [], sheetInfo = {}) {
                if(!name) {
                    name = INSTRUMENT_TYPE_NAME[type] || "Piano";
                }
                // A part added at 440 to a song off 440 takes the song's A4 (one recording, one pitch; game ADR 0088)
                if (!(Number.isFinite(hz) && hz > 0) || hz === STANDARD_A4) {
                    hz = this.getSongA4();
                }
                this._instruments.push({
                    name,
                    type,
                    notes: JSON.parse(JSON.stringify(notes)),
                    notesOriginal: JSON.parse(JSON.stringify(notes)),
                    sheets,
                    tuning,
                    hz,
                    capo,
                    difficulty: 0,
                    audioIds: normalizeAudioIdArray(Array.isArray(audioIds) ? audioIds : []),
                    loudnessCurve: null,
                    loudnessCurveSource: [],
                    presets: normalizePresetList(presets),
//                    syncPoints: [],
                    measures,
                    sheetLayout: sheetInfo.sheetLayout || null,
                    scoreTracks: Array.isArray(sheetInfo.scoreTracks) ? sheetInfo.scoreTracks : [],
                    // The score file the part was made from (an entry of _scoreFiles), null = the song's first.
                    scoreFile: typeof sheetInfo.scoreFile === "string" && sheetInfo.scoreFile ? sheetInfo.scoreFile : null,
                    // Song checklist (editor-only): the part's window was opened / its tracks were picked.
                    reviewed: false,
                    audioLinked: false,
                });
                this.setMultiSyncPoints([]);
            },
            getSongKind() {
                return this._songKind;
            },
            setSongKind(kind) {
                this._songKind = ["stems", "split", "single"].includes(kind) ? kind : null;
            },
            getSplitSource() {
                return this._splitSource;
            },
            setSplitSource(source) {
                this._splitSource = source && source.file instanceof Blob ? source : null;
            },

            getMetaSnapshot() {
                const meta = this._manifestMeta || {};
                return {
                    artist: meta.artist || "",
                    title: meta.title || "",
                    album: meta.album || "",
                    year: meta.year || "",
                    seconds: meta.seconds || "",
                    credits: meta.credits || "",
                    version: meta.version || DEFAULT_PROJECT_VERSION,
                    lights: normalizeLights(meta.lights),
                };
            },
            updateMeta(metaPatch = {}) {
                if (!metaPatch || typeof metaPatch !== "object") {
                    return;
                }
                const target = this._manifestMeta;
                if (!target) {
                    return;
                }
                const fields = ["artist", "title", "album", "year", "seconds", "credits", "version"];
                fields.forEach((field) => {
                    if (Object.prototype.hasOwnProperty.call(metaPatch, field)) {
                        target[field] = metaPatch[field] ?? "";
                    }
                });
                if (Object.prototype.hasOwnProperty.call(metaPatch, "lights")) {
                    target.lights = normalizeLights(metaPatch.lights);
                }
            },
            setCoverImage(image) {
                this._cover = image || null;
            },
            getCoverImage() {
                return this._cover || null;
            },
            setPreviewAudio(blob) {
                if (!(blob instanceof Blob)) {
                    this._previewAudio = null;
                    return;
                }
                const previewFile = blob instanceof File ? blob : new File([blob], "preview.mp3", { type: "audio/mpeg" });
                this._previewAudio = previewFile;
            },
            getPreviewAudio() {
                return this._previewAudio || null;
            },
            /** The song's score files, [{ name, file }], the first is the manifest's `scoreFileName`. */
            getScoreFiles() {
                return this._scoreFiles;
            },
            hasScoreFile() {
                return this._scoreFiles.length > 0;
            },
            /** The file of the score named `name`; without a name the song's first score file. */
            getScoreFile(name = null) {
                const entry = name ? this._scoreFiles.find((item) => item.name === name) : this._scoreFiles[0];
                return entry ? entry.file : null;
            },
            /** The name of the song's first score file (manifest `scoreFileName`), null without a score. */
            getScoreFileName() {
                return this._scoreFiles[0]?.name || null;
            },
            /** The score file a part was made from, { name, file }: its own, else the song's first; null without one. */
            getPartScore(instrument) {
                const name = instrument?.scoreFile;
                const entry = name ? this._scoreFiles.find((item) => item.name === name) : this._scoreFiles[0];
                return entry || null;
            },
            /** The only score file of the song (an import that starts the song over); null clears every score file. */
            setScoreFile(file, fileName = null) {
                this._scoreFiles = file ? [{ name: fileName || file.name || "score.gp", file }] : [];
                this._instruments.forEach((instrument) => {
                    instrument.scoreFile = null;
                });
            },
            /** The name of the score file with the same bytes as `file`, null when the song has none. */
            async findScoreFile(file) {
                for (const entry of this._scoreFiles) {
                    if (await sameScoreBytes(entry.file, file)) return entry.name;
                }
                return null;
            },
            /**
             * Adds a score file; one with the same bytes is not added twice. The first file keeps its name, later
             * ones are `score2.<ext>`, `score3.<ext>`… (the extension of `fileName` / `file.name`).
             *
             * @returns {Promise<string>} the entry's name (the existing one for the same bytes)
             */
            async addScoreFile(file, fileName = null) {
                const existing = await this.findScoreFile(file);
                if (existing) return existing;
                const ownName = fileName || file?.name || "score.gp";
                if (!this._scoreFiles.length) {
                    // Parts already in a song without a score have no source: their track numbers are not this file's.
                    this._instruments.forEach((instrument) => {
                        if (!instrument.scoreFile) instrument.scoreTracks = [];
                    });
                }
                const name = this._scoreFiles.length
                    ? nextScoreFileName(this._scoreFiles.map((entry) => entry.name), scoreFileExtension(ownName))
                    : ownName;
                this._scoreFiles.push({ name, file });
                return name;
            },
            /**
             * New bytes for a score file (a Guitar Pro 7 export with chord names or an appended track). A file in
             * another format than its name says gets a new name (`score.gp5` → `score.gp`, else `score2.gp`…) and the
             * parts follow it.
             *
             * @returns {string} the entry's name now
             */
            replaceScoreFile(name, file) {
                const entry = this._scoreFiles.find((item) => item.name === name);
                if (!entry) return name;
                entry.file = file;
                const extension = scoreFileExtension(file?.name || name);
                if (scoreFileExtension(name) === extension) return name;
                const others = this._scoreFiles.filter((item) => item !== entry).map((item) => item.name.toLowerCase());
                const sameBase = `${name.replace(/\.[^./\\]+$/, "")}.${extension}`;
                entry.name = others.includes(sameBase.toLowerCase())
                    ? nextScoreFileName([...others, name], extension)
                    : sameBase;
                this._instruments.forEach((instrument) => {
                    if (instrument.scoreFile === name) instrument.scoreFile = entry.name;
                });
                return entry.name;
            },
            /** Drops a score file no part was made from (an import that made no part). */
            removeScoreFile(name) {
                const index = this._scoreFiles.findIndex((item) => item.name === name);
                if (index < 0) return;
                const used = this._instruments.some((instrument) =>
                    instrument.scoreFile === name || (index === 0 && !instrument.scoreFile));
                if (!used) this._scoreFiles.splice(index, 1);
            },
            /**
             * The score files a save writes: those a part was made from, in their order (the first is the manifest's
             * `scoreFileName`); with no part linked to any, the song's first score file is kept as before.
             */
            getSavedScoreFiles() {
                const used = new Set(this._instruments.map((instrument) => this.getPartScore(instrument)?.name).filter(Boolean));
                const kept = this._scoreFiles.filter((entry) => used.has(entry.name));
                return kept.length || !this._scoreFiles.length ? kept : [this._scoreFiles[0]];
            },
            resetMeta() {
                this.updateMeta({
                    artist: "",
                    title: "",
                    album: "",
                    year: "",
                    seconds: "",
                    credits: "",
                    version: DEFAULT_PROJECT_VERSION,
                    lights: createDefaultLights(),
                });
            },
            clearAllSyncPoints() {
                // The light blocks and the preset switches followed the notes (songSections.js): they go back with them.
                const back = unsyncMap(this._instruments);
                if (back) {
                    const move = (time) => (time <= 0.001 ? time : back(time));
                    this._manifestMeta.lights = normalizeLights(mapLightTimes(this._manifestMeta.lights, LIGHT_CHANNELS, move));
                    this._instruments.forEach((instrument) => {
                        if (instrument.presets?.length) instrument.presets = normalizePresetList(mapPresetTimes(instrument.presets, move));
                    });
                }
                this._instruments.forEach((value, index) => {
                    this._instruments[index].notes = JSON.parse(JSON.stringify(this._instruments[index].notesOriginal));
                });
                this.setBeats(JSON.parse(JSON.stringify(this._beatsOriginal)));
                resetLyricsToOriginal(this._lyrics);
                this.setMultiSyncPoints([]);
            },
            getLyrics() {
                return this._lyrics;
            },
            getLyricsTracks() {
                return this._lyrics.tracks;
            },
            setLyrics(lyrics) {
                this._lyrics = normalizeLyrics(lyrics);
            },
            addLyricsTrack(track) {
                const normalized = normalizeLyricsTrack(track, this._lyrics.tracks.length);
                if (normalized.lines.length) {
                    this._lyrics.tracks.push(normalized);
                }
                return this._lyrics.tracks.length - 1;
            },
            deleteLyricsTrack(index) {
                if (index >= 0 && index < this._lyrics.tracks.length) {
                    this._lyrics.tracks.splice(index, 1);
                }
            },
            /** Audio track removed: drop/shift lyrics track links like instrument links. */
            remapLyricsAudioIdsAfterAudioDeleted(deletedIndex) {
                this._lyrics.tracks.forEach((track) => {
                    track.audioIds = track.audioIds
                        .filter((id) => id !== deletedIndex)
                        .map((id) => (id > deletedIndex ? id - 1 : id));
                });
            },
            /**
             * The song's A4 in Hz (the recording's pitch, game ADR 0088): the first guitar / bass part off 440, else
             * any part off 440, else 440. The game reads it the same way (by part hash), so parts that disagree
             * still give one value; Song info writes it back to every part with setSongA4.
             */
            getSongA4() {
                const valid = (hz) => Number.isFinite(hz) && hz > 0;
                const off = this._instruments.filter((i) => valid(i.hz) && Math.abs(i.hz - STANDARD_A4) > 0.005);
                const strings = off.find((i) => i.type === INSTRUMENT_TYPE.GUITAR || i.type === INSTRUMENT_TYPE.BASS);
                return (strings || off[0])?.hz ?? STANDARD_A4;
            },
            /** Every part takes the song's A4 (Hz, two decimals): one recording, one pitch. */
            setSongA4(hz) {
                const value = clampSongA4(hz);
                this._instruments.forEach((instrument) => {
                    instrument.hz = value;
                });
                return value;
            },
            updateInstrument(index, name, difficulty, audioIds, tuning, hz, capo, presets = [], loudnessCurve = undefined, loudnessCurveSource = undefined, loudnessAdjust = undefined) {
                this._instruments[index].name = name;
                this._instruments[index].difficulty = difficulty;
                this._instruments[index].audioIds = normalizeAudioIdArray(
                    Array.isArray(audioIds) ? audioIds : []
                );
                this._instruments[index].tuning = tuning;
                this._instruments[index].hz = hz;
                this._instruments[index].capo = capo;
                this._instruments[index].presets = normalizePresetList(presets);
                if (loudnessCurve !== undefined) {
                    this._instruments[index].loudnessCurve = loudnessCurve || null;
                }
                if (loudnessCurveSource !== undefined) {
                    this._instruments[index].loudnessCurveSource = Array.isArray(loudnessCurveSource) ? [...loudnessCurveSource] : [];
                }
                if (loudnessAdjust !== undefined) {
                    this._instruments[index].loudnessAdjust = serializeLoudnessAdjust(loudnessAdjust);
                }
            },
            /** A part's presets with new switch times (the preset lane, a sync-point move). Normalized. */
            setInstrumentPresets(index, presets) {
                if (!this._instruments[index]) {
                    return;
                }
                this._instruments[index].presets = normalizePresetList(presets);
            },
            /**
             * Sets (finite number) or removes (anything else) `loudness` of every preset of an instrument.
             * @param {number} index  instrument index
             * @param {Array<number|null>} values  one per preset (src/services/PresetLoudnessService.js)
             */
            setPresetLoudness(index, values) {
                const presets = this._instruments[index]?.presets;
                if (!Array.isArray(presets)) {
                    return;
                }
                presets.forEach((preset, presetIndex) => {
                    const value = Array.isArray(values) ? values[presetIndex] : null;
                    if (typeof value === "number" && Number.isFinite(value)) {
                        preset.loudness = value;
                    } else {
                        delete preset.loudness;
                    }
                });
            },
            /**
             * After removing an audio track at `deletedIndex`, fix all instrument references.
             * @param {number} deletedIndex
             */
            remapInstrumentAudioIdsAfterAudioDeleted(deletedIndex) {
                if (!Number.isInteger(deletedIndex) || deletedIndex < 0) {
                    return;
                }
                this._instruments.forEach((inst) => {
                    const ids = normalizeInstrumentAudioIds(inst);
                    const next = [];
                    const seen = new Set();
                    ids.forEach((id) => {
                        if (id === deletedIndex) {
                            return;
                        }
                        const shifted = id > deletedIndex ? id - 1 : id;
                        if (shifted >= 0 && !seen.has(shifted)) {
                            seen.add(shifted);
                            next.push(shifted);
                        }
                    });
                    next.sort((a, b) => a - b);
                    inst.audioIds = next;
                    // The curve's analysed tracks move the same way (a deleted one is dropped).
                    if (Array.isArray(inst.loudnessCurveSource)) {
                        inst.loudnessCurveSource = inst.loudnessCurveSource
                            .filter((id) => id !== deletedIndex)
                            .map((id) => (id > deletedIndex ? id - 1 : id));
                    }
                });
                this.remapLyricsAudioIdsAfterAudioDeleted(deletedIndex);
                // Light blocks that follow an audio track keep its index as text: shift them the same way;
                // one that followed the deleted track falls back to track 0.
                remapLightAudioIds(this._manifestMeta?.lights, (id) => (id === deletedIndex ? [] : [id > deletedIndex ? id - 1 : id]));
                const active = this.activeAudioID;
                if (Number.isInteger(active)) {
                    if (active === deletedIndex) {
                        this.activeAudioID = this._audios.length
                            ? Math.min(deletedIndex, this._audios.length - 1)
                            : null;
                    } else if (active > deletedIndex) {
                        this.activeAudioID = active - 1;
                    }
                }
            },
            /**
             * Audio tracks were merged or split (src/services/AudioTrackEditService.js): moves every reference to a
             * track index with `map(oldIndex) -> number[]` (the new indices; [] = the track is gone). Covers the
             * parts' `audioIds` and loudness curve sources, the lyrics tracks, the light blocks that follow a track
             * (the first new index, else track 0) and the active track (the first new index).
             *
             * `changed`: old indices whose sound changed (the merged tracks, the split one). A part that played over
             * one of them loses its loudness curve source, so refreshLinkedLoudnessCurves() measures it again: the
             * index alone may be the same while the sound behind it is not (Lead + Rhythm merged into Lead's index).
             *
             * @param {(index: number) => number[]} map
             * @param {number[]} [changed]
             */
            remapAudioIds(map, changed = []) {
                const changedSet = new Set(changed);
                const move = (ids) => normalizeAudioIdArray((Array.isArray(ids) ? ids : []).flatMap((id) => map(Number(id)) || []));
                this._instruments.forEach((inst) => {
                    const ids = normalizeInstrumentAudioIds(inst);
                    const source = Array.isArray(inst.loudnessCurveSource) ? inst.loudnessCurveSource : [];
                    const touched = ids.concat(source).some((id) => changedSet.has(Number(id)));
                    inst.audioIds = move(ids);
                    inst.loudnessCurveSource = touched ? [] : move(source);
                });
                this._lyrics.tracks.forEach((track) => {
                    track.audioIds = move(track.audioIds);
                });
                remapLightAudioIds(this._manifestMeta?.lights, map);
                const active = this.activeAudioID;
                if (Number.isInteger(active)) {
                    const next = map(active) || [];
                    this.activeAudioID = next.length ? next[0] : (this._audios.length ? 0 : null);
                }
            },
            /**
             * Hands of a keys part (game ADR 0080), on the notes and their calibration copy alike.
             * @param {number} index  instrument index
             * @param {"swap"|"splitByPitch"} action  swap right and left / every note by pitch (middle C and up = right)
             */
            editInstrumentHands(index, action) {
                const instrument = this._instruments[index];
                if (!instrument) {
                    return;
                }
                [instrument.notes, instrument.notesOriginal].forEach((groups) => {
                    if (!Array.isArray(groups)) return;
                    if (action === "swap") swapHands(groups);
                    else if (action === "splitByPitch") splitHandsByPitch(groups);
                });
            },
            deleteInstrument(index) {
                this._instruments.splice(index,1);
                this.activeInstrumentID = -1;
            },
            getInstruments() {
                return this._instruments;
            },
            getInstrumentByIndex(index) {
                return this._instruments[index] || null;
            },
            getActiveInstrumentId() {
                return Number.isInteger(this.activeInstrumentID) ? this.activeInstrumentID : -1;
            },
            setActiveInstrumentId(index) {
                if (Number.isInteger(index) && index >= 0 && index < this._instruments.length) {
                    this.activeInstrumentID = index;
                } else {
                    this.activeInstrumentID = null;
                }
            },
            setDuration(seconds) {
                this._manifestMeta.seconds = seconds;
            },
            getWaveformComponent() {
                return this.waveformComponent;
            },
            setWaveformComponent(component) {
                this.waveformComponent = component || null;
            },
            getRegionsComponent() {
                return this.regionsComponent;
            },
            setRegionsComponent(component) {
                this.regionsComponent = component || null;
            },
            getWatchLoopComponent() {
                return this.watchLoopComponent;
            },
            setWatchLoopComponent(component) {
                this.watchLoopComponent = component || null;
            },
            getMultiSyncPoints() {
                return this._multiSyncPoints;
            },
            setMultiSyncPoints(points) {
                this._multiSyncPoints = Array.isArray(points) ? points : [];
            },
            getBeats() {
                return this._beats;
            },
            setBeats(beats) {
                this._beats = Array.isArray(beats) ? beats : [];
            },
            getBeatsOriginal() {
                return this._beatsOriginal;
            },
            setBeatsOriginal(beats) {
                this._beatsOriginal = Array.isArray(beats) ? beats : [];
            },
            initializeBeatsIfEmpty(beats) {
                if (this._beats.length) {
                    return false;
                }
                if (!Array.isArray(beats) || !beats.length) {
                    return false;
                }
                this._beats = JSON.parse(JSON.stringify(beats));
                this._beatsOriginal = JSON.parse(JSON.stringify(beats));
                return true;
            },
            getSaveObject: function() {
                const scoreFiles = this.getSavedScoreFiles();
                const partScoreName = (instrument) => this.getPartScore(instrument)?.name || null;
                let audios = [];
                this._audios.forEach(function(audio){
                    audios.push(audio.description);
                });
                let instruments = [];
                this._instruments.forEach((instrument) => {
                    /// sheets
                    let sheets = [];
                    if(instrument.sheets) {
                        instrument.sheets.forEach((sheet)=>{
                            sheets.push({width:sheet.width, height:sheet.height});
                        });
                    }

                    let data = {
                            name: instrument.name,
                            type: instrument.type,
                            sheets: sheets,
                            tuning: instrument.tuning,
                            hz: instrument.hz,
                            capo: instrument.capo,
                            difficulty: instrument.difficulty,
                            // Keys part with notes of both hands (notes' `hand`): the game asks which hands to play.
                            ...(hasBothHands(instrument.notes) ? { hands: true } : {}),
                            audioIds: normalizeInstrumentAudioIds(instrument),
                            loudnessCurve: instrument.loudnessCurve || null,
                            loudnessCurveSource: Array.isArray(instrument.loudnessCurveSource) ? instrument.loudnessCurveSource : [],
                            // The part's hand adjustment of the game's leveling target; left out when it changes nothing.
                            ...(serializeLoudnessAdjust(instrument.loudnessAdjust) ? { loudnessAdjust: serializeLoudnessAdjust(instrument.loudnessAdjust) } : {}),
                            presets: clonePresetList(instrument.presets),
                            // Editor-only: score tracks the part was made from (tools/sheet-render re-renders from them).
                            ...(Array.isArray(instrument.scoreTracks) && instrument.scoreTracks.length
                                ? { scoreTracks: instrument.scoreTracks.slice() } : {}),
                            // The score file the part was made from (game T-363; absent = `scoreFileName`).
                            ...(partScoreName(instrument) ? { scoreFile: partScoreName(instrument) } : {}),
                            // Editor-only: the song checklist's "Check the parts" and "Which part plays over which track".
                            ...(instrument.reviewed ? { reviewed: true } : {}),
                            ...(instrument.audioLinked ? { audioLinked: true } : {}),
                            //measures: instrument.measures,
                           // syncPoints: instrument.syncPoints?instrument.syncPoints:[]
                    };
                    instruments.push(data);
                });
                return {
                    manifestMeta: this.getMetaSnapshot(),
                    // Time of this save, written on every save even without changes (owner 2026-10-02, game T-155)
                    updatedAt: new Date().toISOString(),
                    audios,
                    instruments,
                    volumes: this._volumes.length ? JSON.parse(JSON.stringify(this._volumes)) : [],
                    _beats: JSON.parse(JSON.stringify(this._beats)),
                    _beatsOriginal: JSON.parse(JSON.stringify(this._beatsOriginal)),
                    _multiSyncPoints: JSON.parse(JSON.stringify(this._multiSyncPoints)),
                    scoreFileName: scoreFiles[0]?.name || null,
                    // Editor-only (the game ignores it): what audio the song was made from (the song checklist).
                    ...(this._songKind ? { editor: { kind: this._songKind } } : {}),
                }
            },
            applyProjectObject: async function (content) {
                this.clear();
                // Nothing selected while loading. The track / part list fills in step by step and can be clicked
                // before the files are in: that pick is kept (it was reset when loading ended, leaving the main
                // area empty) and reloaded below.
                this.activeAudioID = -1;
                this.activeInstrumentID = -1;
                const settingsData = await content.files["manifest.json"].async("string");
                const zipManifest = JSON.parse(settingsData);
                this.resetMeta();
                this.updateMeta(zipManifest.manifestMeta || {});
                this.setSongKind(zipManifest.editor?.kind);

                this.setMultiSyncPoints(zipManifest._multiSyncPoints?zipManifest._multiSyncPoints:[]);
                this.setBeatsOriginal(zipManifest._beatsOriginal?zipManifest._beatsOriginal:[]);
                this.setBeats(zipManifest._beats?zipManifest._beats:[]);
                this.setVolumes(zipManifest.volumes || []);
                zipManifest.audios.forEach((value, index) => {
                    this._audios.push({description:value,file:null});
                });
                for (let i = 0; i < this._audios.length; i++) {
                    // Ogg Vorbis since 2026-09-29, MP3 in older projects
                    const filename = ["audio"+i+".ogg", "audio"+i+".mp3"].find((name) => content.files[name]);
                    if(filename) {
                        const audioBlob = await content.files[filename].async("blob");
                        const type = filename.endsWith(".ogg") ? "audio/ogg" : "audio/mpeg";
                        this._audios[i].file = new File([audioBlob], content.files[filename].name, { type });
                    }
                }

                // instrument tracks
                for (let i = 0; i < zipManifest.instruments.length; i++) {
                    // A part whose notes file is missing still opens (empty, a warning): one broken entry
                    // used to make the whole package impossible to open.
                    const notesFile = content.files["notes"+i+".json"];
                    let trackJson = {};
                    if (notesFile) {
                        trackJson = JSON.parse(await notesFile.async("string"));
                    } else {
                        console.warn(`notes${i}.json is missing: part ${i} opens without notes.`);
                    }
                    const value = zipManifest.instruments[i];
                    this._instruments.push({
                        name:value.name,
                        type:value.type,
                        sheets:Array.isArray(value.sheets) ? value.sheets : [],
                        tuning:value.tuning,
                        hz:value.hz,
                        capo:value.capo,
                        difficulty:value.difficulty,
                        audioIds: normalizeInstrumentAudioIds(value),
                        loudnessCurve: value.loudnessCurve || null,
                        loudnessCurveSource: Array.isArray(value.loudnessCurveSource) ? value.loudnessCurveSource : [],
                        loudnessAdjust: serializeLoudnessAdjust(value.loudnessAdjust),
                        presets: normalizePresetList(value.presets),
                        //sheet: sheetBlob,
                        notes: trackJson.notes || [],
                        notesOriginal: trackJson.notesOriginal || [],
                        measures: trackJson.measures || [],
                        sheetLayout: null,
                        scoreTracks: Array.isArray(value.scoreTracks) ? value.scoreTracks : [],
                        scoreFile: null, // set with the score files below
                        reviewed: value.reviewed === true,
                        audioLinked: value.audioLinked === true,
                    });
                    let pushedIndex = this._instruments.length - 1;
                    // Sheet layout v2 (architecture/sheet-render.md)
                    if (content.files["sheet" + i + ".json"]) {
                        try {
                            this._instruments[pushedIndex].sheetLayout = JSON.parse(await content.files["sheet" + i + ".json"].async("string"));
                        } catch (error) {
                            console.warn("Cannot parse sheet" + i + ".json, sheet layout skipped:", error);
                        }
                    }
                    const sheets = this._instruments[pushedIndex].sheets;
                    for (let ii = 0; ii < sheets.length; ii++) {
                        const sheetFile = content.files["sheet"+i+"_"+ii+".png"];
                        if (!sheetFile) {
                            console.warn(`sheet${i}_${ii}.png is missing: that sheet page has no image.`);
                            continue;
                        }
                        sheets[ii].image = await sheetFile.async("blob");
                    }
                }
                if (content.files[LYRICS_FILENAME]) {
                    try {
                        this.setLyrics(JSON.parse(await content.files[LYRICS_FILENAME].async("string")));
                    } catch (error) {
                        console.warn("Cannot parse lyrics.json, lyrics skipped:", error);
                        this.setLyrics(null);
                    }
                } else {
                    this.setLyrics(null);
                }
                //cover
                if(content.files['cover.png']) {
                    const file = await content.files['cover.png'].async("base64");
                    this.setCoverImage(`data:image/png;base64,${file}`);
                } else {
                    this.setCoverImage(null);
                }
                if(content.files["preview.mp3"]) {
                    const previewBlob = await content.files["preview.mp3"].async("blob");
                    this.setPreviewAudio(new File([previewBlob], "preview.mp3", { type: "audio/mpeg" }));
                } else {
                    this.setPreviewAudio(null);
                }
                // Score files (GP5, GPX, GP3, GP4, MusicXML): the first (`scoreFileName`), then each part's own
                // (`instruments[i].scoreFile`, absent = the first).
                const entryNames = Object.keys(content.files).filter((name) => !content.files[name].dir);
                const scoreNames = [primaryScoreFileName(zipManifest, entryNames)];
                zipManifest.instruments.forEach((value, i) => {
                    if (!value.scoreFile) return;
                    const name = partScoreFileName(zipManifest, value, entryNames);
                    scoreNames.push(name);
                    if (name) this._instruments[i].scoreFile = name;
                    // A score file the package lacks: the part's track numbers mean nothing in the others.
                    else this._instruments[i].scoreTracks = [];
                });
                for (const name of scoreNames) {
                    if (!name || this._scoreFiles.some((entry) => entry.name === name)) continue;
                    const scoreBlob = await content.files[name].async("blob");
                    this._scoreFiles.push({ name, file: new File([scoreBlob], name) });
                }
                if (this.activeAudioID > -1) {
                    this.audioRevision++;
                }
/*

                if(content.files["cover.png"]) {
                    const coverBlob = await content.files["cover.png"].async("blob");
                    projectStore.coverImage = new File([coverBlob], content.files["cover.png"].name);
                } else {
                    projectStore.coverImage = null;
                }
                if(projectStore.manifest.audios.length) {
                    projectStore.activeAudio = 0;
                }
                if(projectStore.manifest.instruments.length) {
                    projectStore.activeInstrument = 0;
                }*/

                console.log(this);
            },
            clear: function() {
                this.resetMeta();

                this.activeAudioID = null;
                this.activeInstrumentID = null;
                this._scoreFiles = [];
                this._previewAudio = null;
                this._songKind = null;
                this._splitSource = null;

                if(this.watchLoopComponent) {
                    clearInterval(this.watchLoopComponent);
                    this.watchLoopComponent = null;
                }
                this.regionsComponent = null;
                if(this.waveformComponent) {
                    this.waveformComponent.destroy();
                    this.waveformComponent = null;
                }

                this._audios = [];
                this._instruments =[];



                this.setCoverImage(null);

                this.setBeats([]);
                this.setBeatsOriginal([]);
                this.setMultiSyncPoints([]);
                this.setLyrics(null);
                this.clearVolumes();

            },

            allGuitarTunings: {
                EADGBE: [64, 59, 55, 50, 45, 40], // Guitar Standard (E2 to E4)
                DADGBE: [64, 59, 55, 50, 45, 38], // Guitar Drop D (D2 to E4)
                "Drop D": [64, 59, 55, 50, 45, 38], // Alias of DADGBE
                "Open G": [62, 59, 55, 50, 43, 38], // Open G (D2 to D4)
                "Open D": [62, 57, 54, 50, 45, 38], // Open D (D2 to D4)
                "Open C": [64, 60, 55, 50, 43, 36], // Open C (C2 to E4)
                "D Standard": [62, 57, 53, 48, 43, 38], // Whole Step Down (D2 to D4)
                "C Standard": [60, 55, 51, 46, 41, 36], // Two Steps Down (C2 to C4)
                "Half Step Down": [63, 58, 54, 49, 44, 39], // Half Step Down (Eb2 to Eb4)
                "Full Step Down": [62, 57, 53, 48, 43, 38]
            },
            allBassTunings: {
                EADG: [43, 38, 33, 28], // Bass Standard (E1 to G2)
                DADG: [43, 38, 33, 26], // Drop D Bass (D1 to G2)
                "Open A": [50, 45, 38, 33], // Open A Bass (A1 to A3)
                "Open D Bass": [43, 38, 33, 26], // Open D Bass (D1 to G2)
            }
        })


    /*reactive({
    manifest: {
        meta: {

        },
        audios: [],
        instruments: [],
        version: 1
    },
    audioFiles: [], // Array of File objects
    musicXmlFiles: [], // Array of File objects
    coverImage: null, // Cover image file
    sheets:  [],
    notes: [],
    activeAudio: -1,
    activeInstrument: -1,
    waveform: null, // Waveform
    regions: null, // Waveform regions
    watchLoop: null, // Waveform watchLoop
    syncPoints: [],
})*/;
