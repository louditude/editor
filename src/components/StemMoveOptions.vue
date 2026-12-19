<template>
  <!-- Stems the song does not have, and where their sound goes (docs/architecture/stem-engine.md) -->
  <div class="stem-moves">
    <p class="text-caption text-medium-emphasis mb-1">{{ $t("stemMoves.hint") }}</p>
    <div v-for="row in rows" :key="row.stem" class="stem-moves__row">
      <v-checkbox
        :model-value="row.absent"
        :label="$t(`stemMoves.no.${row.stem}`)"
        density="compact"
        hide-details
        :disabled="disabled"
        @update:model-value="setAbsent(row.stem, $event)"
      ></v-checkbox>
      <v-select
        v-if="row.absent"
        :model-value="modelValue[row.stem]"
        :items="row.targets"
        :label="$t('stemMoves.moveTo')"
        class="stem-moves__target"
        density="compact"
        variant="underlined"
        hide-details
        :disabled="disabled"
        @update:model-value="setTarget(row.stem, $event)"
      ></v-select>
    </div>
  </div>
</template>

<script>
import { STEM_MOVE_NAMES, setStemAbsent, stemMoveTargets } from "@/stemEngine/stemMoves";

/** The rows of "This song has no guitar" + the track its sound goes to; v-model: { guitar: "bass" }. */
export default {
  props: {
    modelValue: { type: Object, default: () => ({}) },
    disabled: { type: Boolean, default: false },
  },
  emits: ["update:modelValue"],
  computed: {
    rows() {
      return STEM_MOVE_NAMES.map((stem) => ({
        stem,
        absent: Boolean(this.modelValue[stem]),
        // Stem names stay English: they are the track names (docs/architecture/localization.md).
        targets: stemMoveTargets(stem, this.modelValue).map((role) => ({ title: role, value: role.toLowerCase() })),
      }));
    },
  },
  methods: {
    setAbsent(stem, absent) {
      this.$emit("update:modelValue", setStemAbsent(this.modelValue, stem, Boolean(absent)));
    },
    setTarget(stem, target) {
      this.$emit("update:modelValue", { ...this.modelValue, [stem]: target });
    },
  },
};
</script>

<style scoped>
.stem-moves__row {
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 40px;
}
.stem-moves__row :deep(.v-checkbox) {
  flex: 0 0 auto;
}
.stem-moves__target {
  flex: 0 1 200px;
  min-width: 140px;
}
</style>
