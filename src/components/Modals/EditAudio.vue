<template>
  <v-dialog v-model="isVisible" max-width="600px" :persistent="merging">
    <v-card>
      <v-card-title>{{ $t("editTrack.title") }}</v-card-title>
      <v-card-text>
        <v-text-field
            :label="$t('editTrack.trackName')"
            v-model="description"
            outlined
        ></v-text-field>
        <!-- Merge into another track (owner 2026-12-06): this track's sound goes into the picked one. -->
        <template v-if="mergeTargets.length">
          <div class="d-flex align-center edit-audio__merge">
            <v-select
              v-model="mergeInto"
              :items="mergeTargets"
              :label="$t('editTrack.mergeInto')"
              :disabled="merging"
              density="compact"
              variant="underlined"
              hide-details
            ></v-select>
            <v-btn
              variant="outlined"
              prepend-icon="mdi-call-merge"
              :disabled="mergeInto === null"
              :loading="merging"
              @click="mergeIntoTrack"
            >{{ $t("editTrack.merge") }}</v-btn>
          </div>
          <p v-if="mergeInto !== null" class="text-caption text-medium-emphasis mt-2">
            {{ $t("editTrack.mergeHint", { track: mergeTargetName }) }}
          </p>
          <v-alert v-if="mergeError" type="error" density="compact" class="mt-2">{{ mergeError }}</v-alert>
        </template>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="downloadAudio" :disabled="!hasAudioFile || merging" color="primary" variant="outlined">{{ $t("editTrack.download") }}</v-btn>
        <v-btn :disabled="merging" @click="cancel">{{ $t("common.cancel") }}</v-btn>
        <v-btn v-if="tracksCount > 1" :disabled="merging" color="red" @click="deleteAudio">{{ $t("common.delete") }}</v-btn>
        <v-btn color="primary" :disabled="merging" @click="saveAudio">{{ $t("common.save") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { triggerDownload } from "@/utils/domHelpers";
import { mergeIntoTrack } from "@/services/AudioTrackEditService";
import { refreshLinkedLoudnessCurves } from "@/services/PresetLoudnessService";

export default {
  emits: ["close"],
  props: {
    audioIndex: Number,
    visible: Boolean,
  },
  watch: {
    visible(val) {
      this.description = projectStore._audios[this.audioIndex]?projectStore._audios[this.audioIndex].description:'';
      this.mergeInto = null;
      this.mergeError = "";
      this.isVisible = val; // Sync prop with local state
    },
    isVisible(val) {
      if (!val) {
        this.$emit("close"); // Emit event when dialog is closed
      }
    }
  },
  computed : {
    tracksCount() {
      return projectStore._audios.length;
    },
    hasAudioFile() {
      const audio = projectStore._audios[this.audioIndex];
      return audio && (audio.file instanceof Blob || audio.file instanceof File);
    },
    /** The other tracks this one can be merged into (names are song data: shown as they are). */
    mergeTargets() {
      if (!this.hasAudioFile) return [];
      return projectStore.getAudios()
        .map((audio, index) => ({ title: audio.description || this.$t("editTrack.fallbackName", { n: index + 1 }), value: index, file: audio.file }))
        .filter((item) => item.value !== this.audioIndex && item.file instanceof Blob)
        .map(({ title, value }) => ({ title, value }));
    },
    mergeTargetName() {
      return this.mergeTargets.find((item) => item.value === this.mergeInto)?.title || "";
    },
  },
  data() {
    return {
      description: "",
      isVisible: this.visible, // Create local visibility state
      /** "Merge into": the picked track's index, null when none. */
      mergeInto: null,
      merging: false,
      mergeError: "",
    };
  },
  methods: {
    cancel() {
      if (this.merging) return;
      this.$emit("close");
    },
    /** This track's sound goes into the picked track, which keeps its place and name; this track leaves. */
    async mergeIntoTrack() {
      if (this.mergeInto === null || this.merging) return;
      this.merging = true;
      this.mergeError = "";
      try {
        const merged = await mergeIntoTrack({ from: this.audioIndex, into: this.mergeInto });
        if (!merged) {
          this.mergeError = this.$t("mergeTracks.changed");
          return;
        }
        // The parts over the picked track now hear both sounds: measure their loudness curves again.
        refreshLinkedLoudnessCurves();
        this.$emit("close");
      } catch (error) {
        console.error("Merge into a track failed:", error);
        this.mergeError = `${this.$t("mergeTracks.failed")}: ${error?.message || error}`;
      } finally {
        this.merging = false;
      }
    },
    deleteAudio() {
      const removedIndex = this.audioIndex;
      const wasActive = projectStore.getActiveAudioId() === removedIndex;
      projectStore._audios.splice(removedIndex, 1);
      projectStore.clearVolumes();
      projectStore.remapInstrumentAudioIdsAfterAudioDeleted(removedIndex);
      // The active track was deleted: its index may now hold another file (the waveform and the player
      // kept playing the deleted one), so make them reload.
      if (wasActive) projectStore.audioRevision++;

      this.$emit("close");
    },
    saveAudio() {
      projectStore._audios[this.audioIndex].description = this.description;
      this.$emit("close");
    },
    downloadAudio() {
      const audio = projectStore._audios[this.audioIndex];
      if (!audio || !(audio.file instanceof Blob || audio.file instanceof File)) {
        return;
      }

      // Name from the description, extension from the file (tracks are MP3, Ogg stems, WAV…)
      const extension = (audio.file instanceof File && /\.([a-z0-9]{2,5})$/i.exec(audio.file.name)?.[1]) || (audio.file.type === "audio/ogg" ? "ogg" : "mp3");
      let filename = `audio-track.${extension}`;
      if (audio.description) {
        // Sanitize filename: remove invalid characters
        const sanitized = audio.description.replace(/[<>:"/\\|?*]/g, "_");
        filename = `${sanitized}.${extension}`;
      } else if (audio.file instanceof File && audio.file.name) {
        filename = audio.file.name;
      }

      triggerDownload(audio.file, filename);
    },
  },
};
</script>

<style scoped>
.edit-audio__merge {
  gap: 16px;
}
</style>
