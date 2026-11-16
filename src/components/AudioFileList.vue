<template>
  <!-- Audio files of a song: a drop area, Choose, and one row per file (name, file, length, remove; drag to reorder).
       New song and the Songsterr import's own audio. docs/flows/new-song.md, docs/flows/import-songsterr.md -->
  <div class="audio-files">
    <div
      class="audio-files__drop"
      :class="{ 'is-dragging': dragging, 'is-disabled': disabled }"
      @dragover.prevent.stop="dragging = !disabled"
      @dragleave.prevent.stop="dragging = false"
      @drop.prevent.stop="onDrop"
    >
      <v-icon icon="mdi-tray-arrow-down" size="32"></v-icon>
      <span>{{ multiple ? $t("newSong.files.dropMany") : $t("newSong.files.dropOne") }}</span>
      <v-btn color="primary" variant="flat" :disabled="disabled" @click="chooseFiles">
        {{ multiple ? $t("newSong.files.chooseMany") : (rows.length ? $t("newSong.files.chooseOther") : $t("newSong.files.chooseOne")) }}
      </v-btn>
    </div>

    <div v-if="rows.length" ref="rows" class="audio-files__rows">
      <div v-for="(row, index) in rows" :key="row.id" class="audio-files__row" :class="{ 'is-moving': row.id === movingRowId }">
        <span
          v-if="multiple && rows.length > 1"
          class="audio-files__row-handle"
          :class="{ 'is-disabled': disabled }"
          :title="$t('newSong.files.dragToReorder')"
          @pointerdown.prevent="startRowMove($event, row)"
          @pointermove="moveRow"
          @pointerup="endRowMove"
          @pointercancel="endRowMove"
        >
          <v-icon icon="mdi-drag-vertical" size="22"></v-icon>
        </span>
        <span class="audio-files__row-number">{{ index + 1 }}</span>
        <v-text-field
          v-if="namesShown"
          v-model="row.name"
          :aria-label="$t('newSong.files.trackName')"
          :placeholder="$t('newSong.files.trackName')"
          density="compact"
          variant="outlined"
          hide-details
          :disabled="disabled"
          class="audio-files__row-name"
        ></v-text-field>
        <span class="audio-files__row-file" :title="row.file.name">
          {{ row.file.name }}
          <span class="audio-files__row-length">{{ row.seconds === null ? "…" : formatLength(row.seconds) }}</span>
        </span>
        <v-btn
          icon="mdi-close"
          variant="text"
          size="small"
          :disabled="disabled"
          :title="$t('newSong.files.remove')"
          @click="removeRow(index)"
        ></v-btn>
      </div>
      <div v-if="multiple" class="audio-files__count" :class="{ 'is-over': rows.length > maxTracks }">
        {{ $t("newSong.files.count", { count: rows.length, max: maxTracks }) }}
      </div>
    </div>

    <p v-for="problem in problems" :key="problem" class="audio-files__problem">
      <v-icon icon="mdi-alert-outline" size="18"></v-icon>
      {{ problem }}
    </p>
    <p v-if="lengthWarning" class="audio-files__warning">
      <v-icon icon="mdi-information-outline" size="18"></v-icon>
      {{ lengthWarning }}
    </p>
  </div>
</template>

<script>
import { openFilesDialog } from "@/utils/domHelpers";
import { audioFileSeconds } from "@/services/SongLengthService";
import { trackNamesFromFiles } from "@/utils/newSongNames";
import { AUDIO_ACCEPT, formatLength, isAudioFile, lengthSpread, moveRowInPlace, showsTrackNames } from "@/utils/audioFileRows";

let nextRowId = 1;

export default {
  props: {
    /**
     * v-model:rows. Rows are added, removed, reordered, renamed and measured here ({ id, file, name, autoName,
     * seconds }, src/utils/audioFileRows.js); the list's order is the order of the tracks.
     */
    rows: { type: Array, required: true },
    /** Several files (tracks of one mix); otherwise one, and a new pick replaces it. */
    multiple: { type: Boolean, default: false },
    /** Fewer rows than this (but some) show `tooFewText`; above 1 the rows always get names. */
    minTracks: { type: Number, default: 1 },
    maxTracks: { type: Number, default: 1 },
    tooFewText: { type: String, default: "" },
    disabled: { type: Boolean, default: false },
  },
  /** files-changed: files were added or removed (the parent's guesses from the file names). */
  emits: ["update:rows", "files-changed"],
  data() {
    return {
      dragging: false,
      /** The row being moved by its handle (id), null when none. */
      movingRowId: null,
      /** Names of the dropped / picked files that are not audio. */
      skipped: [],
    };
  },
  computed: {
    namesShown() {
      return showsTrackNames({ multiple: this.multiple, minTracks: this.minTracks, count: this.rows.length });
    },
    problems() {
      const problems = [];
      if (this.skipped.length) problems.push(this.$t("newSong.files.notAudio", { files: this.skipped.join(", ") }));
      for (const row of this.rows.filter((entry) => Number.isNaN(entry.seconds))) {
        problems.push(this.$t("newSong.files.unreadable", { file: row.file.name }));
      }
      if (this.multiple && this.rows.length > this.maxTracks) {
        const extra = this.rows.length - this.maxTracks;
        problems.push(this.$t("newSong.files.tooMany", { max: this.maxTracks, extra }, extra));
      }
      if (this.tooFewText && this.rows.length && this.rows.length < this.minTracks) problems.push(this.tooFewText);
      if (this.namesShown && this.rows.some((row) => !row.name.trim())) problems.push(this.$t("newSong.files.nameMissing"));
      return problems;
    },
    lengthWarning() {
      const spread = this.multiple ? lengthSpread(this.rows) : null;
      if (!spread) return "";
      return this.$t("newSong.files.lengthsDiffer", { shortest: formatLength(spread.shortest), longest: formatLength(spread.longest) });
    },
  },
  methods: {
    formatLength,
    async chooseFiles() {
      const files = await openFilesDialog({ accept: AUDIO_ACCEPT });
      if (files.length) this.addFiles(files);
    },
    onDrop(event) {
      this.dragging = false;
      if (this.disabled) return;
      const files = Array.from(event.dataTransfer?.files || []);
      if (files.length) this.addFiles(files);
    },
    addFiles(files) {
      this.skipped = files.filter((file) => !isAudioFile(file)).map((file) => file.name);
      const audio = files.filter(isAudioFile);
      if (!audio.length) return;
      const added = (this.multiple ? audio : audio.slice(0, 1)).map((file) => ({ id: nextRowId++, file, name: "", autoName: "", seconds: null }));
      this.setRows([...(this.multiple ? this.rows : []), ...added]);
      for (const row of added) this.measure(row.id, row.file);
    },
    removeRow(index) {
      this.setRows(this.rows.filter((_, rowIndex) => rowIndex !== index));
    },
    /** A new list of files: names from the file names (one the user typed is kept), then the parent's guesses. */
    setRows(rows) {
      const names = trackNamesFromFiles(rows.map((row) => row.file.name));
      const named = rows.map((row, index) => ({
        ...row,
        name: !row.name || row.name === row.autoName ? names[index] : row.name,
        autoName: names[index],
      }));
      this.$emit("update:rows", named);
      this.$nextTick(() => this.$emit("files-changed"));
    },
    async measure(id, file) {
      let seconds;
      try {
        seconds = await audioFileSeconds(file);
      } catch (error) {
        console.warn("[audio-files] unreadable audio", file.name, error);
        seconds = NaN;
      }
      // The parent's copy of the row (reactive), once the new list has come back; gone when it was removed.
      await this.$nextTick();
      const row = this.rows.find((entry) => entry.id === id);
      if (row) row.seconds = seconds;
    },
    // Pointer events, not HTML drag and drop: a row on the move must not look like a file to the drop zone.
    startRowMove(event, row) {
      if (event.button !== 0 || this.disabled) return;
      this.movingRowId = row.id;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    moveRow(event) {
      if (this.movingRowId === null) return;
      const from = this.rows.findIndex((row) => row.id === this.movingRowId);
      const others = [...this.$refs.rows.querySelectorAll(".audio-files__row")].filter((_, index) => index !== from);
      const to = others.filter((element) => {
        const box = element.getBoundingClientRect();
        return event.clientY > box.top + box.height / 2;
      }).length;
      if (to === from) return;
      const rows = [...this.rows];
      moveRowInPlace(rows, from, to);
      this.$emit("update:rows", rows);
    },
    endRowMove() {
      this.movingRowId = null;
    },
  },
};
</script>

<style scoped>
.audio-files__drop {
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
.audio-files__drop.is-dragging {
  border-color: var(--lt-paint-right);
  background: rgba(130, 0, 130, 0.18);
}
.audio-files__drop.is-disabled {
  opacity: 0.6;
}
.audio-files__rows {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.audio-files__row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.audio-files__row.is-moving {
  border-radius: var(--lt-radius);
  background: var(--lt-card-hover);
}
.audio-files__row-handle {
  display: flex;
  margin-right: -8px;
  color: var(--lt-text-faint);
  cursor: grab;
  touch-action: none;
}
.audio-files__row-handle.is-disabled {
  cursor: default;
}
.audio-files__row.is-moving .audio-files__row-handle {
  color: var(--lt-text);
  cursor: grabbing;
}
.audio-files__row-number {
  width: 20px;
  text-align: right;
  color: var(--lt-text-faint);
}
.audio-files__row-name {
  flex: 0 0 200px;
}
.audio-files__row-file {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--lt-text-dim);
}
.audio-files__row-length {
  margin-left: 8px;
  color: var(--lt-text-faint);
}
.audio-files__count {
  margin-top: 4px;
  text-align: right;
  font-size: 13px;
  color: var(--lt-text-faint);
}
.audio-files__count.is-over {
  color: var(--lt-modified);
}
.audio-files__problem,
.audio-files__warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 10px;
  font-size: 14px;
}
.audio-files__problem {
  color: var(--lt-modified);
}
.audio-files__warning {
  color: var(--lt-text-dim);
}
.audio-files__problem .v-icon,
.audio-files__warning .v-icon {
  margin-top: 2px;
}
</style>
