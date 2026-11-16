<template>
  <div class="preset-panel lt-panel">
    <div class="preset-panel__what">
      <div class="preset-panel__title">{{ title }}</div>
      <div class="lt-caption">{{ range }}</div>
    </div>
    <div class="preset-panel__presets">
      <span class="lt-caption">{{ $t("presetLane.plays") }}</span>
      <button
        v-for="(preset, index) in presets"
        :key="index"
        type="button"
        class="preset-panel__preset"
        :class="{ 'is-current': pickedPresets.includes(index) }"
        :style="{ '--preset-color': color(index) }"
        :title="$t('presetLane.usePreset', { name: preset.name })"
        @click="$emit('set-preset', index)"
      >{{ preset.name }}</button>
    </div>
    <div class="preset-panel__actions">
      <v-btn size="small" variant="outlined" prepend-icon="mdi-content-cut" :title="$t('presetLane.splitHint')" @click="$emit('split')">{{ $t("presetLane.split") }}</v-btn>
      <v-btn size="small" variant="text" prepend-icon="mdi-delete-outline" :title="$t('presetLane.removeHint')" @click="$emit('remove')">{{ $t("presetLane.remove") }}</v-btn>
    </div>
  </div>
</template>

<script>
/**
 * Under the lanes while preset blocks are picked (docs/flows/preset-lanes.md): which preset they play, split at the
 * playhead, delete (the block before plays on).
 */
import { PRESET_COLORS } from "@/utils/presetBlocks";

export default {
  props: {
    partName: { type: String, default: "" },
    presets: { type: Array, default: () => [] },
    /** The picked blocks: [{ index, block }] */
    picked: { type: Array, default: () => [] },
    formatTime: { type: Function, required: true },
  },
  emits: ["set-preset", "split", "remove"],
  computed: {
    pickedPresets() {
      return [...new Set(this.picked.map(({ block }) => block.preset))];
    },
    title() {
      const count = this.picked.length;
      return count > 1 ? `${this.partName} · ${this.$t("presetLane.blocksPicked", { count }, count)}` : this.partName;
    },
    range() {
      const block = this.picked[0]?.block;
      if (!block) return "";
      const end = block.end == null ? this.$t("lights.songEnd") : this.formatTime(block.end);
      return `${this.formatTime(block.start)} – ${end}`;
    },
  },
  methods: {
    color(index) {
      return PRESET_COLORS[index % PRESET_COLORS.length];
    },
  },
};
</script>

<style scoped>
.preset-panel {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  padding: 12px 14px;
}
.preset-panel__what {
  min-width: 140px;
}
.preset-panel__title {
  font-size: 15px;
  font-weight: 700;
}
.preset-panel__presets {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.preset-panel__preset {
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 13px;
  color: var(--lt-text);
  border: 1px solid color-mix(in srgb, var(--preset-color) 70%, transparent);
  background: color-mix(in srgb, var(--preset-color) 22%, transparent);
  transition: background var(--lt-fast) var(--lt-ease);
}
.preset-panel__preset:hover {
  background: color-mix(in srgb, var(--preset-color) 40%, transparent);
}
.preset-panel__preset.is-current {
  border: 2px solid #fff;
  box-shadow: 0 0 8px rgba(255, 255, 255, 0.4);
}
.preset-panel__actions {
  display: flex;
  gap: 6px;
  margin-left: auto;
}
</style>
