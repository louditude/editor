<template>
  <!-- What to do with the recording after an import, of one song or of many: split it into stems (docs/architecture/stem-engine.md). Full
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
      v-if="many || guitars.length >= 2"
      :model-value="options.guitars && !options.moves.guitar"
      :label="many ? $t('importers.batch.splitGuitars') : $t('importers.splitGuitars', { parts: guitars.join(', ') })"
      density="compact"
      hide-details
      class="ml-8"
      :disabled="disabled || (available && !options.split) || Boolean(options.moves.guitar)"
      @click.capture="onClick"
      @update:model-value="set({ guitars: $event === true })"
    ></v-checkbox>
    <!-- What a song does not have is known for one song; for many it is the exception -->
    <component :is="many ? 'AdvancedSection' : 'div'" v-if="available && (options.split || !many)" :label="many ? $t('stemMoves.title') : undefined" class="ml-8 mt-2">
      <StemMoveOptions :model-value="options.moves" :disabled="disabled || !options.split" @update:model-value="set({ moves: $event })" />
    </component>
  </div>
</template>

<script>
import AdvancedSection from "@/components/AdvancedSection.vue";
import StemMoveOptions from "@/components/StemMoveOptions.vue";
import { isElectronStemSplitAvailable } from "@/platform/electronShell";
import { isFullEdition } from "@/platform/edition";
import { FULL_FEATURES, isFullFeatureLocked, requireFullVersion } from "@/platform/fullVersionGate";

const OFF = { split: false, guitars: false, moves: {} };

export default {
  components: { AdvancedSection, StemMoveOptions },
  props: {
    /** { split, guitars, moves } (readStemOptions in src/importers/songDraft.js), null = not set yet. */
    modelValue: { type: Object, default: null },
    /** Names of the song's guitar parts; with two or more the guitar stem can be split between them. */
    guitars: { type: Array, default: () => [] },
    /** For many songs at once: their parts are not known yet. */
    many: { type: Boolean, default: false },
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
