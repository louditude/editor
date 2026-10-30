<template>
  <v-dialog v-model="isVisible" max-width="600px">
    <v-card>
      <v-card-title>{{ $t("editTrack.title") }}</v-card-title>
      <v-card-text>
        <v-text-field
            :label="$t('editTrack.trackName')"
            v-model="description"
            outlined
        ></v-text-field>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="downloadAudio" :disabled="!hasAudioFile" color="primary" variant="outlined">{{ $t("editTrack.download") }}</v-btn>
        <v-btn @click="cancel">{{ $t("common.cancel") }}</v-btn>
        <v-btn v-if="tracksCount > 1" color="red" @click="deleteAudio">{{ $t("common.delete") }}</v-btn>
        <v-btn color="primary" @click="saveAudio">{{ $t("common.save") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { triggerDownload } from "@/utils/domHelpers";

export default {
  emits: ["close"],
  props: {
    audioIndex: Number,
    visible: Boolean,
  },
  watch: {
    visible(val) {
      this.description = projectStore._audios[this.audioIndex]?projectStore._audios[this.audioIndex].description:'';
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
  },
  data() {
    return {
      description: "",
      isVisible: this.visible, // Create local visibility state
    };
  },
  methods: {
    cancel() {
      this.$emit("close");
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
