<template>
  <!-- Merge tracks (owner 2026-11-12): a split that went wrong becomes one track again. See docs/architecture/stem-engine.md -->
  <v-dialog :model-value="visible" max-width="600px" :persistent="merging" @update:model-value="(open) => !open && close()">
    <v-card>
      <v-card-title>{{ $t("mergeTracks.title") }}</v-card-title>
      <v-card-text>
        <p>{{ $t("mergeTracks.intro") }}</p>
        <div class="merge-tracks__list mt-3">
          <!-- Track names are song data (saved, shown in the game): shown as they are. -->
          <v-checkbox
            v-for="track in tracks"
            :key="track.index"
            v-model="picked"
            :value="track.index"
            :label="track.name"
            :disabled="merging"
            density="compact"
            hide-details
          ></v-checkbox>
        </div>
        <v-text-field
          v-model="name"
          :label="$t('mergeTracks.name')"
          :disabled="merging"
          density="compact"
          class="mt-3"
          hide-details
        ></v-text-field>
        <template v-if="picked.length >= 2">
          <p v-if="effects.parts.length" class="text-body-2 mt-3">
            {{ $t("mergeTracks.partsPlayOver", { parts: effects.parts.join(", ") }, effects.parts.length) }}
          </p>
          <p v-else class="text-body-2 text-medium-emphasis mt-3">{{ $t("mergeTracks.noParts") }}</p>
          <!-- The usual case after a guitar split (each guitar had its own track): a note, not a warning. -->
          <p v-if="effects.partly.length" class="text-body-2 text-medium-emphasis mt-2">
            {{ $t("mergeTracks.partly", { parts: effects.partly.join(", "), action: $t("checklist.items.link.title") }, effects.partly.length) }}
          </p>
        </template>
        <p class="text-caption text-medium-emphasis mt-3">{{ $t("mergeTracks.noUndo", { action: `${$t("lanes.split")} > ${$t("lanes.splitByNotes")}` }) }}</p>
        <v-alert v-if="error" type="error" density="compact" class="mt-3">{{ error }}</v-alert>
        <v-progress-linear v-if="merging" indeterminate class="mt-3"></v-progress-linear>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn :disabled="merging" @click="close">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" variant="flat" :disabled="picked.length < 2 || merging" :loading="merging" @click="merge">
          {{ $t("mergeTracks.merge", { count: picked.length }, picked.length) }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { defaultMergedName, mergeAudioTracks, mergeEffects, mergedPartTypes } from "@/services/AudioTrackEditService";
import { refreshLinkedLoudnessCurves } from "@/services/PresetLoudnessService";
import { errorText } from "@/i18n/errors";

export default {
  props: {
    visible: { type: Boolean, default: false },
    /** The track the dialog was opened from: ticked to start with. */
    audioIndex: { type: Number, default: -1 },
  },
  emits: ["close", "merged"],
  data() {
    return {
      picked: [],
      name: "",
      /** The name was typed: picking tracks no longer changes it. */
      nameTouched: false,
      merging: false,
      error: "",
    };
  },
  computed: {
    tracks() {
      return projectStore.getAudios().map((audio, index) => ({
        index,
        name: audio.description || this.$t("lanes.trackFallback", { n: index + 1 }),
      }));
    },
    effects() {
      return this.visible ? mergeEffects(this.picked) : { parts: [], partly: [], lyrics: 0 };
    },
    suggestedName() {
      const picked = [...this.picked].sort((a, b) => a - b);
      const names = picked.map((index) => projectStore.getAudios()[index]?.description || "");
      return defaultMergedName(names, mergedPartTypes(picked));
    },
  },
  watch: {
    visible(open) {
      if (!open) return;
      this.picked = this.audioIndex >= 0 ? [this.audioIndex] : [];
      this.nameTouched = false;
      this.name = this.suggestedName;
      this.error = "";
    },
    suggestedName(value) {
      if (!this.nameTouched) this.name = value;
    },
    name(value) {
      if (value !== this.suggestedName) this.nameTouched = true;
    },
  },
  methods: {
    close() {
      if (!this.merging) this.$emit("close");
    },
    async merge() {
      if (this.picked.length < 2 || this.merging) return;
      this.merging = true;
      this.error = "";
      // Saved into the song: the typed name, else the suggestion (English, like the stems).
      const name = String(this.name || "").trim() || this.suggestedName;
      try {
        const merged = await mergeAudioTracks({ indexes: [...this.picked], name });
        if (!merged) {
          this.error = this.$t("mergeTracks.changed");
          return;
        }
        // The parts' loudness curves were measured on the old tracks.
        refreshLinkedLoudnessCurves();
        this.$emit("merged", { name, count: this.picked.length });
        this.$emit("close");
      } catch (error) {
        this.error = errorText(error, this.$t("mergeTracks.failed"));
      } finally {
        this.merging = false;
      }
    },
  },
};
</script>

<style scoped>
.merge-tracks__list {
  max-height: 260px;
  overflow-y: auto;
}
</style>
