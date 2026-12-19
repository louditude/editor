<template>
  <div
    ref="root"
    class="lane-lights"
    :style="{ cursor }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
    @pointerleave="hover = null"
    @dblclick.stop="onDoubleClick"
    @click.stop
  >
    <canvas ref="canvas" class="lane-lights__canvas"></canvas>
    <div
      v-for="item in visibleBlocks"
      :key="item.index"
      class="lane-lights__block"
      :class="{ 'is-selected': item.selected }"
      :style="{ left: `${item.left}px`, width: `${item.width}px` }"
    >
      <div v-if="item.fadeWidth > 1" class="lane-lights__fade" :style="{ width: `${item.fadeWidth}px` }"></div>
      <span v-if="item.width > 70" class="lane-lights__label">{{ item.label }}</span>
    </div>
  </div>
</template>

<script>
/**
 * One light channel's lane (docs/flows/lighting-authoring.md): the light the channel's lamps will give, drawn per
 * pixel with the game's maths (src/utils/lights.js), and its blocks on top. Drag in a gap = a new block, drag a block
 * = move, drag its edges = resize (between two blocks that touch, both), double
 * click = split there, click = pick (Shift adds). Edges and moves snap to the beats and to the other blocks; Alt turns
 * the snap off. Changes go out as `change` on release.
 */
import { prepareLaneCanvas, hasWindow, observeLaneSize } from "@/components/lanes/laneCanvas";
import {
  addLightBlock,
  blockEnd,
  evalLightTrack,
  findLightBlock,
  lightBlocksTouch,
  linearToSrgb255,
  moveLightBlock,
  moveLightBoundary,
  resizeLightBlock,
  splitLightBlock,
} from "@/utils/lights";

/** Pointer distance (px) that makes a drag out of a click. */
const DRAG_PX = 4;
/** Edge grab zone (px). */
const EDGE_PX = 6;
/** Snap distance (px). */
const SNAP_PX = 8;
/** Samples per pixel, averaged: a fast pulse zoomed out reads as its mean, not as noise. */
const SUBSAMPLES = 3;

export default {
  props: {
    blocks: { type: Array, default: () => [] },
    start: { type: Number, default: 0 },
    end: { type: Number, default: 0 },
    /** Song length, seconds: where an open block ends on screen. */
    duration: { type: Number, default: 0 },
    /** flattenBeats(_beats) */
    beats: { type: Array, default: () => [] },
    /** Picked block indices of this channel. */
    selected: { type: Array, default: () => [] },
    /** The colour of a block drawn on an empty lane (the channel's palette colour). */
    defaultColor: { type: String, default: "#FFFFFF" },
    /** A short text per source (`source -> label`), for the block captions. */
    sourceLabels: { type: Object, default: () => ({}) },
  },
  emits: ["select", "change", "seek"],
  data() {
    return {
      width: 0,
      /** Blocks while dragging (drawn instead of `blocks`), null otherwise. */
      draft: null,
      drag: null,
      hover: null,
    };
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
        .filter(({ block }) => blockEnd(block, this.songEnd) > this.start && block.start < this.end)
        .map(({ block, index }) => {
          const left = (block.start - this.start) * px;
          const right = (blockEnd(block, this.songEnd) - this.start) * px;
          return {
            index,
            left,
            width: Math.max(2, right - left),
            fadeWidth: Math.min(right - left, block.fade * px),
            selected: !this.draft && this.selected.includes(index),
            label: `${this.sourceLabels[block.source] || block.source} · ${Math.round(block.brightness * 100)}%`,
          };
        });
    },
    cursor() {
      if (this.drag) return this.drag.mode === "move" ? "grabbing" : this.drag.mode === "create" ? "crosshair" : "ew-resize";
      if (!this.hover) return "crosshair";
      return this.hover.mode === "move" ? "grab" : this.hover.mode === "create" ? "crosshair" : "ew-resize";
    },
  },
  watch: {
    shown() {
      this.scheduleDraw();
    },
    start() {
      this.scheduleDraw();
    },
    end() {
      this.scheduleDraw();
    },
    beats() {
      this.scheduleDraw();
    },
  },
  mounted() {
    this.stopObserving = observeLaneSize(this.$refs.canvas, () => {
      this.width = this.$refs.canvas?.clientWidth || 0;
      this.draw();
    });
    this.width = this.$refs.canvas?.clientWidth || 0;
    this.draw();
  },
  beforeUnmount() {
    this.stopObserving?.();
    if (this.frame) cancelAnimationFrame(this.frame);
  },
  methods: {
    scheduleDraw() {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.draw();
      });
    },
    draw() {
      const prepared = prepareLaneCanvas(this.$refs.canvas);
      if (!prepared || !hasWindow(this.start, this.end)) return;
      const { ctx, width, height } = prepared;
      const span = this.end - this.start;
      const blocks = this.shown.map((block) => (block.end == null ? { ...block, end: this.songEnd } : block));
      const columns = Math.ceil(width);
      for (let x = 0; x < columns; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let lit = false;
        for (let s = 0; s < SUBSAMPLES; s++) {
          const time = this.start + ((x + (s + 0.5) / SUBSAMPLES) / width) * span;
          if (findLightBlock(blocks, time) >= 0) lit = true;
          const rgb = evalLightTrack(blocks, time, this.beats);
          r += rgb[0];
          g += rgb[1];
          b += rgb[2];
        }
        if (!lit) continue; // a gap shows the lane
        const [sr, sg, sb] = linearToSrgb255([r / SUBSAMPLES, g / SUBSAMPLES, b / SUBSAMPLES]);
        ctx.fillStyle = `rgb(${sr},${sg},${sb})`;
        ctx.fillRect(x, 0, 1, height);
      }
      // Bar lines, when they are far enough apart to read
      const downbeats = this.beats.filter((beat) => beat.downbeat && beat.time >= this.start && beat.time <= this.end);
      if (downbeats.length && width / Math.max(downbeats.length, 1) > 12) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
        downbeats.forEach((beat) => ctx.fillRect(Math.round(((beat.time - this.start) / span) * width), 0, 1, height));
      }
    },
    timeAt(clientX) {
      const rect = this.$refs.root.getBoundingClientRect();
      const span = this.end - this.start;
      return this.start + ((clientX - rect.left) / Math.max(rect.width, 1)) * span;
    },
    secondsPerPixel() {
      return (this.end - this.start) / Math.max(this.width, 1);
    },
    /** What a press at `time` would do: resize an edge, move a block, or make a new one. */
    hitTest(time) {
      const tolerance = EDGE_PX * this.secondsPerPixel();
      for (let i = 0; i < this.blocks.length; i++) {
        const block = this.blocks[i];
        const end = blockEnd(block, this.songEnd);
        if (Math.abs(time - end) <= tolerance) return { mode: lightBlocksTouch(this.blocks, i) ? "boundary" : "end", index: i };
        if (Math.abs(time - block.start) <= tolerance) return { mode: "start", index: i };
      }
      const index = findLightBlock(this.blocks.map((block) => (block.end == null ? { ...block, end: this.songEnd } : block)), time);
      return index >= 0 ? { mode: "move", index } : { mode: "create", index: -1 };
    },
    /** `time` pulled to the nearest beat or block edge within SNAP_PX (not with Alt). */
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
      // Beats: the nearest by binary search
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
      this.blocks.forEach((block, index) => {
        // The dragged block (and, for a boundary, the block after it) does not snap to itself
        if (index === skipIndex || (this.drag?.mode === "boundary" && index === skipIndex + 1)) return;
        consider(block.start);
        if (block.end != null) consider(block.end);
      });
      return Math.max(0, best);
    },
    onPointerDown(event) {
      if (event.button !== 0 || !hasWindow(this.start, this.end)) return;
      const time = this.timeAt(event.clientX);
      const hit = this.hitTest(time);
      this.drag = { ...hit, x: event.clientX, time, moved: false, shift: event.shiftKey, offset: hit.index >= 0 ? time - this.blocks[hit.index].start : 0 };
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
      if (drag.mode === "create") {
        const made = addLightBlock(this.blocks, this.snap(drag.time, event), this.snap(time, event), this.templateAt(drag.time));
        this.draft = made ? made.blocks : this.blocks;
        drag.result = made;
      } else if (drag.mode === "move") {
        this.draft = moveLightBlock(this.blocks, drag.index, this.snap(time - drag.offset, event, drag.index));
      } else if (drag.mode === "boundary") {
        this.draft = moveLightBoundary(this.blocks, drag.index, this.snap(time, event, drag.index));
      } else {
        this.draft = resizeLightBlock(this.blocks, drag.index, drag.mode, this.snap(time, event, drag.index));
      }
    },
    onPointerUp(event) {
      const drag = this.drag;
      this.drag = null;
      this.$refs.root.releasePointerCapture?.(event.pointerId);
      if (!drag) return;
      const draft = this.draft;
      this.draft = null;
      if (!drag.moved) {
        // A click: pick the block (Shift adds), or in a gap move the playhead there
        if (drag.index >= 0) this.$emit("select", { index: drag.index, add: drag.shift });
        else this.$emit("seek", Math.max(0, drag.time));
        return;
      }
      if (!draft) return;
      if (drag.mode === "create") {
        if (drag.result) this.$emit("change", { blocks: drag.result.blocks, select: drag.result.index });
      } else {
        this.$emit("change", { blocks: draft, select: drag.index });
      }
    },
    onPointerCancel() {
      this.drag = null;
      this.draft = null;
    },
    onDoubleClick(event) {
      const time = this.snap(this.timeAt(event.clientX), event);
      const split = splitLightBlock(this.blocks, time);
      if (split) this.$emit("change", { blocks: split.blocks, select: split.index });
    },
    /** A new block takes the settings of the block before it (else the first one, else the lane's colour). */
    templateAt(time) {
      let template = null;
      this.blocks.forEach((block) => {
        if (block.start <= time) template = block;
      });
      return template || this.blocks[0] || { color: this.defaultColor };
    },
  },
};
</script>

<style scoped>
.lane-lights {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  touch-action: none;
  user-select: none;
}
.lane-lights__canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.lane-lights__block {
  position: absolute;
  top: 3px;
  bottom: 3px;
  border: 1px solid rgba(255, 255, 255, 0.32);
  border-radius: 4px;
  pointer-events: none;
  overflow: hidden;
}
.lane-lights__block.is-selected {
  border: 2px solid #fff;
  box-shadow: 0 0 10px rgba(255, 255, 255, 0.45);
}
/* The fade: a ramp from the bottom left up to where the block is fully in */
.lane-lights__fade {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: linear-gradient(to top right, transparent calc(50% - 1px), rgba(255, 255, 255, 0.75) 50%, transparent calc(50% + 1px));
}
.lane-lights__label {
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
</style>
