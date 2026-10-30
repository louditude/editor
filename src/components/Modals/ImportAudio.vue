<template>
  <v-dialog v-model="isVisible" max-width="600px">
    <v-card>
      <v-card-title>{{ $t("importTrack.title") }}</v-card-title>
      <v-card-text>
        <v-btn size="large" color="primary" @click="uploadAudio">{{ uploadText }}</v-btn>
      </v-card-text>
      <v-card-text>
        <v-text-field
            :label="$t('importTrack.trackName')"
            v-model="description"
            outlined
        ></v-text-field>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="cancel">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" @click="importAudio" :disabled="!audioFile">
          {{ $t("importTrack.import") }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
const AUDIO_ACCEPT = ".mp3,.wav,.ogg,.flac,.m4a,audio/*";
const AUDIO_EXTENSIONS = /\.(mp3|wav|ogg|flac|m4a)$/i;

import { editorService } from "@/EditorService";
import { projectStore } from "@/store/project";
import { audioFileSeconds, refreshSongLength } from "@/services/SongLengthService";

let uploadedFileData;
export default {
  props: {
    visible: {
      type: Boolean,
      default: true
    },
  },
  data() {
    return {
      isVisible: this.visible, // Create local visibility state
      audioFile: null,
      description: "",
    };
  },
  computed: {
    uploadText: function() {
      window.test = projectStore;
      return this.audioFile?this.audioFile.name:this.$t("importTrack.upload");
    }
  },
  watch: {
    visible(val) {
      this.audioFile = null;
      this.description = "";
      this.isVisible = val; // Sync prop with local state
    },
    isVisible(val) {
      if (!val) this.$emit("close"); // Emit event when dialog is closed
    },
  },
  methods: {
    /*uploadAudioFile(event) {
      const file = event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        xmlContent.value = e.target.result;
        parseTracks(xmlContent.value);
      };
      reader.readAsText(file);
    },*/
    uploadAudio() {
      editorService.openFile(
          (file) => {
            this.audioFile = file;
          },
          (error) => {
            console.error(error);
          },
          AUDIO_ACCEPT
      );
    },
    cancel() {
      this.$emit("close");
    },
    importAudio() {
      const newAudio = {
        description: this.description || this.audioFile.name,
      };
      // MP3 only, with "Wrong audio!", turned WAV / OGG / FLAC away; every track is saved as Ogg anyway.
      if (!this.audioFile || !(this.audioFile.type.startsWith("audio/") || AUDIO_EXTENSIONS.test(this.audioFile.name))) {
        alert(this.$t("importTrack.errors.notAudio"));
        return;
      }
      const file = this.audioFile;
      const firstTrack = !projectStore._audios.length;
      projectStore.addAudio(file, this.description || file.name.replace(/\.[^/.]+$/, ""));
      // The song length is the length of the audio, whichever track is added (game T-259; it was set from the
      // first track only, and a replaced recording kept it)
      audioFileSeconds(file)
          .then(() => {
            refreshSongLength();
            if (firstTrack) {
              this.$emit("edit-project");
            }
          })
          .catch((error) => {
            console.error(error);
            alert(this.$t("importTrack.errors.unreadable", { error: error?.message || error }));
          });
      this.$emit("close");
    },
  },
};
</script>
