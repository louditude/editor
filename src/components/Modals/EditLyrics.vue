<template>
  <v-dialog v-model="dialogVisible" max-width="1100px" scrollable>
    <v-card>
      <v-card-title class="d-flex align-center">
        {{ $t("lyrics.title") }}
        <v-spacer></v-spacer>
        <v-menu>
          <template #activator="{ props }">
            <v-btn v-bind="props" color="primary" prepend-icon="mdi-import" :loading="importing">{{ $t("lyrics.import.button") }}</v-btn>
          </template>
          <v-list density="compact">
            <v-list-item :disabled="!hasProjectScore" @click="importFromScore(null)" :title="$t('lyrics.import.fromProjectScore')" />
            <v-list-item @click="pickScoreFile" :title="$t('lyrics.import.fromScoreFile')" />
            <v-list-item @click="pickPsarcFile" :title="$t('lyrics.import.fromPsarc')" />
          </v-list>
        </v-menu>
      </v-card-title>

      <v-card-text style="max-height: 75vh">
        <p v-if="!tracks.length" class="text-body-2">
          {{ $t("lyrics.empty") }}
        </p>

        <template v-else>
          <v-row dense align="center">
            <v-col cols="12" md="4">
              <v-select v-model="trackIndex" :items="trackItems" :label="$t('lyrics.track')" density="compact" hide-details />
            </v-col>
            <v-col cols="12" md="3">
              <v-text-field v-model="track.name" :label="$t('lyrics.name')" density="compact" hide-details />
            </v-col>
            <v-col cols="6" md="2">
              <v-text-field v-model="track.lang" :label="$t('lyrics.language')" density="compact" hide-details />
            </v-col>
            <v-col cols="6" md="3">
              <v-select
                v-model="track.audioIds"
                :items="audioItems"
                :label="$t('lyrics.vocalAudio')"
                multiple
                chips
                density="compact"
                hide-details
              />
            </v-col>
          </v-row>

          <v-row dense align="center" class="mt-1">
            <v-col cols="12" md="5" class="text-caption">
              {{ timingLabel }} · {{ $t("lyrics.lineCount", track.lines.length) }} · {{ $t("lyrics.syllableCount", syllableCount) }}
            </v-col>
            <v-col cols="6" md="3">
              <v-text-field
                v-model.number="shiftSeconds"
                type="number"
                step="0.01"
                :label="$t('lyrics.shiftSeconds')"
                density="compact"
                hide-details
              />
            </v-col>
            <v-col cols="6" md="4" class="d-flex">
              <v-btn class="mr-2" @click="applyShift">{{ $t("lyrics.shiftTrack") }}</v-btn>
              <v-btn color="red-darken-3" variant="outlined" @click="deleteTrack">{{ $t("lyrics.deleteTrack") }}</v-btn>
            </v-col>
          </v-row>

          <v-sheet class="lyrics-preview my-3 pa-3" rounded color="grey-darken-4">
            <div class="d-flex align-center">
              <v-btn icon="mdi-play-pause" size="small" variant="text" :title="$t('lyrics.playPause')" @click="playPause"></v-btn>
              <span class="text-caption ml-2">{{ formatTime(currentTime) }}</span>
            </div>
            <div class="lyrics-preview-line">
              <span
                v-for="(part, i) in previewParts"
                :key="i"
                :class="{ sung: part.sung }"
              >{{ part.text }}</span>
              <span v-if="!previewParts.length" class="text-grey">—</span>
            </div>
            <div class="lyrics-preview-next">{{ previewNext }}</div>
          </v-sheet>

          <i18n-t keypath="lyrics.syntaxHelp" tag="p" class="text-caption mb-2" scope="global">
            <template #dash><code>-</code></template>
            <template #example><code>{{ $t("lyrics.syntaxExample") }}</code></template>
            <template #joined>{{ $t("lyrics.syntaxExampleJoined") }}</template>
            <template #slash><code>/</code></template>
          </i18n-t>

          <div v-for="(line, i) in track.lines" :key="`${trackIndex}-${i}`" class="d-flex align-center mb-1">
            <v-btn
              size="small"
              variant="text"
              class="lyrics-time"
              :class="{ 'text-blue': i === currentLineIndex }"
              @click="seek(lineStart(line))"
            >{{ formatTime(lineStart(line)) }}</v-btn>
            <v-text-field
              :model-value="lineTexts[i]"
              density="compact"
              hide-details
              @update:model-value="(v) => (lineTexts[i] = v)"
              @change="commitLine(i)"
              @keydown.enter="commitLine(i)"
            />
            <v-btn
              icon="mdi-table-merge-cells"
              size="small"
              variant="text"
              :title="$t('lyrics.mergeNext')"
              :disabled="i === track.lines.length - 1"
              @click="mergeNext(i)"
            ></v-btn>
            <v-btn icon="mdi-delete" size="small" variant="text" :title="$t('lyrics.deleteLine')" @click="deleteLine(i)"></v-btn>
          </div>
        </template>
      </v-card-text>

      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="close">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" @click="save">{{ $t("common.save") }}</v-btn>
      </v-card-actions>
    </v-card>

    <v-dialog v-model="chooser.visible" max-width="720px">
      <v-card>
        <v-card-title>{{ chooser.title }}</v-card-title>
        <v-card-text>
          <p v-if="!chooser.items.length" class="text-body-2">{{ $t("lyrics.chooser.nothingFound") }}</p>
          <v-list density="compact">
            <v-list-item
              v-for="(item, i) in chooser.items"
              :key="i"
              :title="item.title"
              :subtitle="item.subtitle"
              @click="chooseItem(item)"
            />
          </v-list>
        </v-card-text>
        <v-card-actions>
          <v-spacer></v-spacer>
          <v-btn @click="cancelChooser">{{ $t("common.cancel") }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { scoreService } from "@/services/ScoreService";
import { readPsarc, getSongsFromPsarc } from "@/psarc";
import { readPsarcLyricsTracks } from "@/services/psarc-lyrics";
import { openFileDialog } from "@/utils/domHelpers";
import { FULL_FEATURES, requireFullVersion } from "@/platform/fullVersionGate";
import { getWaveform, isPlaying } from "@/composables/useWaveform";
import { decimalSeparator } from "@/i18n";
import {
  LYRICS_TIMING_SCORE,
  normalizeLyrics,
  normalizeLyricsTrack,
  resetLyricsToOriginal,
  countSyllables,
  lineToEditText,
  lineDisplayText,
  applyLineEditText,
  mergeLineWithNext,
  shiftLyricsTrack,
  lineStartTime,
  findDisplayLineIndex,
} from "@/services/LyricsService";

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

export default {
  name: "EditLyrics",
  props: {
    visible: { type: Boolean, default: false },
  },
  emits: ["update:visible"],
  data() {
    return {
      dialogVisible: false,
      lyrics: { tracks: [] },
      trackIndex: 0,
      lineTexts: [],
      shiftSeconds: 0,
      currentTime: 0,
      importing: false,
      rafId: null,
      chooser: { visible: false, title: "", items: [], resolve: null },
    };
  },
  computed: {
    tracks() {
      return this.lyrics.tracks;
    },
    track() {
      return this.tracks[this.trackIndex] || { name: "", lang: "", audioIds: [], lines: [] };
    },
    trackItems() {
      return this.tracks.map((t, i) => ({
        title: t.lang
          ? this.$t("lyrics.trackItemWithLanguage", { n: i + 1, name: t.name, lang: t.lang })
          : this.$t("lyrics.trackItem", { n: i + 1, name: t.name }),
        value: i,
      }));
    },
    audioItems() {
      return projectStore.getAudios().map((a, i) => ({ title: a.description || this.$t("lyrics.audioFallback", { n: i + 1 }), value: i }));
    },
    hasProjectScore() {
      return !!projectStore.getScoreFile();
    },
    syllableCount() {
      return countSyllables(this.track);
    },
    timingLabel() {
      return this.track.timing === LYRICS_TIMING_SCORE
        ? this.$t("lyrics.timing.score")
        : this.$t("lyrics.timing.audio");
    },
    currentLineIndex() {
      return findDisplayLineIndex(this.track, this.currentTime);
    },
    previewParts() {
      const line = this.track.lines[this.currentLineIndex];
      if (!line) return [];
      return line.syllables.map((s, i, all) => ({
        text: s.text + (!s.join && i < all.length - 1 ? " " : ""),
        sung: this.currentTime >= s.time,
      }));
    },
    previewNext() {
      return lineDisplayText(this.track.lines[this.currentLineIndex + 1]);
    },
  },
  watch: {
    visible(value) {
      this.dialogVisible = value;
      if (value) this.loadFromStore();
    },
    dialogVisible(value) {
      this.$emit("update:visible", value);
      if (value) this.startPreviewLoop();
      else this.stopPreviewLoop();
    },
    trackIndex() {
      this.refreshLineTexts();
    },
  },
  beforeUnmount() {
    this.stopPreviewLoop();
  },
  methods: {
    loadFromStore() {
      this.lyrics = normalizeLyrics(deepClone(projectStore.getLyrics()));
      this.trackIndex = 0;
      this.shiftSeconds = 0;
      this.refreshLineTexts();
    },
    refreshLineTexts() {
      this.lineTexts = this.track.lines.map(lineToEditText);
    },
    save() {
      projectStore.setLyrics(this.lyrics);
      this.close();
    },
    close() {
      this.dialogVisible = false;
    },
    lineStart(line) {
      return lineStartTime(line);
    },
    formatTime(seconds) {
      const s = Math.max(0, Number(seconds) || 0);
      const m = Math.floor(s / 60);
      return `${m}:${(s - m * 60).toFixed(2).padStart(5, "0").replace(".", decimalSeparator())}`;
    },
    commitLine(i) {
      if (this.lineTexts[i] === lineToEditText(this.track.lines[i])) return;
      applyLineEditText(this.track, i, this.lineTexts[i]);
      this.refreshLineTexts();
    },
    mergeNext(i) {
      mergeLineWithNext(this.track, i);
      this.refreshLineTexts();
    },
    deleteLine(i) {
      this.track.lines.splice(i, 1);
      this.refreshLineTexts();
    },
    applyShift() {
      shiftLyricsTrack(this.track, this.shiftSeconds);
      this.shiftSeconds = 0;
    },
    deleteTrack() {
      if (!confirm(this.$t("lyrics.confirmDeleteTrack", { name: this.track.name }))) return;
      this.tracks.splice(this.trackIndex, 1);
      this.trackIndex = Math.max(0, Math.min(this.trackIndex, this.tracks.length - 1));
      this.refreshLineTexts();
    },
    addTracks(newTracks) {
      const added = newTracks.map((t, i) => normalizeLyricsTrack(t, this.tracks.length + i)).filter((t) => t.lines.length);
      if (!added.length) {
        alert(this.$t("lyrics.noLyricsFound"));
        return;
      }
      this.tracks.push(...added);
      this.trackIndex = this.tracks.length - added.length;
      this.refreshLineTexts();
    },

    // ---------- preview ----------
    startPreviewLoop() {
      this.stopPreviewLoop();
      let last = 0;
      const tick = (ts) => {
        if (ts - last > 60) {
          last = ts;
          const peaks = getWaveform();
          if (peaks) this.currentTime = peaks.player.getCurrentTime();
        }
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    },
    stopPreviewLoop() {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = null;
    },
    playPause() {
      const peaks = getWaveform();
      if (!peaks) return;
      if (isPlaying()) peaks.player.pause();
      else peaks.player.play();
    },
    seek(seconds) {
      const peaks = getWaveform();
      if (peaks) peaks.player.seek(Math.max(0, seconds - 1));
    },

    // ---------- import ----------
    choose(title, items) {
      return new Promise((resolve) => {
        this.chooser = { visible: true, title, items, resolve };
      });
    },
    chooseItem(item) {
      const resolve = this.chooser.resolve;
      this.chooser = { visible: false, title: "", items: [], resolve: null };
      if (resolve) resolve(item);
    },
    cancelChooser() {
      this.chooseItem(null);
    },
    async pickScoreFile() {
      const file = await openFileDialog({ accept: ".gp,.gpx,.gp3,.gp4,.gp5,.gp7,.xml,.musicxml" });
      if (file) await this.importFromScore(file);
    },
    async importFromScore(file) {
      const source = file || projectStore.getScoreFile();
      if (!source) return;
      this.importing = true;
      try {
        const sources = await scoreService.loadScoreLyrics(source);
        const item = await this.choose(
          this.$t("lyrics.chooser.chooseLine"),
          sources.map((s) => ({
            title: this.$t(
              "lyrics.chooser.scoreLine",
              { track: s.trackName, line: s.lineIndex + 1, count: s.syllableCount },
              s.syllableCount
            ),
            subtitle: s.preview,
            source: s,
          }))
        );
        // Only once there are lyrics and a line is picked: the sync points go (score timing).
        if (item && projectStore.getMultiSyncPoints().length) {
          if (!confirm(this.$t("lyrics.confirmScoreTiming"))) return;
          projectStore.clearAllSyncPoints();
          resetLyricsToOriginal(this.lyrics);
        }
        if (item) {
          this.addTracks([
            scoreService.extractLoadedScoreLyrics(item.source.trackIndex, item.source.lineIndex, {
              name: item.source.trackName,
            }),
          ]);
        }
      } catch (error) {
        console.error("Lyrics import from score failed:", error);
        alert(this.$t("lyrics.errors.scoreRead", { error: error.message || error }));
      } finally {
        scoreService.loader.clear();
        this.importing = false;
      }
    },
    async pickPsarcFile() {
      if (!requireFullVersion(FULL_FEATURES.psarcImport)) return;
      const file = await openFileDialog({ accept: ".psarc" });
      if (!file) return;
      this.importing = true;
      try {
        const psarc = await readPsarc(await file.arrayBuffer());
        const songs = await getSongsFromPsarc(psarc);
        const item =
          songs.length === 1
            ? { song: songs[0] }
            : await this.choose(
                this.$t("lyrics.chooser.chooseSong"),
                songs.map((song) => ({ title: song.displayName, subtitle: song.songKey, song }))
              );
        if (!item) return;
        const tracks = await readPsarcLyricsTracks(psarc, item.song.songKey);
        this.addTracks(tracks);
        if (tracks.length) {
          alert(this.$t("lyrics.psarcTimingNotice", { shiftTrack: this.$t("lyrics.shiftTrack") }));
        }
      } catch (error) {
        console.error("Lyrics import from PSARC failed:", error);
        alert(this.$t("lyrics.errors.psarcRead", { error: error.message || error }));
      } finally {
        this.importing = false;
      }
    },
  },
};
</script>

<style scoped>
.lyrics-preview-line {
  font-size: 1.4rem;
  min-height: 2rem;
  color: #9e9e9e;
}
.lyrics-preview-line .sung {
  color: #ffd54f;
}
.lyrics-preview-next {
  font-size: 1rem;
  color: #757575;
  min-height: 1.5rem;
}
.lyrics-time {
  min-width: 72px;
  font-family: monospace;
}
</style>
