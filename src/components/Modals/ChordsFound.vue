<template>
  <v-dialog persistent :model-value="state.visible" max-width="560px" :z-index="3000">
    <v-card>
      <v-card-title>{{ $t("chords.found.title") }}</v-card-title>
      <v-card-text>
        <p class="mb-2">{{ $t("chords.found.intro") }}</p>
        <p class="mb-3 chords-found__list">{{ namesText }}</p>
        <p class="mb-2 text-body-2">{{ $t("chords.found.changes", { n: detected }, detected) }}</p>
        <p class="mb-2 text-body-2 text-medium-emphasis">{{ $t("chords.found.accuracy") }}</p>
        <p v-if="written > 0" class="mb-2 text-body-2 text-medium-emphasis">
          {{ $t("chords.found.writtenStay", { n: written }, written) }}
        </p>
        <p class="mb-0">{{ $t("chords.found.question") }}</p>
        <p v-if="error" class="mt-3 text-error text-body-2">{{ error }}</p>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn :disabled="busy" :loading="busy" @click="remove">{{ $t("chords.found.remove") }}</v-btn>
        <v-btn color="primary" :disabled="busy" @click="keep">{{ $t("chords.found.keep") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { chordQuestion } from "@/services/chords/chordQuestion";
import { refreshProjectChords } from "@/services/chords/ProjectChordService";

/** How many found chord names the dialog lists before "…". */
const LISTED = 14;

/**
 * "Chords found by the notes — show them to players?" after an import (docs/reference/chord-names.md).
 * Keep: nothing changes. Don't show: the found chords leave every part (written names stay).
 */
export default {
  data() {
    return { state: chordQuestion, busy: false, error: "" };
  },
  computed: {
    summary() {
      return this.state.summary || {};
    },
    detected() {
      return Number(this.summary.detected) || 0;
    },
    written() {
      return Number(this.summary.tab) || 0;
    },
    namesText() {
      const names = Array.isArray(this.summary.detectedNames) ? this.summary.detectedNames : [];
      const shown = names.slice(0, LISTED).join("  ");
      return names.length > LISTED ? `${shown}  …` : shown;
    },
  },
  methods: {
    keep() {
      this.error = "";
      this.state.visible = false;
    },
    async remove() {
      this.busy = true;
      this.error = "";
      try {
        await refreshProjectChords({ detect: false });
        this.state.visible = false;
      } catch (error) {
        console.error("[chords] removing found chords failed:", error);
        this.error = this.$t("chords.errors.failed", { error: error?.message || String(error) });
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>

<style scoped>
.chords-found__list {
  font-weight: 600;
  word-spacing: 0.3em;
}
</style>
