<template>
  <!-- New song for beginners (game T-310, ADR 0084): what audio you have → the files → title, artist and cover.
       docs/flows/new-song.md -->
  <v-dialog :model-value="visible" max-width="760px" persistent @update:model-value="(open) => !open && cancel()">
    <v-card class="new-song">
      <v-card-title>{{ stepTitle }}</v-card-title>
      <div class="new-song__step lt-caption">{{ $t("newSong.stepOf", { step: stepNumber, count: 3 }) }}</div>

      <!-- 1. What audio do you have? -->
      <v-card-text v-if="step === 'kind'">
        <div class="new-song__kinds">
          <button v-for="kind in kinds" :key="kind.id" type="button" class="new-song__kind" @click="pickKind(kind.id)">
            <v-icon :icon="kind.icon" size="30"></v-icon>
            <span class="new-song__kind-text">
              <span class="new-song__kind-title">{{ kind.title }}</span>
              <span class="new-song__kind-hint">{{ kind.hint }}</span>
            </span>
            <v-icon icon="mdi-chevron-right" size="22" class="new-song__kind-arrow"></v-icon>
          </button>
        </div>
      </v-card-text>

      <!-- 2. The files -->
      <v-card-text v-else-if="step === 'files'">
        <p class="mb-3">{{ isStems ? $t("newSong.files.introStems", { max: maxTracks }) : $t("newSong.files.introOne") }}</p>
        <div
          class="new-song__drop"
          :class="{ 'is-dragging': dragging }"
          @dragover.prevent="dragging = true"
          @dragleave.prevent="dragging = false"
          @drop.prevent="onDrop"
        >
          <v-icon icon="mdi-tray-arrow-down" size="32"></v-icon>
          <span>{{ isStems ? $t("newSong.files.dropMany") : $t("newSong.files.dropOne") }}</span>
          <v-btn color="primary" variant="flat" @click="chooseFiles">
            {{ isStems ? $t("newSong.files.chooseMany") : (rows.length ? $t("newSong.files.chooseOther") : $t("newSong.files.chooseOne")) }}
          </v-btn>
        </div>

        <div v-if="rows.length" ref="rows" class="new-song__rows">
          <div v-for="(row, index) in rows" :key="row.id" class="new-song__row" :class="{ 'is-moving': row.id === movingRowId }">
            <span
              v-if="isStems && rows.length > 1"
              class="new-song__row-handle"
              :title="$t('newSong.files.dragToReorder')"
              @pointerdown.prevent="startRowMove($event, row)"
              @pointermove="moveRow"
              @pointerup="endRowMove"
              @pointercancel="endRowMove"
            >
              <v-icon icon="mdi-drag-vertical" size="22"></v-icon>
            </span>
            <span class="new-song__row-number">{{ index + 1 }}</span>
            <v-text-field
              v-if="isStems"
              v-model="row.name"
              :aria-label="$t('newSong.files.trackName')"
              :placeholder="$t('newSong.files.trackName')"
              density="compact"
              variant="outlined"
              hide-details
              class="new-song__row-name"
            ></v-text-field>
            <span class="new-song__row-file" :title="row.file.name">
              {{ row.file.name }}
              <span class="new-song__row-length">{{ row.seconds === null ? "…" : formatLength(row.seconds) }}</span>
            </span>
            <v-btn
              icon="mdi-close"
              variant="text"
              size="small"
              :title="$t('newSong.files.remove')"
              @click="removeRow(index)"
            ></v-btn>
          </div>
          <div v-if="isStems" class="new-song__count" :class="{ 'is-over': rows.length > maxTracks }">
            {{ $t("newSong.files.count", { count: rows.length, max: maxTracks }) }}
          </div>
        </div>

        <p v-for="problem in fileProblems" :key="problem" class="new-song__problem">
          <v-icon icon="mdi-alert-outline" size="18"></v-icon>
          {{ problem }}
        </p>
        <p v-if="lengthWarning" class="new-song__warning">
          <v-icon icon="mdi-information-outline" size="18"></v-icon>
          {{ lengthWarning }}
        </p>
      </v-card-text>

      <!-- 3. Title, artist, cover -->
      <v-card-text v-else>
        <p class="mb-3">{{ $t("newSong.info.intro") }}</p>
        <v-text-field v-model="title" :label="$t('songInfo.songTitle')" variant="outlined" autofocus></v-text-field>
        <v-text-field v-model="artist" :label="$t('songInfo.artist')" variant="outlined"></v-text-field>
        <div class="new-song__cover">
          <div class="new-song__cover-image">
            <img v-if="found?.cover" :src="found.cover" alt="" />
            <v-progress-circular v-else-if="searching" indeterminate size="28" width="3"></v-progress-circular>
            <v-icon v-else icon="mdi-image-outline" size="36"></v-icon>
          </div>
          <div class="new-song__cover-text">
            <template v-if="searching">{{ $t("newSong.info.searching") }}</template>
            <template v-else-if="found">
              <div class="new-song__album">{{ found.year ? $t("newSong.info.albumYear", { album: found.album, year: found.year }) : found.album }}</div>
              <div class="new-song__cover-hint">{{ found.cover ? $t("newSong.info.foundHint") : $t("newSong.info.foundNoCover") }}</div>
              <v-btn variant="text" size="small" class="mt-1 px-1" @click="dropFound">{{ $t("newSong.info.notThisOne") }}</v-btn>
            </template>
            <template v-else-if="searched">{{ $t("newSong.info.notFound") }}</template>
            <template v-else>{{ $t("newSong.info.typeToSearch") }}</template>
          </div>
        </div>
      </v-card-text>

      <v-card-actions>
        <v-btn v-if="step !== 'kind'" prepend-icon="mdi-chevron-left" @click="back">{{ $t("newSong.back") }}</v-btn>
        <v-spacer></v-spacer>
        <v-btn @click="cancel">{{ $t("common.cancel") }}</v-btn>
        <v-btn v-if="step === 'files'" color="primary" variant="flat" :disabled="!filesReady" @click="toInfo">{{ $t("newSong.next") }}</v-btn>
        <v-btn v-if="step === 'info'" color="primary" variant="flat" :disabled="!title.trim()" :loading="creating" @click="create">
          {{ $t("newSong.create") }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { openFilesDialog } from "@/utils/domHelpers";
import { MAX_GAME_AUDIO_TRACKS } from "@/constants/stemAudio";
import { audioFileSeconds, refreshSongLength } from "@/services/SongLengthService";
import { findAlbumAndCover, applyCoverColorsToLights } from "@/services/AlbumLookupService";
import { trackNamesFromFiles, songFromFileNames } from "@/utils/newSongNames";
import { FULL_FEATURES, requireFullVersion } from "@/platform/fullVersionGate";

const AUDIO_ACCEPT = ".mp3,.wav,.ogg,.flac,.m4a,audio/*";
const AUDIO_EXTENSIONS = /\.(mp3|wav|ogg|flac|m4a)$/i;
/** Tracks of one mix are the same length; more apart than this is worth a word. */
const LENGTH_TOLERANCE_SECONDS = 2;
/** Wait for the typing to stop before asking the album services. */
const SEARCH_DELAY_MS = 700;

let nextRowId = 1;

function isAudioFile(file) {
  return Boolean(file) && (String(file.type).startsWith("audio/") || AUDIO_EXTENSIONS.test(file.name));
}

export default {
  props: {
    visible: { type: Boolean, default: false },
  },
  emits: ["close", "created"],
  data() {
    return {
      step: "kind",
      /** stems | split | single */
      kind: "",
      /** { id, file, name, seconds (null while measuring, NaN when unreadable), autoName } */
      rows: [],
      dragging: false,
      /** The row being moved by its handle (id), null when none. */
      movingRowId: null,
      skipped: [],
      title: "",
      artist: "",
      /** The title / artist the files suggested: replaced when other files are picked, unless typed over. */
      guessed: { title: "", artist: "" },
      searching: false,
      searched: false,
      /** { album, year, cover } of the last search, null when none or dropped. */
      found: null,
      searchKey: "",
      creating: false,
    };
  },
  computed: {
    maxTracks() {
      return MAX_GAME_AUDIO_TRACKS;
    },
    isStems() {
      return this.kind === "stems";
    },
    stepNumber() {
      return { kind: 1, files: 2, info: 3 }[this.step];
    },
    stepTitle() {
      if (this.step === "kind") return this.$t("newSong.kind.title");
      if (this.step === "files") return this.isStems ? this.$t("newSong.files.titleStems") : this.$t("newSong.files.titleOne");
      return this.$t("newSong.info.title");
    },
    kinds() {
      return [
        { id: "stems", icon: "mdi-file-multiple-outline", title: this.$t("newSong.kind.stems"), hint: this.$t("newSong.kind.stemsHint", { max: this.maxTracks }) },
        { id: "split", icon: "mdi-call-split", title: this.$t("newSong.kind.split"), hint: this.$t("newSong.kind.splitHint") },
        { id: "single", icon: "mdi-file-music-outline", title: this.$t("newSong.kind.single"), hint: this.$t("newSong.kind.singleHint") },
      ];
    },
    unreadable() {
      return this.rows.filter((row) => Number.isNaN(row.seconds));
    },
    fileProblems() {
      const problems = [];
      if (this.skipped.length) problems.push(this.$t("newSong.files.notAudio", { files: this.skipped.join(", ") }));
      for (const row of this.unreadable) problems.push(this.$t("newSong.files.unreadable", { file: row.file.name }));
      if (this.isStems && this.rows.length > this.maxTracks) {
        problems.push(this.$t("newSong.files.tooMany", { max: this.maxTracks, extra: this.rows.length - this.maxTracks }, this.rows.length - this.maxTracks));
      }
      if (this.isStems && this.rows.length === 1) problems.push(this.$t("newSong.files.onlyOne"));
      if (this.isStems && this.rows.some((row) => !row.name.trim())) problems.push(this.$t("newSong.files.nameMissing"));
      return problems;
    },
    lengthWarning() {
      const lengths = this.rows.map((row) => row.seconds).filter((seconds) => Number.isFinite(seconds));
      if (!this.isStems || lengths.length < 2) return "";
      const shortest = Math.min(...lengths);
      const longest = Math.max(...lengths);
      if (longest - shortest <= LENGTH_TOLERANCE_SECONDS) return "";
      return this.$t("newSong.files.lengthsDiffer", { shortest: this.formatLength(shortest), longest: this.formatLength(longest) });
    },
    filesReady() {
      if (this.rows.some((row) => row.seconds === null)) return false;
      if (this.unreadable.length) return false;
      if (this.isStems) {
        return this.rows.length >= 2 && this.rows.length <= this.maxTracks && this.rows.every((row) => row.name.trim());
      }
      return this.rows.length === 1;
    },
  },
  watch: {
    visible(open) {
      if (open) this.reset();
      else this.abortSearch();
    },
    title() {
      this.scheduleSearch();
    },
    artist() {
      this.scheduleSearch();
    },
  },
  beforeUnmount() {
    this.abortSearch();
  },
  methods: {
    reset() {
      this.abortSearch();
      Object.assign(this.$data, this.$options.data.call(this));
    },
    pickKind(kind) {
      // Light: the split needs the desktop Full edition; the dialog says so and the choice stays open.
      if (kind === "split" && !requireFullVersion(FULL_FEATURES.stemSplit)) return;
      if (kind !== this.kind) {
        this.rows = [];
        this.skipped = [];
      }
      this.kind = kind;
      this.step = "files";
    },
    async chooseFiles() {
      const files = await openFilesDialog({ accept: AUDIO_ACCEPT });
      if (files.length) this.addFiles(this.isStems ? files : files.slice(0, 1));
    },
    onDrop(event) {
      this.dragging = false;
      const files = Array.from(event.dataTransfer?.files || []);
      if (files.length) this.addFiles(this.isStems ? files : files.slice(0, 1));
    },
    addFiles(files) {
      this.skipped = files.filter((file) => !isAudioFile(file)).map((file) => file.name);
      const audio = files.filter(isAudioFile);
      if (!audio.length) return;
      if (!this.isStems) this.rows = [];
      for (const file of audio) {
        this.rows.push({ id: nextRowId++, file, name: "", autoName: "", seconds: null });
        // The reactive copy: a change to the plain object would not redraw the row.
        const row = this.rows[this.rows.length - 1];
        audioFileSeconds(file)
          .then((seconds) => {
            row.seconds = seconds;
          })
          .catch((error) => {
            console.warn("[new-song] unreadable audio", file.name, error);
            row.seconds = NaN;
          });
      }
      this.renameRows();
      this.guessSong();
    },
    removeRow(index) {
      this.rows.splice(index, 1);
      this.renameRows();
      this.guessSong();
    },
    // Pointer events, not HTML drag and drop: a row on the move must not look like a file to the drop zone.
    startRowMove(event, row) {
      if (event.button !== 0) return;
      this.movingRowId = row.id;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    moveRow(event) {
      if (this.movingRowId === null) return;
      const from = this.rows.findIndex((row) => row.id === this.movingRowId);
      const others = [...this.$refs.rows.querySelectorAll(".new-song__row")].filter((_, index) => index !== from);
      const to = others.filter((element) => {
        const box = element.getBoundingClientRect();
        return event.clientY > box.top + box.height / 2;
      }).length;
      if (to !== from) this.rows.splice(to, 0, ...this.rows.splice(from, 1));
    },
    endRowMove() {
      this.movingRowId = null;
    },
    /** Names from the file names; one the user typed is kept. */
    renameRows() {
      const names = trackNamesFromFiles(this.rows.map((row) => row.file.name));
      this.rows.forEach((row, index) => {
        if (!row.name || row.name === row.autoName) row.name = names[index];
        row.autoName = names[index];
      });
    },
    guessSong() {
      const guess = songFromFileNames(this.rows.map((row) => row.file.name));
      if (!this.title || this.title === this.guessed.title) this.title = guess.title;
      if (!this.artist || this.artist === this.guessed.artist) this.artist = guess.artist;
      this.guessed = guess;
    },
    toInfo() {
      this.step = "info";
      this.scheduleSearch();
    },
    back() {
      this.step = this.step === "info" ? "files" : "kind";
    },
    cancel() {
      this.abortSearch();
      this.$emit("close");
    },
    scheduleSearch() {
      if (this.step !== "info") return;
      const key = `${this.artist.trim()}\u0000${this.title.trim()}`.toLowerCase();
      if (key === this.searchKey) return;
      this.abortSearch();
      this.found = null;
      this.searched = false;
      this.searchKey = key;
      if (!this.artist.trim() || !this.title.trim()) return;
      // "Looking for…" from the first moment: the pause only waits for the typing to stop.
      this.searching = true;
      this.searchTimer = setTimeout(() => this.search(), SEARCH_DELAY_MS);
    },
    abortSearch() {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
      this.searchAbort?.abort();
      this.searchAbort = null;
      this.searching = false;
    },
    async search() {
      const abort = new AbortController();
      this.searchAbort = abort;
      this.searching = true;
      try {
        const found = await findAlbumAndCover({ artist: this.artist.trim(), title: this.title.trim(), signal: abort.signal });
        if (abort.signal.aborted) return;
        this.found = found;
      } catch (error) {
        if (abort.signal.aborted) return;
        console.warn("[new-song] album lookup failed:", error);
        this.found = null;
      }
      this.searching = false;
      this.searched = true;
      this.searchAbort = null;
    },
    dropFound() {
      this.found = null;
    },
    async create() {
      if (!this.filesReady || !this.title.trim()) return;
      this.creating = true;
      this.abortSearch();
      try {
        for (const row of this.rows) {
          // One file is the whole recording: the name the imports give it (written into the song, not translated).
          const name = this.isStems ? row.name.trim() : "Full song";
          projectStore.addAudio(row.file, name);
        }
        projectStore.updateMeta({
          title: this.title.trim(),
          artist: this.artist.trim(),
          album: this.found?.album || "",
          year: this.found?.year || "",
        });
        if (this.found?.cover) {
          projectStore.setCoverImage(this.found.cover);
          await applyCoverColorsToLights(this.found.cover).catch((error) => console.warn("[new-song] cover colours skipped:", error));
        }
        await refreshSongLength();
        // The checklist's steps follow it (src/services/songChecklist.js); saved as manifest `editor.kind`.
        projectStore.setSongKind(this.kind);
        this.$emit("created", { kind: this.kind });
      } finally {
        this.creating = false;
      }
    },
    formatLength(seconds) {
      if (!Number.isFinite(seconds)) return "";
      const whole = Math.round(seconds);
      return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
    },
  },
};
</script>

<style scoped>
.new-song__step {
  margin: -8px 24px 0;
}
.new-song__kinds {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.new-song__kind {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px 18px;
  border-radius: var(--lt-radius);
  border: 1px solid var(--lt-line);
  background: var(--lt-card);
  color: var(--lt-text);
  text-align: left;
  cursor: pointer;
  transition: background-color var(--lt-fast) var(--lt-ease), border-color var(--lt-fast) var(--lt-ease);
}
.new-song__kind:hover,
.new-song__kind:focus-visible {
  background: var(--lt-card-hover);
  border-color: var(--lt-line-strong);
  outline: none;
}
.new-song__kind-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
}
.new-song__kind-title {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.new-song__kind-hint {
  font-size: 14px;
  color: var(--lt-text-dim);
}
.new-song__kind-arrow {
  color: var(--lt-text-faint);
}
.new-song__drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 22px 16px;
  border: 2px dashed var(--lt-line-strong);
  border-radius: var(--lt-radius);
  color: var(--lt-text-dim);
  text-align: center;
  transition: border-color var(--lt-fast) var(--lt-ease), background-color var(--lt-fast) var(--lt-ease);
}
.new-song__drop.is-dragging {
  border-color: var(--lt-paint-right);
  background: rgba(130, 0, 130, 0.18);
}
.new-song__rows {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.new-song__row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.new-song__row.is-moving {
  border-radius: var(--lt-radius);
  background: var(--lt-card-hover);
}
.new-song__row-handle {
  display: flex;
  margin-right: -8px;
  color: var(--lt-text-faint);
  cursor: grab;
  touch-action: none;
}
.new-song__row.is-moving .new-song__row-handle {
  color: var(--lt-text);
  cursor: grabbing;
}
.new-song__row-number {
  width: 20px;
  text-align: right;
  color: var(--lt-text-faint);
}
.new-song__row-name {
  flex: 0 0 200px;
}
.new-song__row-file {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--lt-text-dim);
}
.new-song__row-length {
  margin-left: 8px;
  color: var(--lt-text-faint);
}
.new-song__count {
  margin-top: 4px;
  text-align: right;
  font-size: 13px;
  color: var(--lt-text-faint);
}
.new-song__count.is-over {
  color: var(--lt-modified);
}
.new-song__problem,
.new-song__warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 10px;
  font-size: 14px;
}
.new-song__problem {
  color: var(--lt-modified);
}
.new-song__warning {
  color: var(--lt-text-dim);
}
.new-song__problem .v-icon,
.new-song__warning .v-icon {
  margin-top: 2px;
}
.new-song__cover {
  display: flex;
  align-items: center;
  gap: 16px;
}
.new-song__cover-image {
  flex: 0 0 96px;
  width: 96px;
  height: 96px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--lt-radius);
  border: 1px solid var(--lt-line);
  background: var(--lt-card);
  color: var(--lt-text-faint);
  overflow: hidden;
}
.new-song__cover-image img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.new-song__cover-text {
  font-size: 14px;
  color: var(--lt-text-dim);
}
.new-song__album {
  font-size: 16px;
  font-weight: 700;
  color: var(--lt-text);
}
.new-song__cover-hint {
  margin-top: 2px;
}
</style>
