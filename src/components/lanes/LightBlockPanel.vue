<template>
  <div class="light-panel lt-panel">
    <div class="light-panel__palette">
      <span class="lt-caption">{{ $t("lights.palette") }}</span>
      <div class="light-panel__swatches">
        <button
          v-for="hex in colors"
          :key="hex"
          type="button"
          class="light-panel__swatch"
          :class="{ 'is-current': pickedColors.includes(hex) }"
          :style="{ background: hex }"
          :title="hasSelection ? $t('lights.useColor', { hex }) : $t('lights.pickColor', { hex })"
          @click="hasSelection ? $emit('patch', { color: hex }) : $emit('pick-color', hex)"
        ></button>
        <!-- The editor's colour picker from before the lanes (show-swatches): it colours the picked blocks as it moves -->
        <v-menu v-if="hasSelection" v-model="pickerOpen" :close-on-content-click="false">
          <template #activator="{ props }">
            <button v-bind="props" type="button" class="light-panel__swatch light-panel__swatch--add" :title="$t('lights.customColor')">
              <v-icon icon="mdi-eyedropper-variant" size="16"></v-icon>
            </button>
          </template>
          <v-card>
            <v-color-picker :model-value="current.color" mode="hex" dot-size="12" show-swatches @update:model-value="setColor"></v-color-picker>
          </v-card>
        </v-menu>
      </div>
      <v-btn v-if="hasCover" size="x-small" variant="text" prepend-icon="mdi-image-outline" @click="$emit('palette-from-cover')">
        {{ $t("lights.fromCover") }}
      </v-btn>
    </div>

    <div v-if="!hasSelection" class="light-panel__hint">{{ $t("lights.hint") }}</div>

    <div v-else class="light-panel__fields">
      <div class="light-panel__what">
        <div class="light-panel__title">{{ title }}</div>
        <div class="lt-caption">{{ range }}</div>
      </div>
      <v-select
        class="light-panel__field"
        :label="$t('lights.source')"
        :items="sourceItems"
        :model-value="current.source"
        density="compact"
        hide-details
        @update:model-value="setSource"
      ></v-select>
      <v-select
        v-if="paramItems.length"
        class="light-panel__field"
        :label="$t('lights.sourceOption')"
        :items="paramItems"
        :model-value="current.source_param"
        density="compact"
        hide-details
        @update:model-value="$emit('patch', { source_param: String($event) })"
      ></v-select>
      <label class="light-panel__slider">
        <span class="lt-caption">{{ $t("lights.brightness") }} · {{ Math.round(current.brightness * 100) }}%</span>
        <v-slider
          :model-value="current.brightness"
          min="0"
          max="1"
          step="0.05"
          hide-details
          density="compact"
          @update:model-value="$emit('patch', { brightness: $event })"
        ></v-slider>
      </label>
      <label class="light-panel__slider" :title="$t('lights.fadeHint')">
        <span class="lt-caption">{{ $t("lights.fade") }} · {{ fadeText }}</span>
        <v-slider
          :model-value="current.fade"
          min="0"
          :max="maxFade"
          step="0.1"
          hide-details
          density="compact"
          @update:model-value="$emit('patch', { fade: $event })"
        ></v-slider>
      </label>
      <div class="light-panel__actions">
        <v-btn size="small" variant="outlined" prepend-icon="mdi-content-cut" :title="$t('lights.splitHint')" @click="$emit('split')">{{ $t("lights.split") }}</v-btn>
        <v-btn size="small" variant="text" prepend-icon="mdi-delete-outline" @click="$emit('remove')">{{ $t("lights.remove") }}</v-btn>
      </div>
    </div>
  </div>
</template>

<script>
/**
 * Under the LIGHTS lanes: the song's palette and the picked blocks' settings (docs/flows/lighting-authoring.md).
 * Every change goes out as `patch` for all picked blocks.
 */
import { MAX_LIGHT_FADE, blockEnd } from "@/utils/lights";
import { formatNumber } from "@/i18n";

const SPEED_KEYS = ["verySlow", "slower", "slow", "medium", "fast", "faster", "veryFast"];
const BEAT_KEYS = ["every", "odd", "even", "downbeat"];
/** The parameter a source starts with. */
const FIRST_PARAM = { puls: "3", puls_bpm: "0", audio_channel: "0", constant: "0", disabled: "0" };

export default {
  props: {
    /** The song's colours: every block colour once (`usedLightColors`). */
    colors: { type: Array, default: () => [] },
    /** The picked blocks: [{ channel, block }] */
    picked: { type: Array, default: () => [] },
    audioNames: { type: Array, default: () => [] },
    hasCover: { type: Boolean, default: false },
    duration: { type: Number, default: 0 },
    formatTime: { type: Function, required: true },
  },
  emits: ["patch", "split", "remove", "pick-color", "palette-from-cover"],
  data() {
    return { pickerOpen: false, pendingColor: null };
  },
  computed: {
    hasSelection() {
      return this.picked.length > 0;
    },
    current() {
      return this.picked[0]?.block || {};
    },
    pickedColors() {
      return [...new Set(this.picked.map(({ block }) => block.color))];
    },
    title() {
      if (this.picked.length > 1) return this.$t("lights.blocksPicked", { count: this.picked.length }, this.picked.length);
      return this.$t(`lights.tracks.${this.picked[0].channel}`);
    },
    range() {
      const block = this.current;
      const end = block.end == null ? this.$t("lights.songEnd") : this.formatTime(block.end);
      return `${this.formatTime(block.start)} – ${end}`;
    },
    sourceItems() {
      return [
        { value: "constant", title: this.$t("lights.sources.constant") },
        { value: "puls", title: this.$t("lights.sources.pulse") },
        { value: "puls_bpm", title: this.$t("lights.sources.beat") },
        { value: "audio_channel", title: this.$t("lights.sources.track") },
        { value: "disabled", title: this.$t("lights.sources.off") },
      ];
    },
    paramItems() {
      switch (this.current.source) {
        case "puls":
          return SPEED_KEYS.map((key, i) => ({ value: String(i), title: this.$t(`lights.speeds.${key}`) }));
        case "puls_bpm":
          return BEAT_KEYS.map((key, i) => ({ value: String(i), title: this.$t(`lights.beats.${key}`) }));
        case "audio_channel":
          return this.audioNames.map((name, i) => ({ value: String(i), title: name || this.$t("lights.audioFallback", { n: i + 1 }) }));
        default:
          return [];
      }
    },
    /** The fade fits the shortest picked block. */
    maxFade() {
      const lengths = this.picked.map(({ block }) => blockEnd(block, Math.max(this.duration, block.start + MAX_LIGHT_FADE)) - block.start);
      return Math.max(0.1, Math.min(MAX_LIGHT_FADE, ...lengths));
    },
    fadeText() {
      const fade = Number(this.current.fade) || 0;
      return fade > 0 ? this.$t("lights.seconds", { value: formatNumber(fade, 1) }) : this.$t("lights.cut");
    },
  },
  methods: {
    setSource(source) {
      this.$emit("patch", { source, source_param: FIRST_PARAM[source] ?? "0" });
    },
    /** The picker moves: the picked blocks follow, at most once a frame. */
    setColor(color) {
      if (typeof color !== "string") return;
      const first = this.pendingColor == null;
      this.pendingColor = color;
      if (!first) return;
      requestAnimationFrame(() => {
        const next = this.pendingColor;
        this.pendingColor = null;
        if (next && next.slice(0, 7).toUpperCase() !== this.current.color) this.$emit("patch", { color: next });
      });
    },
  },
};
</script>

<style scoped>
.light-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
}
.light-panel__palette {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.light-panel__swatches {
  display: flex;
  gap: 6px;
}
.light-panel__swatch {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.3);
  transition: transform var(--lt-fast) var(--lt-ease), box-shadow var(--lt-fast) var(--lt-ease);
}
.light-panel__swatch:hover {
  transform: scale(1.1);
}
.light-panel__swatch.is-current {
  border: 2px solid #fff;
  box-shadow: 0 0 8px rgba(255, 255, 255, 0.5);
}
.light-panel__swatch--add {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--lt-text-dim);
  border-style: dashed;
}
.light-panel__hint {
  color: var(--lt-text-faint);
  font-size: 13px;
}
.light-panel__fields {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}
.light-panel__what {
  min-width: 140px;
}
.light-panel__title {
  font-size: 15px;
  font-weight: 700;
}
.light-panel__field {
  width: 170px;
  flex: none;
}
.light-panel__slider {
  display: flex;
  flex-direction: column;
  width: 170px;
}
.light-panel__slider .lt-caption {
  margin-bottom: -6px;
}
.light-panel__actions {
  display: flex;
  gap: 6px;
  margin-left: auto;
}
</style>
