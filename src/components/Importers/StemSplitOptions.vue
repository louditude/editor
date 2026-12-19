<template>
  <!-- What to do with the one recording after an import: split it into stems (docs/architecture/stem-engine.md). Full
       only; in Light the boxes explain that. -->
  <div v-if="available || locked" class="stem-split">
    <v-checkbox
      :model-value="options.split"
      :label="$t('importers.splitStems')"
      density="compact"
      hide-details
      :disabled="disabled"
      @click.capture="onClick"
      @update:model-value="set({ split: $event === true })"
    ></v-checkbox>
    <v-checkbox
      v-if="guitars.length >= 2"
      :model-value="options.guitars && !options.moves.guitar"
      :label="$t('importers.splitGuitars', { parts: guitars.join(', ') })"
      density="compact"
      hide-details
      class="ml-8"
      :disabled="disabled || (available && !options.split) || Boolean(options.moves.guitar)"
      @click.capture="onClick"
      @update:model-value="set({ guitars: $event === true })"
    ></v-checkbox>
    <StemMoveOptions v-if="available" :model-value="options.moves" class="ml-8 mt-2" :disabled="disabled || !options.split" @update:model-value="set({ moves: $event })" />
  </div>
</template>

<script>
import StemMoveOptions from "@/components/StemMoveOptions.vue";
import { isElectronStemSplitAvailable } from "@/platform/electronShell";
import { isFullEdition } from "@/platform/edition";
import { FULL_FEATURES, isFullFeatureLocked, requireFullVersion } from "@/platform/fullVersionGate";

const OFF = { split: false, guitars: false, moves: {} };

export default {
  components: { StemMoveOptions },
  props: {
    /** { split, guitars, moves } (readStemOptions in src/importers/songDraft.js), null = not set yet. */
    modelValue: { type: Object, default: null },
    /** Names of the song's guitar parts; with two or more the guitar stem can be split between them. */
    guitars: { type: Array, default: () => [] },
    disabled: { type: Boolean, default: false },
  },
  emits: ["update:modelValue"],
  data() {
    return { available: isFullEdition() && isElectronStemSplitAvailable(), locked: isFullFeatureLocked() };
  },
  computed: {
    options() {
      return this.modelValue || OFF;
    },
  },
  created() {
    if (this.available && !this.modelValue) this.$emit("update:modelValue", { split: true, guitars: true, moves: {} });
  },
  methods: {
    set(change) {
      this.$emit("update:modelValue", { ...this.options, ...change });
    },
    onClick(event) {
      if (!requireFullVersion(FULL_FEATURES.stemSplit)) event.preventDefault();
    },
  },
};
</script>
