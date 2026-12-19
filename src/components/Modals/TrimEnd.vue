<template>
  <!-- Trim the end (owner 2026-11-13): the song ends at a new time, audio and everything timed after it go. See docs/flows/trim-end.md -->
  <v-dialog :model-value="visible" max-width="560px" :persistent="trimming" @update:model-value="(open) => !open && close()">
    <v-card>
      <v-card-title>{{ $t("trimEnd.title") }}</v-card-title>
      <v-card-text>
        <p>{{ $t("trimEnd.intro") }}</p>
        <p class="text-body-2 text-medium-emphasis mt-2">
          {{ length > 0 ? $t("trimEnd.length", { length: formatTime(length) }) : $t("trimEnd.measuring") }}
        </p>
        <div class="trim-end__fields mt-3">
          <v-text-field
            v-model="endText"
            :label="$t('trimEnd.end')"
            :disabled="trimming || !(length > 0)"
            :error-messages="endError"
            density="compact"
            autofocus
            @keydown.enter="trim"
          ></v-text-field>
          <v-text-field
            v-model="fadeText"
            :label="$t('trimEnd.fade')"
            :disabled="trimming"
            :error-messages="fadeError"
            density="compact"
          ></v-text-field>
        </div>
        <template v-if="end !== null && !endError">
          <p class="text-body-2">{{ $t("trimEnd.cut", { cut: formatTime(length - end) }) }}</p>
          <p v-if="removedItems.length" class="text-body-2 mt-1">{{ $t("trimEnd.removed", { items: removedItems.join(", ") }) }}</p>
          <p v-else class="text-body-2 text-medium-emphasis mt-1">{{ $t("trimEnd.nothingElse") }}</p>
        </template>
        <p class="text-caption text-medium-emphasis mt-3">{{ $t("trimEnd.noUndo") }}</p>
        <v-alert v-if="error" type="error" density="compact" class="mt-3">{{ error }}</v-alert>
        <v-progress-linear v-if="trimming" indeterminate class="mt-3"></v-progress-linear>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn :disabled="trimming" @click="close">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" variant="flat" prepend-icon="mdi-content-cut" :disabled="!canTrim" :loading="trimming" @click="trim">
          {{ $t("trimEnd.trim") }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { measureSongLength } from "@/services/SongLengthService";
import { MIN_SONG_SECONDS, previewTrim, trimSongEnd } from "@/services/SongTrimService";
import { parseSongTime } from "@/utils/songTrim";
import { decimalSeparator } from "@/i18n";
import { errorText } from "@/i18n/errors";

/** The longest fade the field takes, in seconds. */
const MAX_FADE_SECONDS = 30;

export default {
  props: {
    visible: { type: Boolean, default: false },
    /** The cursor's time when the dialog was opened: the end to start with. */
    time: { type: Number, default: -1 },
  },
  emits: ["close", "trimmed"],
  data() {
    return {
      /** The song's length now (the longest track), 0 while it is measured. */
      length: 0,
      endText: "",
      fadeText: "0",
      trimming: false,
      error: "",
    };
  },
  computed: {
    end() {
      return parseSongTime(this.endText);
    },
    endError() {
      if (!(this.length > 0) || this.endText === "") return "";
      const end = this.end;
      if (end === null || end < MIN_SONG_SECONDS || end >= this.length - 0.001) {
        return this.$t("trimEnd.invalidEnd", { min: this.formatTime(MIN_SONG_SECONDS), max: this.formatTime(this.length) });
      }
      return "";
    },
    fade() {
      const value = Number(String(this.fadeText ?? "").trim().replace(",", ".") || 0);
      return Number.isFinite(value) ? value : null;
    },
    fadeError() {
      const fade = this.fade;
      if (fade === null || fade < 0 || fade > MAX_FADE_SECONDS) return this.$t("trimEnd.invalidFade", { max: MAX_FADE_SECONDS });
      return "";
    },
    canTrim() {
      return this.length > 0 && this.end !== null && !this.endError && !this.fadeError && !this.trimming;
    },
    /** "12 notes (Lead 8, Bass 4)", "3 lyric lines", ... */
    removedItems() {
      if (!this.visible || this.end === null || this.endError) return [];
      const removed = previewTrim(this.end);
      const items = [];
      if (removed.notes) {
        const parts = removed.parts.filter((part) => part.notes).map((part) => `${part.name} ${part.notes}`).join(", ");
        items.push(this.$t("trimEnd.items.notes", { count: removed.notes, parts }, removed.notes));
      }
      const counted = [["lyricLines", removed.lyricLines], ["presetChanges", removed.presetChanges], ["lightBlocks", removed.lightBlocks], ["bars", removed.bars], ["syncPoints", removed.syncPoints]];
      for (const [key, count] of counted) {
        if (count) items.push(this.$t(`trimEnd.items.${key}`, { count }, count));
      }
      return items;
    },
  },
  watch: {
    async visible(open) {
      if (!open) return;
      this.error = "";
      this.fadeText = "0";
      this.length = 0;
      this.endText = "";
      const measured = await measureSongLength();
      if (!this.visible) return;
      this.length = Number(measured.seconds) || 0;
      if (!(this.length > 0)) {
        this.error = this.$t("trimEnd.notMeasured");
        return;
      }
      const start = this.time > MIN_SONG_SECONDS && this.time < this.length ? this.time : this.length;
      this.endText = this.formatTime(start);
    },
  },
  methods: {
    /** m:ss.ss with the language's decimal separator: the cursor's place, to the hundredth. */
    formatTime(seconds) {
      const value = Math.max(0, Math.round(Number(seconds) * 100) / 100);
      const minutes = Math.floor(value / 60);
      const rest = value - minutes * 60;
      return `${minutes}:${rest.toFixed(2).padStart(5, "0").replace(".", decimalSeparator())}`;
    },
    close() {
      if (!this.trimming) this.$emit("close");
    },
    async trim() {
      if (!this.canTrim) return;
      this.trimming = true;
      this.error = "";
      const end = this.end;
      try {
        const result = await trimSongEnd({ end, fadeSeconds: this.fade });
        if (!result.ok) {
          this.error = this.$t("trimEnd.changed");
          return;
        }
        this.$emit("trimmed", { end, ...result });
        this.$emit("close");
      } catch (error) {
        this.error = errorText(error, this.$t("trimEnd.failed"));
      } finally {
        this.trimming = false;
      }
    },
  },
};
</script>

<style scoped>
.trim-end__fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
</style>
