<template>
  <!-- Split by notes on an audio lane (owner 2026-11-12): one track -> one track per picked part. docs/architecture/stem-engine.md -->
  <v-dialog :model-value="visible" max-width="600px" @update:model-value="(open) => !open && $emit('close')">
    <v-card>
      <v-card-title>{{ $t("splitByNotes.title") }}</v-card-title>
      <v-card-text>
        <p>{{ $t("splitByNotes.intro", { track: trackName }) }}</p>
        <template v-if="parts.length >= 2">
          <div class="split-by-notes__list mt-3">
            <!-- Part names are song data: shown as they are. -->
            <v-checkbox
              v-for="part in parts"
              :key="part.index"
              v-model="picked"
              :value="part.index"
              :label="partLabel(part)"
              density="compact"
              hide-details
            ></v-checkbox>
          </div>
          <p v-if="picked.length < 2" class="text-caption text-medium-emphasis mt-2">{{ $t("splitByNotes.pickTwo") }}</p>
          <p v-else class="text-body-2 mt-2">{{ $t("splitByNotes.result", { count: resultCount }, resultCount) }}</p>
        </template>
        <p v-else class="text-body-2 mt-3">{{ $t("splitByNotes.fewParts", { action: $t("lanes.importPart") }) }}</p>
        <v-alert v-if="room < 2" type="warning" density="compact" class="mt-3">
          {{ $t("splitByNotes.noRoom", { max: maxTracks }) }}
        </v-alert>
        <p class="text-body-2 mt-3">{{ $t("splitByNotes.links") }}</p>
        <p class="text-caption text-medium-emphasis mt-2">{{ $t("splitByNotes.how", { action: $t("lanes.splitIntoStems") }) }}</p>
        <p class="text-caption text-medium-emphasis mt-1">{{ $t("splitByNotes.rest") }}</p>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="$emit('close')">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" variant="flat" :disabled="!canStart" @click="start">{{ $t("splitByNotes.start") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { partsForSplit } from "@/stemEngine/guitarParts";
import { MAX_GAME_AUDIO_TRACKS } from "@/constants/stemAudio";
import { INSTRUMENT_TYPE } from "@/constants/instrumentTypes";

/** INSTRUMENT_TYPE -> the instrument word under the part (instrumentTypes.*). */
const TYPE_KEYS = {
  [INSTRUMENT_TYPE.GUITAR]: "lanes.instrumentTypes.guitar",
  [INSTRUMENT_TYPE.BASS]: "lanes.instrumentTypes.bass",
  [INSTRUMENT_TYPE.PIANO]: "lanes.instrumentTypes.piano",
};

export default {
  props: {
    visible: { type: Boolean, default: false },
    audioIndex: { type: Number, default: -1 },
  },
  emits: ["close", "split"],
  data() {
    return {
      picked: [],
    };
  },
  computed: {
    maxTracks() {
      return MAX_GAME_AUDIO_TRACKS;
    },
    trackName() {
      return projectStore.getAudios()[this.audioIndex]?.description || this.$t("splitStems.thisTrack");
    },
    parts() {
      return this.visible ? partsForSplit(projectStore.getInstruments()) : [];
    },
    /** New tracks the song can take in place of this one (the game plays at most MAX_GAME_AUDIO_TRACKS). */
    room() {
      return MAX_GAME_AUDIO_TRACKS - (projectStore.getAudioCount() - 1);
    },
    /** One track per picked part and one for the rest, as far as there is room (the sidecar shares out the rest). */
    resultCount() {
      return Math.max(2, Math.min(this.room, this.picked.length + 1));
    },
    canStart() {
      return this.picked.length >= 2 && this.room >= 2;
    },
  },
  watch: {
    visible(open) {
      if (!open) return;
      // The parts that play over this track are the ones most likely in it.
      const linked = this.parts.filter((part) =>
        (projectStore.getInstruments()[part.index]?.audioIds || []).map(Number).includes(this.audioIndex)
      );
      this.picked = linked.length >= 2 ? linked.map((part) => part.index) : [];
    },
  },
  methods: {
    partLabel(part) {
      const kind = TYPE_KEYS[part.type];
      return kind ? `${part.name} · ${this.$t(kind)}` : part.name;
    },
    start() {
      if (!this.canStart) return;
      // Read the parts before closing: the list is only computed while the dialog is open.
      const parts = this.parts.filter((part) => this.picked.includes(part.index));
      this.$emit("split", { audioIndex: this.audioIndex, parts, maxTracks: this.resultCount });
      this.$emit("close");
    },
  },
};
</script>

<style scoped>
.split-by-notes__list {
  max-height: 260px;
  overflow-y: auto;
}
</style>
