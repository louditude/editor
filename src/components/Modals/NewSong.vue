<template>
  <!-- New song for beginners (game T-310, ADR 0084): what audio you have → the files → title, artist and cover.
       See docs/flows/new-song.md -->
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
        <AudioFileList
          v-model:rows="rows"
          :multiple="isStems"
          :min-tracks="isStems ? 2 : 1"
          :max-tracks="isStems ? maxTracks : 1"
          :too-few-text="$t('newSong.files.onlyOne')"
          @files-changed="guessSong"
        />
        <!-- The split starts when the song is made: what it should not look for is asked here -->
        <StemMoveOptions v-if="kind === 'split' && rows.length" v-model="stemMoves" class="mt-4" />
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
import AudioFileList from "@/components/AudioFileList.vue";
import StemMoveOptions from "@/components/StemMoveOptions.vue";
import { MAX_GAME_AUDIO_TRACKS } from "@/constants/stemAudio";
import { refreshSongLength } from "@/services/SongLengthService";
import { findAlbumAndCover, applyCoverColorsToLights } from "@/services/AlbumLookupService";
import { songFromFileNames } from "@/utils/newSongNames";
import { audioRowsReady } from "@/utils/audioFileRows";
import { FULL_FEATURES, requireFullVersion } from "@/platform/fullVersionGate";

/** Wait for the typing to stop before asking the album services. */
const SEARCH_DELAY_MS = 700;

export default {
  components: { AudioFileList, StemMoveOptions },
  props: {
    visible: { type: Boolean, default: false },
  },
  emits: ["close", "created"],
  data() {
    return {
      step: "kind",
      /** stems | split | single */
      kind: "",
      /** AudioFileList's rows: { id, file, name, autoName, seconds (null while measuring, NaN when unreadable) } */
      rows: [],
      /** One file to split: instruments the song does not have (src/stemEngine/stemMoves.js). */
      stemMoves: {},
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
    filesReady() {
      return audioRowsReady(this.rows, { multiple: this.isStems, minTracks: this.isStems ? 2 : 1, maxTracks: this.maxTracks });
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
        this.stemMoves = {};
      }
      this.kind = kind;
      this.step = "files";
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
        this.$emit("created", { kind: this.kind, stemMoves: { ...this.stemMoves } });
      } finally {
        this.creating = false;
      }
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
