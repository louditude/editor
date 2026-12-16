<template>
  <v-dialog v-model="dialogVisible" max-width="800px">
    <v-card>
      <v-card-title>{{ $t("songInfo.title") }}</v-card-title>
      <v-card-text>
        <v-text-field :label="$t('songInfo.artist')" v-model="artist" outlined></v-text-field>
        <v-text-field :label="$t('songInfo.songTitle')" v-model="title" outlined></v-text-field>
        <v-text-field :label="$t('songInfo.album')" v-model="album" outlined></v-text-field>
        <v-text-field
            :label="$t('songInfo.year')"
            type="number"
            v-model="year"
            outlined
        ></v-text-field>
        <v-text-field
            :label="$t('songInfo.length')"
            :model-value="lengthText"
            :hint="$t('songInfo.lengthHint')"
            persistent-hint
            readonly
            outlined
        ></v-text-field>
        <!-- The song's A4 (game ADR 0088): one value for every part, decimals allowed -->
        <v-text-field
            v-if="hasParts"
            :label="$t('songInfo.a4')"
            v-model="songA4"
            type="number"
            step="0.01"
            :min="MIN_SONG_A4"
            :max="MAX_SONG_A4"
            suffix="Hz"
            :hint="songA4Hint"
            persistent-hint
            outlined
            class="mt-6 mb-2"
        ></v-text-field>
        <v-textarea
            :label="$t('songInfo.credits')"
            v-model="credits"
            outlined
            rows="3"
        ></v-textarea>
        <!-- Who made this package (the game shows it on the song list's details panel) and its version (file name) -->
        <div class="d-flex align-start mb-4">
          <v-text-field
              class="flex-grow-1 mr-4"
              :label="$t('songInfo.author')"
              v-model="author"
              :hint="$t('songInfo.authorHint')"
              persistent-hint
              outlined
          ></v-text-field>
          <v-text-field
              style="max-width: 200px"
              :label="$t('songInfo.version')"
              v-model="version"
              :hint="$t('songInfo.versionHint')"
              persistent-hint
              outlined
          ></v-text-field>
        </div>
        <v-file-input
            :label="$t('songInfo.coverImage')"
            accept="image/*"
            v-model="coverImage"
            outlined
            @change="uploadImage"
        ></v-file-input>
        <!-- Album, year and cover from iTunes / MusicBrainz by artist and title (src/services/AlbumLookupService.js) -->
        <div class="d-flex align-center flex-wrap">
          <v-btn
              prepend-icon="mdi-magnify"
              :loading="coverSearching"
              :disabled="!String(artist || '').trim() || !String(title || '').trim()"
              @click="findCover"
          >
            {{ $t("songInfo.findCover.button") }}
          </v-btn>
          <span v-if="coverStatus" class="text-body-2 ml-3">{{ coverStatus }}</span>
        </div>
        <v-img
            v-if="image"
            :src="image"
            max-width="128"
            max-height="128"
            class="mt-3"
        ></v-img>
        <v-divider class="my-4"></v-divider>
        <h3 class="text-h6 mb-2">{{ $t("chords.songInfo.heading") }}</h3>
        <p class="text-body-2 mb-2">{{ $t("chords.songInfo.help") }}</p>
        <p class="text-body-2 mb-3">
          {{ $t("chords.songInfo.counts", { written: chordCounts.written, detected: chordCounts.detected }) }}
        </p>
        <div class="d-flex align-center flex-wrap">
          <v-btn
              :loading="chordBusy === 'find'"
              :disabled="Boolean(chordBusy) || !hasScoreFile"
              @click="refreshChords(true)"
          >
            {{ $t("chords.songInfo.find") }}
          </v-btn>
          <v-btn
              class="ml-2"
              variant="text"
              :loading="chordBusy === 'remove'"
              :disabled="Boolean(chordBusy) || !hasScoreFile || !chordCounts.detected"
              @click="refreshChords(false)"
          >
            {{ $t("chords.songInfo.removeFound") }}
          </v-btn>
        </div>
        <div v-if="chordStatus" class="text-caption mt-2">{{ chordStatus }}</div>
        <v-divider class="my-4"></v-divider>
        <h3 class="text-h6 mb-2">{{ $t("songInfo.preview.heading") }}</h3>
        <p class="text-body-2 mb-3">{{ $t("songInfo.preview.help") }}</p>
        <v-select
            v-model="previewSourceChoice"
            :items="previewSourceItems"
            item-title="title"
            item-value="value"
            :label="$t('songInfo.preview.source')"
            density="compact"
            :disabled="isGeneratingPreview || isPreparingSource"
            :loading="isPreparingSource"
        ></v-select>
        <v-file-input
            v-if="previewSourceChoice === 'upload'"
            :label="$t('songInfo.preview.uploadSource')"
            accept="audio/mpeg"
            v-model="previewUploadFile"
            outlined
            :disabled="isGeneratingPreview"
            @change="handlePreviewUpload"
        ></v-file-input>
        <v-slider
            v-if="previewSourceDuration"
            class="mt-4"
            v-model="previewStart"
            :min="0"
            :max="previewStartMax()"
            :step="0.01"
            thumb-label="always"
            color="primary"
            @update:modelValue="onPreviewSliderChange"
        ></v-slider>
        <audio
            v-if="previewSourceUrl"
            ref="previewSourcePlayer"
            class="mt-3"
            :src="previewSourceUrl"
            controls
            @timeupdate="onPreviewAudioTimeUpdate"
            @loadedmetadata="onPreviewAudioLoadedMetadata"
        ></audio>
        <div
            v-if="previewSourceUrl"
            class="d-flex align-center mt-2"
        >
          <v-btn
              size="small"
              variant="text"
              @click="setPreviewStartFromCurrent"
          >
            {{ $t("songInfo.preview.useCurrentTime") }}
          </v-btn>
        </div>
        <div v-if="previewSourceDuration" class="text-caption">
          {{ $t("songInfo.preview.startInfo", { start: formatNumber(previewStart, 2), length: previewClipSeconds }) }}
        </div>
        <div class="d-flex align-center mt-3">
          <v-btn
              color="primary"
              :loading="isGeneratingPreview"
              :disabled="!previewSourceDuration"
              @click="generatePreview"
          >
            {{ $t("songInfo.preview.generate") }}
          </v-btn>
          <v-btn
              class="ml-2"
              variant="text"
              :disabled="!previewAudioUrl"
              @click="clearPreview"
          >
            {{ $t("songInfo.preview.remove") }}
          </v-btn>
        </div>
        <div v-if="previewStatus" class="text-caption mt-2">
          {{ previewStatus }}
        </div>
        <audio
            v-if="previewAudioUrl"
            class="mt-3"
            :src="previewAudioUrl"
            controls
        ></audio>
        <!-- The files the song is made from, to download (src/services/SourceFilesService.js) -->
        <v-divider class="my-4"></v-divider>
        <h3 class="text-h6 mb-2">{{ $t("songInfo.sources.heading") }}</h3>
        <p class="text-body-2 mb-3">{{ $t("songInfo.sources.help") }}</p>
        <div v-if="!sourceFiles.length" class="text-body-2">{{ $t("songInfo.sources.none") }}</div>
        <div v-for="file in sourceFiles" :key="file.fileName" class="d-flex align-center py-1">
          <v-icon :icon="sourceIcon(file.kind)" size="20" class="mr-3"></v-icon>
          <div class="flex-grow-1 text-body-2" style="min-width: 0">
            <div class="text-truncate">{{ sourceLabel(file) }}</div>
            <div class="text-caption text-truncate" style="opacity: 0.7">
              {{ $t("songInfo.sources.fileInfo", { name: file.fileName, size: formatSize(file.blob.size) }) }}
            </div>
          </div>
          <v-btn variant="text" size="small" prepend-icon="mdi-download" @click="downloadSource(file)">
            {{ $t("songInfo.sources.download") }}
          </v-btn>
        </div>
        <div v-if="sourceFiles.length > 1" class="d-flex align-center mt-2">
          <v-btn prepend-icon="mdi-folder-zip-outline" :loading="sourcesZipping" @click="downloadAllSources">
            {{ $t("songInfo.sources.downloadAll") }}
          </v-btn>
        </div>
        <div v-if="sourcesStatus" class="text-caption text-error mt-2">{{ sourcesStatus }}</div>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="cancel">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" @click="saveProject">{{ $t("common.save") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { MAX_SONG_A4, MIN_SONG_A4, STANDARD_A4, clampSongA4 } from "@/constants/songPitch";
import { resizeImageToPng } from "@/utils/image";
import { refreshSongLength } from "@/services/SongLengthService";
import { formatSongLength } from "@/utils/songLength";
import { decimalSeparator, formatNumber } from "@/i18n";
import { projectChordCounts, refreshProjectChords } from "@/services/chords/ProjectChordService";
import { findAlbumAndCover } from "@/services/AlbumLookupService";
import { collectSourceFiles, downloadAllSourceFiles, downloadSourceFile } from "@/services/SourceFilesService";
import { DEFAULT_PROJECT_VERSION } from "@/constants/project";
import {
  generatePreviewMp3,
  getPreviewDurationSeconds,
  mixAudioFilesToWav,
  suggestPreviewStartSeconds,
} from "@/utils/previewAudio";

// Mixing stems back into one track is slow; reuse it while the audio files are unchanged.
let projectMixCache = { files: [], promise: null };

function getProjectMix(files) {
  const same =
    projectMixCache.promise &&
    projectMixCache.files.length === files.length &&
    projectMixCache.files.every((file, index) => file === files[index]);
  if (!same) {
    const promise = mixAudioFilesToWav(files);
    projectMixCache = { files: [...files], promise };
    promise.catch(() => {
      if (projectMixCache.promise === promise) projectMixCache = { files: [], promise: null };
    });
  }
  return projectMixCache.promise;
}

export default {
  props: {
    visible: {
      type: Boolean,
      default: false,
    },
  },
  emits: ["update:visible", "close"],
  data() {
    return {
      artist: "",
      title: "",
      album: "",
      year: "",
      seconds: "",
      credits: "",
      author: "",
      version: DEFAULT_PROJECT_VERSION,
      // Source files: the ZIP of all of them is being made; an error of the last download.
      sourcesZipping: false,
      sourcesStatus: "",
      // The song's A4 as typed, and as loaded (Save writes it to every part when it changed or the parts disagree).
      songA4: "",
      songA4Loaded: "",
      hasParts: false,
      MIN_SONG_A4,
      MAX_SONG_A4,
      coverImage: null,
      image: null,
      hasMounted: false,
      previewSource: null,
      previewSourceChoice: null,
      previewUploadFile: null,
      isPreparingSource: false,
      previewSourceToken: 0,
      pendingPreviewStart: null,
      previewSourceDuration: 0,
      previewStart: 0,
      previewSourceUrl: null,
      previewAudioUrl: null,
      previewStatus: "",
      // The preview Generate / Remove made in this dialog: written on Save, dropped on Cancel.
      // undefined = unchanged, null = removed, a Blob = the new preview.
      pendingPreview: undefined,
      isGeneratingPreview: false,
      previewClipSeconds: getPreviewDurationSeconds(),
      isUpdatingFromSlider: false,
      isUpdatingFromAudio: false,
      // Chord names (docs/reference/chord-names.md): applied at once, not on Save.
      chordCounts: { written: 0, detected: 0 },
      chordBusy: "",
      chordStatus: "",
      hasScoreFile: false,
      // Find cover: fills the cover (and an empty album / year) in the dialog; Save keeps it.
      coverSearching: false,
      coverStatus: "",
    };
  },
  computed: {
    /** The song's source files with what the dialog holds now (the typed names, a new cover or preview not saved yet). */
    sourceFiles() {
      return collectSourceFiles({
        meta: { artist: this.artist, title: this.title },
        scoreFile: projectStore.getScoreFile(),
        scoreFileName: projectStore.getScoreFileName(),
        musicXml: projectStore.getMusicXml(),
        audios: projectStore.getAudios() || [],
        cover: this.image,
        preview: this.pendingPreview !== undefined ? this.pendingPreview : projectStore.getPreviewAudio(),
      });
    },
    /** "+45.0 cents from 440 Hz: …" for the typed A4. */
    songA4Hint() {
      const hz = clampSongA4(this.songA4);
      const cents = 1200 * Math.log2(hz / STANDARD_A4);
      if (Math.abs(cents) < 0.05) return this.$t("songInfo.a4HintStandard");
      const signed = (cents > 0 ? "+" : "−") + Math.abs(cents).toFixed(1);
      return this.$t("songInfo.a4Hint", { cents: signed });
    },
    /** manifestMeta.seconds, read-only (game T-259): "3:44.5 (224.514 s)". */
    lengthText() {
      const seconds = Number(this.seconds);
      if (!(Number.isFinite(seconds) && seconds > 0)) return this.$t("songInfo.noAudioYet");
      const separator = decimalSeparator();
      return this.$t("songInfo.lengthValue", {
        length: formatSongLength(seconds, separator),
        seconds: String(seconds).replace(".", separator),
      });
    },
    dialogVisible: {
      get() {
        return this.visible;
      },
      set(value) {
        this.$emit("update:visible", value);
      },
    },
    /** The project's own audio first (a mix when there are stems), then an upload. */
    previewSourceItems() {
      const withFiles = (projectStore.getAudios() || [])
        .map((audio, index) => ({ audio, index }))
        .filter(({ audio }) => audio?.file instanceof Blob);

      const items = [];
      if (withFiles.length > 1) {
        items.push({ title: this.$t("songInfo.preview.mixOfAllTracks", withFiles.length), value: "mix" });
      }
      withFiles.forEach(({ audio, index }) => {
        items.push({ title: audio.description || this.$t("editTrack.fallbackName", { n: index + 1 }), value: `audio:${index}` });
      });
      items.push({ title: this.$t("songInfo.preview.uploadMp3"), value: "upload" });
      return items;
    },
  },
  watch: {
    previewSourceChoice(value) {
      if (this.visible) {
        this.preparePreviewSource(value);
      }
    },
    visible(value) {
      if (value) {
        this.populateFromStore();
        return;
      }

      if (this.hasMounted) {
        this.coverSearch?.abort();
        this.resetFileInput();
        this.revokePreviewUrl();
        this.revokePreviewSourceUrl();
        this.$emit("close");
      }
    },
  },
  mounted() {
    this.hasMounted = true;

    if (this.visible) {
      this.populateFromStore();
    }
  },
  beforeUnmount() {
    this.revokePreviewUrl();
    this.revokePreviewSourceUrl();
  },
  methods: {
    formatNumber,
    sourceIcon(kind) {
      return { score: "mdi-music-box-outline", audio: "mdi-waveform", cover: "mdi-image-outline", preview: "mdi-play-circle-outline" }[kind] || "mdi-file-outline";
    },
    /** The kind in the current language; an audio track by its name (song data). */
    sourceLabel(file) {
      if (file.kind === "audio") return file.label || this.$t("editTrack.fallbackName", { n: file.index + 1 });
      return this.$t(`songInfo.sources.kinds.${file.kind}`);
    },
    formatSize(bytes) {
      const mb = Number(bytes) / (1024 * 1024);
      return mb >= 0.1
        ? this.$t("songInfo.sources.sizeMb", { size: formatNumber(mb, 1) })
        : this.$t("songInfo.sources.sizeKb", { size: formatNumber(Math.max(1, Math.round(Number(bytes) / 1024)), 0) });
    },
    downloadSource(file) {
      this.sourcesStatus = "";
      try {
        downloadSourceFile(file);
      } catch (error) {
        console.error("[song-info] source download failed:", error);
        this.sourcesStatus = this.$t("songInfo.sources.failed", { error: error?.message || String(error) });
      }
    },
    async downloadAllSources() {
      this.sourcesStatus = "";
      this.sourcesZipping = true;
      try {
        await downloadAllSourceFiles(this.sourceFiles, { artist: this.artist, title: this.title });
      } catch (error) {
        console.error("[song-info] sources ZIP failed:", error);
        this.sourcesStatus = this.$t("songInfo.sources.failed", { error: error?.message || String(error) });
      } finally {
        this.sourcesZipping = false;
      }
    },
    async findCover() {
      this.coverSearch?.abort();
      const search = new AbortController();
      this.coverSearch = search;
      const artist = String(this.artist || "").trim();
      const title = String(this.title || "").trim();
      this.coverSearching = true;
      this.coverStatus = "";
      try {
        const found = await findAlbumAndCover({ artist, title, signal: search.signal });
        if (search.signal.aborted) return;
        if (!found) {
          this.coverStatus = this.$t("songInfo.findCover.notFound", { artist, title });
          return;
        }
        if (!String(this.album || "").trim()) this.album = found.album;
        if (!String(this.year || "").trim() && found.year) this.year = found.year;
        if (found.cover) {
          this.image = found.cover;
          this.coverImage = null;
          this.coverStatus = this.$t("songInfo.findCover.found", { album: found.album });
        } else {
          this.coverStatus = this.$t("songInfo.findCover.noCover", { album: found.album });
        }
      } catch (error) {
        if (search.signal.aborted) return;
        console.warn("[song-info] cover lookup failed:", error);
        this.coverStatus = this.$t("songInfo.findCover.notFound", { artist, title });
      } finally {
        if (this.coverSearch === search) {
          this.coverSearching = false;
          this.coverSearch = null;
        }
      }
    },
    /** Find chords (detect) or remove the found ones, on every guitar and keys part, at once. */
    async refreshChords(detect) {
      this.chordBusy = detect ? "find" : "remove";
      this.chordStatus = "";
      try {
        const { skipped } = await refreshProjectChords({ detect });
        this.chordCounts = projectChordCounts();
        this.chordStatus = this.$t("chords.songInfo.done", { written: this.chordCounts.written, detected: this.chordCounts.detected });
        if (skipped > 0) this.chordStatus += ` ${this.$t("chords.songInfo.skipped", { n: skipped }, skipped)}`;
      } catch (error) {
        console.error("[chords] Song info chord refresh failed:", error);
        this.chordStatus = this.$t("chords.errors.failed", { error: error?.message || String(error) });
      } finally {
        this.chordBusy = "";
      }
    },
    /** The stored length may predate an audio change: measure it again (cached per file, so cheap). */
    async measureLength() {
      const { seconds } = await refreshSongLength();
      if (this.visible && seconds !== null) {
        this.seconds = seconds;
      }
    },
    populateFromStore() {
      const meta = projectStore.getMetaSnapshot();

      this.artist = meta.artist;
      this.album = meta.album;
      this.title = meta.title;
      this.year = meta.year;
      this.seconds = meta.seconds;
      this.measureLength();
      this.credits = meta.credits;
      this.author = meta.author;
      this.version = meta.version;
      this.sourcesStatus = "";
      const parts = projectStore.getInstruments() || [];
      this.hasParts = parts.length > 0;
      this.songA4 = String(projectStore.getSongA4());
      this.songA4Loaded = this.songA4;
      this.image = projectStore.getCoverImage();
      this.coverStatus = "";
      this.chordCounts = projectChordCounts();
      this.chordStatus = "";
      this.hasScoreFile = Boolean(projectStore.getScoreFile());
      this.resetFileInput();
      this.revokePreviewSourceUrl();
      this.previewSource = null;
      this.previewUploadFile = null;
      this.previewSourceDuration = 0;
      this.previewStart = 0;
      this.previewStatus = "";
      this.pendingPreview = undefined;
      this.isUpdatingFromSlider = false;
      this.isUpdatingFromAudio = false;
      this.loadPreviewFromStore();

      // The watcher prepares the source on change; reopening with the same choice does it here.
      const choice = this.defaultPreviewSourceChoice();
      if (choice === this.previewSourceChoice) {
        this.preparePreviewSource(choice);
      } else {
        this.previewSourceChoice = choice;
      }
    },
    /** "Full song" when the project has it, else a mix of the stems, else upload. */
    defaultPreviewSourceChoice() {
      const audios = projectStore.getAudios() || [];
      const fullMix = audios.findIndex(
        (audio) => audio?.file instanceof Blob && /full song|full mix/i.test(audio.description || "")
      );
      if (fullMix >= 0) return `audio:${fullMix}`;
      if (this.previewSourceItems.some((item) => item.value === "mix")) return "mix";
      const firstAudio = this.previewSourceItems.find((item) => item.value.startsWith("audio:"));
      return firstAudio ? firstAudio.value : "upload";
    },
    async preparePreviewSource(choice) {
      const token = ++this.previewSourceToken;
      this.pendingPreviewStart = null;
      this.revokePreviewSourceUrl();
      this.previewSource = null;
      this.previewSourceDuration = 0;
      this.isUpdatingFromSlider = false;
      this.isUpdatingFromAudio = false;

      if (!choice || choice === "upload") {
        this.isPreparingSource = false;
        this.previewStatus = this.$t("songInfo.preview.status.uploadToCreate");
        return;
      }

      this.isPreparingSource = true;
      try {
        let blob = null;
        if (choice === "mix") {
          this.previewStatus = this.$t("songInfo.preview.status.mixing");
          const files = (projectStore.getAudios() || [])
            .map((audio) => audio?.file)
            .filter((file) => file instanceof Blob);
          blob = await getProjectMix(files);
        } else {
          const index = Number(String(choice).split(":")[1]);
          blob = projectStore.getAudios()?.[index]?.file ?? null;
        }
        if (token !== this.previewSourceToken) return;
        if (!(blob instanceof Blob)) throw new Error("The song's audio is not loaded.");

        const chorus = suggestPreviewStartSeconds(projectStore.getInstruments());
        // Applied once the player knows the duration (onPreviewAudioLoadedMetadata).
        this.pendingPreviewStart = { seconds: chorus };
        this.previewSource = blob;
        this.previewSourceUrl = URL.createObjectURL(blob);
        this.previewStatus =
          chorus === null
            ? this.$t("songInfo.preview.status.noChorus")
            : this.$t("songInfo.preview.status.startAtChorus");
      } catch (error) {
        console.warn(error);
        if (token === this.previewSourceToken) {
          this.previewStatus = this.$t("songInfo.preview.status.prepareFailed");
        }
      } finally {
        if (token === this.previewSourceToken) {
          this.isPreparingSource = false;
        }
      }
    },
    resetFileInput() {
      this.coverImage = null;
    },
    async loadPreviewFromStore() {
      this.revokePreviewUrl();
      const previewBlob = projectStore.getPreviewAudio();
      if (!(previewBlob instanceof Blob)) {
        this.previewAudioUrl = null;
        return;
      }

      this.previewAudioUrl = URL.createObjectURL(previewBlob);
      this.previewStatus = this.$t("songInfo.preview.status.existing");
      this.previewSource = null;
      this.previewSourceDuration = 0;
      this.previewStart = 0;
    },
    revokePreviewUrl() {
      if (this.previewAudioUrl) {
        URL.revokeObjectURL(this.previewAudioUrl);
        this.previewAudioUrl = null;
      }
    },
    revokePreviewSourceUrl() {
      if (this.previewSourceUrl) {
        URL.revokeObjectURL(this.previewSourceUrl);
        this.previewSourceUrl = null;
      }
    },
    cancel() {
      this.populateFromStore();
      this.dialogVisible = false;
    },
    saveProject() {
      this.writeToStore();
      this.dialogVisible = false;
    },
    writeToStore() {
      projectStore.updateMeta({
        artist: this.artist || "",
        album: this.album || "",
        title: this.title || "",
        year: this.year || "",
        credits: this.credits || "",
        author: String(this.author || "").trim(),
        version: String(this.version || "").trim() || DEFAULT_PROJECT_VERSION,
      });

      const parts = projectStore.getInstruments() || [];
      const disagree = parts.some((part) => part.hz !== parts[0].hz);
      if (parts.length && (String(this.songA4) !== this.songA4Loaded || disagree)) {
        this.songA4 = String(projectStore.setSongA4(this.songA4));
        this.songA4Loaded = this.songA4;
      }

      if (this.image) {
        projectStore.setCoverImage(this.image);
      } else {
        projectStore.setCoverImage(null);
      }

      if (this.pendingPreview !== undefined) {
        projectStore.setPreviewAudio(this.pendingPreview);
        this.pendingPreview = undefined;
      }
    },
    async uploadImage(newValue) {
      const file = this.extractFile(newValue);

      if (!file) {
        console.warn("Invalid file for preview.");
        this.image = null;
        return;
      }

      try {
        const { dataUrl } = await resizeImageToPng(file);
        this.coverImage = file;
        this.image = dataUrl;
      } catch (error) {
        console.warn(error.message);
        this.image = null;
      }
    },
    extractFile(input) {
      if (input instanceof Blob) {
        return input;
      }

      if (Array.isArray(input) && input[0] instanceof Blob) {
        return input[0];
      }

      const candidate = input && input.target && input.target.files ? input.target.files[0] : null;

      if (candidate instanceof Blob) {
        return candidate;
      }

      if (input instanceof FileList && input[0] instanceof Blob) {
        return input[0];
      }

      return null;
    },
    async handlePreviewUpload(newValue) {
      const file = this.extractFile(newValue);
      this.previewSourceDuration = 0;
      this.previewStart = 0;
      this.previewSource = null;

      if (!(file instanceof Blob)) {
        this.previewStatus = this.$t("songInfo.preview.status.chooseMp3");
        return;
      }

      if (file.type !== "audio/mpeg") {
        this.previewStatus = this.$t("songInfo.preview.status.mustBeMp3");
        return;
      }

      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        this.previewStatus = this.$t("songInfo.preview.status.needsWebAudio");
        return;
      }

      this.revokePreviewSourceUrl();
      this.previewSourceUrl = null;
      this.isUpdatingFromSlider = false;
      this.isUpdatingFromAudio = false;
      this.previewStatus = this.$t("songInfo.preview.status.processing");

      let audioContext;
      try {
        const buffer = await file.arrayBuffer();
        audioContext = new AudioContextClass();
        const decoded = await audioContext.decodeAudioData(buffer);

        if (!decoded || decoded.duration === 0) {
          this.previewStatus = this.$t("songInfo.preview.status.empty");
          return;
        }

        this.previewSource = file;
        this.previewSourceDuration = decoded.duration;
        this.previewStart = 0;
        this.previewStatus = this.$t("songInfo.preview.status.playToChoose");
        this.previewSourceUrl = URL.createObjectURL(file);
      } catch (error) {
        console.warn(error);
        this.previewSource = null;
        this.previewSourceDuration = 0;
        this.previewStatus = this.$t("songInfo.preview.status.readFailed");
        this.revokePreviewSourceUrl();
      } finally {
        if (audioContext) {
          await audioContext.close().catch(() => {});
        }
      }
    },
    previewStartMax() {
      if (!this.previewSourceDuration) {
        return 0;
      }
      const maxStart = this.previewSourceDuration - this.previewClipSeconds;
      return maxStart > 0 ? maxStart : 0;
    },
    seekSourceAudio(targetSeconds) {
      const player = this.$refs.previewSourcePlayer;
      if (!player) {
        return;
      }
      const clamped = Math.max(0, Math.min(targetSeconds, this.previewStartMax()));
      if (!Number.isFinite(clamped)) {
        return;
      }
      player.currentTime = clamped;
    },
    onPreviewSliderChange(value) {
      if (this.isUpdatingFromAudio) {
        this.isUpdatingFromAudio = false;
        return;
      }
      const clamped = Math.max(0, Math.min(value, this.previewStartMax()));
      this.previewStart = clamped;
      this.isUpdatingFromSlider = true;
      this.seekSourceAudio(clamped);
      this.previewStatus = this.$t("songInfo.preview.status.startSet", { start: formatNumber(clamped, 2) });
    },
    onPreviewAudioTimeUpdate(event) {
      const player = event?.target;
      if (!player) {
        return;
      }
      if (this.isUpdatingFromSlider) {
        this.isUpdatingFromSlider = false;
        return;
      }
      const current = Math.max(0, Math.min(player.currentTime, this.previewStartMax()));
      this.isUpdatingFromAudio = true;
      this.previewStart = Number(current.toFixed(2));
    },
    onPreviewAudioLoadedMetadata(event) {
      const duration = event?.target?.duration;
      if (!Number.isFinite(duration)) {
        return;
      }
      this.previewSourceDuration = duration;

      if (this.pendingPreviewStart) {
        const suggested = this.pendingPreviewStart.seconds ?? duration / 3;
        this.pendingPreviewStart = null;
        this.previewStart = Number(Math.max(0, Math.min(suggested, this.previewStartMax())).toFixed(2));
        this.isUpdatingFromSlider = true;
        this.seekSourceAudio(this.previewStart);
        return;
      }

      if (this.previewStart > this.previewStartMax()) {
        this.previewStart = this.previewStartMax();
      }
    },
    setPreviewStartFromCurrent() {
      const player = this.$refs.previewSourcePlayer;
      if (!player) {
        return;
      }
      const current = Math.max(0, Math.min(player.currentTime, this.previewStartMax()));
      this.isUpdatingFromAudio = true;
      this.previewStart = Number(current.toFixed(2));
      this.previewStatus = this.$t("songInfo.preview.status.startSet", { start: formatNumber(this.previewStart, 2) });
    },
    async generatePreview() {
      if (this.isGeneratingPreview) {
        return;
      }
      if (!(this.previewSource instanceof Blob)) {
        this.previewStatus = this.$t("songInfo.preview.status.pickSourceFirst");
        return;
      }

      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        this.previewStatus = this.$t("songInfo.preview.status.needsWebAudio");
        return;
      }

      this.isGeneratingPreview = true;
      this.previewStatus = this.$t("songInfo.preview.status.generating");

      try {
        const previewStart = Math.min(this.previewStart, this.previewStartMax());
        const previewBlob = await generatePreviewMp3(this.previewSource, previewStart);
        this.pendingPreview = previewBlob;
        this.revokePreviewUrl();
        this.previewAudioUrl = URL.createObjectURL(previewBlob);
        this.previewStatus = this.$t("songInfo.preview.status.ready");
      } catch (error) {
        console.warn(error);
        this.previewStatus = this.$t("songInfo.preview.status.generateFailed");
      } finally {
        this.isGeneratingPreview = false;
      }
    },
    clearPreview() {
      // Keeps the source loaded so a new preview can be generated right away.
      this.pendingPreview = null;
      this.revokePreviewUrl();
      this.previewStatus = this.$t("songInfo.preview.status.removed");
    },
  },
};
</script>
