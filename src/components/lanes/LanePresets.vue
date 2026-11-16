<template>
  <div
    ref="root"
    class="lane-presets"
    :style="{ cursor }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
    @pointerleave="hover = null"
    @dblclick.stop="onDoubleClick"
    @click.stop
  >
    <div
      v-for="item in visibleBlocks"
      :key="item.index"
      class="lane-presets__block"
      :class="{ 'is-selected': item.selected }"
      :style="{ left: `${item.left}px`, width: `${item.width}px`, '--preset-color': item.color }"
    >
      <span v-if="item.width > 40" class="lane-presets__label">{{ item.label }}</span>
    </div>
    <div
      v-for="item in visibleSections"
      :key="`s-${item.index}`"
      class="lane-presets__section"
      :style="{ left: `${item.left}px` }"
    ></div>
  </div>
</template>

<script>
/**
 * A part's preset lane (docs/flows/preset-lanes.md), like the LIGHTS lanes: the time from one switch to the next as a
 * block of the preset that plays. Drag a block's left edge = move the switch (snaps to beats and to the song's
 * sections; Alt turns the snap off), click = pick (Shift adds), double click = split there, a click before the first
 * switch moves the playhead. Changes go out as `change` on release.
 */
import { observeLaneSize } from "@/components/lanes/laneCanvas";
import { PRESET_COLORS, findPresetBlock, movePresetSwitch, splitPresetBlock } from "@/utils/presetBlocks";

const DRAG_PX = 4;
const EDGE_PX = 6;
const SNAP_PX = 8;

export default {
  props: {
    blocks: { type: Array, default: () => [] },
    /** The part's presets (names for the captions). */
    presets: { type: Array, default: () => [] },
    start: { type: Number, default: 0 },
    end: { type: Number, default: 0 },
    duration: { type: Number, default: 0 },
    /** flattenBeats(_beats) */
    beats: { type: Array, default: () => [] },
    /** Song section starts (seconds): drawn as ticks, snapped to. */
    sections: { type: Array, default: () => [] },
    selected: { type: Array, default: () => [] },
  },
  emits: ["select", "change", "seek"],
  data() {
    return { width: 0, draft: null, drag: null, hover: null };
  },
  computed: {
    shown() {
      return this.draft || this.blocks;
    },
    songEnd() {
      return this.duration > 0 ? this.duration : Math.max(this.end, 0);
    },
    visibleBlocks() {
      const span = this.end - this.start;
      if (!(span > 0) || !this.width) return [];
      const px = this.width / span;
      return this.shown
        .map((block, index) => ({ block, index }))
        .filter(({ block }) => (block.end == null ? this.songEnd : block.end) > this.start && block.start < this.end)
        .map(({ block, index }) => {
          const left = (block.start - this.start) * px;
          const right = ((block.end == null ? this.songEnd : block.end) - this.start) * px;
          return {
            index,
            left,
            width: Math.max(2, right - left),
            color: PRESET_COLORS[block.preset % PRESET_COLORS.length],
            selected: !this.draft && this.selected.includes(index),
            label: this.presets[block.preset]?.name || `#${block.preset + 1}`,
          };
        });
    },
    visibleSections() {
      const span = this.end - this.start;
      if (!(span > 0) || !this.width) return [];
      return this.sections
        .map((time, index) => ({ index, time }))
        .filter(({ time }) => time > 0 && time >= this.start && time <= this.end)
        .map(({ index, time }) => ({ index, left: ((time - this.start) / span) * this.width }));
    },
    cursor() {
      const mode = this.drag?.mode || this.hover?.mode;
      if (mode === "switch") return "ew-resize";
      return mode === "pick" ? "pointer" : "default";
    },
  },
  mounted() {
    this.stopObserving = observeLaneSize(this.$refs.root, () => {
      this.width = this.$refs.root?.clientWidth || 0;
    });
    this.width = this.$refs.root?.clientWidth || 0;
  },
  beforeUnmount() {
    this.stopObserving?.();
  },
  methods: {
    timeAt(clientX) {
      const rect = this.$refs.root.getBoundingClientRect();
      return this.start + ((clientX - rect.left) / Math.max(rect.width, 1)) * (this.end - this.start);
    },
    secondsPerPixel() {
      return (this.end - this.start) / Math.max(this.width, 1);
    },
    hitTest(time) {
      const tolerance = EDGE_PX * this.secondsPerPixel();
      for (let i = 0; i < this.blocks.length; i++) {
        if (Math.abs(time - this.blocks[i].start) <= tolerance) return { mode: "switch", index: i };
      }
      const index = findPresetBlock(this.blocks, time);
      return index >= 0 ? { mode: "pick", index } : { mode: "gap", index: -1 };
    },
    snap(time, event, skipIndex = -1) {
      if (event.altKey) return Math.max(0, time);
      const reach = SNAP_PX * this.secondsPerPixel();
      let best = time;
      let bestDistance = reach;
      const consider = (candidate) => {
        const distance = Math.abs(candidate - time);
        if (distance < bestDistance) {
          best = candidate;
          bestDistance = distance;
        }
      };
      const beats = this.beats;
      if (beats.length) {
        let lo = 0;
        let hi = beats.length - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (beats[mid].time <= time) lo = mid;
          else hi = mid;
        }
        consider(beats[lo].time);
        consider(beats[hi].time);
      }
      this.sections.forEach(consider);
      this.blocks.forEach((block, index) => {
        if (index !== skipIndex) consider(block.start);
      });
      return Math.max(0, best);
    },
    onPointerDown(event) {
      if (event.button !== 0 || !(this.end > this.start)) return;
      const time = this.timeAt(event.clientX);
      this.drag = { ...this.hitTest(time), x: event.clientX, time, moved: false, shift: event.shiftKey };
      this.$refs.root.setPointerCapture?.(event.pointerId);
    },
    onPointerMove(event) {
      const time = this.timeAt(event.clientX);
      if (!this.drag) {
        this.hover = this.hitTest(time);
        return;
      }
      const drag = this.drag;
      if (!drag.moved && Math.abs(event.clientX - drag.x) < DRAG_PX) return;
      drag.moved = true;
      if (drag.mode === "switch") this.draft = movePresetSwitch(this.blocks, drag.index, this.snap(time, event, drag.index), this.songEnd);
    },
    onPointerUp(event) {
      const drag = this.drag;
      this.drag = null;
      this.$refs.root.releasePointerCapture?.(event.pointerId);
      if (!drag) return;
      const draft = this.draft;
      this.draft = null;
      if (!drag.moved) {
        if (drag.mode === "gap") this.$emit("seek", Math.max(0, drag.time));
        else this.$emit("select", { index: drag.index, add: drag.shift });
        return;
      }
      if (draft) this.$emit("change", { blocks: draft, select: drag.index });
    },
    onPointerCancel() {
      this.drag = null;
      this.draft = null;
    },
    onDoubleClick(event) {
      const split = splitPresetBlock(this.blocks, this.snap(this.timeAt(event.clientX), event), this.songEnd);
      if (split) this.$emit("change", { blocks: split.blocks, select: split.index });
    },
  },
};
</script>

<style scoped>
.lane-presets {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  touch-action: none;
  user-select: none;
}
.lane-presets__block {
  position: absolute;
  top: 3px;
  bottom: 3px;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--preset-color) 70%, transparent);
  background: color-mix(in srgb, var(--preset-color) 32%, transparent);
  pointer-events: none;
  overflow: hidden;
}
.lane-presets__block.is-selected {
  border: 2px solid #fff;
  box-shadow: 0 0 10px rgba(255, 255, 255, 0.45);
}
.lane-presets__label {
  position: absolute;
  left: 6px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 11px;
  line-height: 1;
  color: #fff;
  text-shadow: 0 0 3px rgba(0, 0, 0, 0.9), 0 0 1px #000;
  white-space: nowrap;
  pointer-events: none;
}
/* A song section starts here */
.lane-presets__section {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: rgba(255, 255, 255, 0.28);
  pointer-events: none;
}
</style>
