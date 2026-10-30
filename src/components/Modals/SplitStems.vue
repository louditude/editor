<template>
  <!-- "Split into stems" on the audio lane (only with a single full-mix track): docs/architecture/stem-engine.md -->
  <v-dialog :model-value="visible" max-width="560px" @update:model-value="(open) => !open && $emit('close')">
    <v-card>
      <v-card-title>{{ $t("splitStems.title") }}</v-card-title>
      <v-card-text>
        <p>{{ $t("splitStems.intro", { track: trackName }) }}</p>
        <v-checkbox v-model="splitGuitars" :disabled="guitarParts.length < 2 || guitarGone" density="compact" hide-details class="mt-2">
          <template #label>
            <template v-if="guitarParts.length >= 2">
              {{ $t("splitStems.splitGuitarsParts", { parts: guitarParts.map((part) => part.name).join(", ") }) }}
            </template>
            <template v-else>{{ $t("splitStems.splitGuitars") }}</template>
          </template>
        </v-checkbox>
        <p v-if="guitarParts.length < 2" class="text-caption text-medium-emphasis ml-8">
          {{ $t("splitStems.needsTwoGuitars", { action: $t("lanes.importPart") }) }}
        </p>
        <StemMoveOptions v-model="stemMoves" class="mt-3" />
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="$emit('close')">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" variant="flat" @click="start">{{ $t("splitStems.start") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { guitarPartsForSplit } from "@/stemEngine/guitarParts";
import StemMoveOptions from "@/components/StemMoveOptions.vue";

export default {
  components: { StemMoveOptions },
  props: {
    visible: { type: Boolean, default: false },
    audioIndex: { type: Number, default: -1 },
  },
  emits: ["close", "split"],
  data() {
    return {
      splitGuitars: true,
      stemMoves: {},
    };
  },
  computed: {
    trackName() {
      return projectStore.getAudios()[this.audioIndex]?.description || this.$t("splitStems.thisTrack");
    },
    guitarParts() {
      return this.visible ? guitarPartsForSplit(projectStore.getInstruments()) : [];
    },
    /** "This song has no guitar": no Guitar stem to split by part. */
    guitarGone() {
      return Boolean(this.stemMoves.guitar);
    },
  },
  watch: {
    visible(open) {
      if (open) {
        this.splitGuitars = true;
        this.stemMoves = {};
      }
    },
  },
  methods: {
    start() {
      // Read the guitar parts before closing: the list is only computed while the dialog is open.
      const splitGuitars = this.splitGuitars && this.guitarParts.length >= 2 && !this.guitarGone;
      this.$emit("split", { audioIndex: this.audioIndex, splitGuitars, stemMoves: this.stemMoves });
      this.$emit("close");
    },
  },
};
</script>
