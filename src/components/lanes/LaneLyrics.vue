<template>
  <div
    ref="root"
    class="lane-lyrics"
    :class="{ 'is-editable': editable }"
    :style="{ cursor }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
    @pointerleave="hover = null"
    @click.stop
    @dblclick.stop
  >
    <div
      v-for="line in visibleLines"
      :key="line.index"
      class="lane-lyrics__line"
      :class="{ 'is-selected': line.index === selected, 'is-held': line.held }"
      :style="{ left: `${line.left}px`, width: `${line.width}px` }"
      :title="line.text"
    >
      <template v-if="line.cells">
        <span
          v-for="(cell, i) in line.cells"
          :key="i"
          class="lane-lyrics__cell"
          :class="{ 'is-guess': line.whole }"
          :style="{ left: `${cell.from * 100}%`, width: `${(cell.to - cell.from) * 100}%` }"
        >{{ cell.text }}</span>
      </template>
      <template v-else>{{ line.text }}</template>
    </div>
  </div>
</template>

<script>
/**
 * A lyrics track's lane: each line that has a time as a block, from its first syllable to the end of its last, over
 * the window on screen. With the lyrics panel open (`editable`): drag a block = move the line, drag an edge = when it
 * starts or ends (snaps to the playhead and to other lines; Alt turns the snap off), a click picks it, a click beside
 * the blocks moves the playhead. One drag changes one line; it goes out as `change` on release.
 *
 * The picked line shows its syllables, each where it is sung; the border between two can be dragged (`cut`). Dashed
 * borders: only the line's start and end are known, the words are spread evenly.
 */
import { observeLaneSize } from "@/components/lanes/laneCanvas";
import { isLineTimed, lineDisplayText, lineEndTime, lineStartTime, lineWords, syllableStartRange } from "@/services/LyricsService";

const DRAG_PX = 4;
const EDGE_PX = 7;
const SNAP_PX = 8;
const CUT_PX = 5;
const MIN_LINE_SECONDS = 0.1;

export default {
  props: {
    track: { type: Object, default: null },
    start: { type: Number, default: 0 },
    end: { type: Number, default: 0 },
    duration: { type: Number, default: 0 },
    editable: { type: Boolean, default: false },
    /** The picked line, -1 when none. */
    selected: { type: Number, default: -1 },
    /** The picked line is being timed right now: { from, to } in seconds; by words also `starts`, the presses so far. */
    held: { type: Object, default: null },
    /** @type {import('vue').PropType<() => number>} */
    playhead: { type: Function, default: () => 0 },
  },
  emits: ["select", "change", "cut", "seek"],
  data() {
    return { width: 0, draft: null, drag: null, hover: null };
  },
  computed: {
    lines() {
      return (this.track?.lines || [])
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => isLineTimed(line))
        .map(({ line, index }) => ({ index, from: lineStartTime(line), to: lineEndTime(line), text: lineDisplayText(line), whole: Boolean(line.whole) }));
    },
    /** The picked line's syllables as shares of its length. */
    selectedCells() {
      const line = this.editable && this.track?.lines[this.selected];
      if (!line || !isLineTimed(line) || line.syllables.length < 2) return null;
      const from = lineStartTime(line);
      const length = lineEndTime(line) - from;
      if (!(length > 0)) return null;
      const { cut, time } = this.draft || {};
      const starts = line.syllables.map((s, i) => ((i === cut ? time : s.time) - from) / length);
      return line.syllables.map((s, i) => ({ text: s.text, from: starts[i], to: starts[i + 1] ?? 1 }));
    },
    heldCells() {
      const { from, to, starts } = this.held || {};
      const line = this.track?.lines[this.selected];
      if (!starts || !line || !(to > from)) return null;
      const words = lineWords(line);
      return starts.slice(0, words.length).map((start, i) => ({
        text: line.syllables.slice(words[i].first, words[i].last + 1).map((s) => s.text).join(""),
        from: (start - from) / (to - from),
        to: ((starts[i + 1] ?? to) - from) / (to - from),
      }));
    },
    shownLines() {
      if (this.draft && this.draft.cut === undefined) return this.lines.map((line) => (line.index === this.draft.index ? { ...line, ...this.draft } : line));
      const text = this.held && this.track?.lines[this.selected];
      if (!text) return this.lines;
      const others = this.lines.filter((line) => line.index !== this.selected);
      return [...others, { index: this.selected, from: this.held.from, to: this.held.to, text: lineDisplayText(text), held: true, whole: false }];
    },
    visibleLines() {
      const span = this.end - this.start;
      if (!(span > 0) || !this.width) return [];
      const px = this.width / span;
      return this.shownLines
        .filter((line) => line.to >= this.start && line.from <= this.end)
        .map((line) => ({ ...line, cells: line.held ? this.heldCells : line.index === this.selected ? this.selectedCells : null }))
        .map((line) => ({ ...line, left: (line.from - this.start) * px, width: Math.max(3, (line.to - line.from) * px) }));
    },
    cursor() {
      const mode = this.drag?.mode || this.hover?.mode;
      if (mode === "gap" || !mode) return this.editable ? "default" : "pointer";
      if (!this.editable) return "pointer";
      return mode === "move" ? "grab" : "ew-resize";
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
    secondsPerPixel() {
      return (this.end - this.start) / Math.max(this.width, 1);
    },
    timeAt(clientX) {
      return this.start + (clientX - this.$refs.root.getBoundingClientRect().left) * this.secondsPerPixel();
    },
    /** The line under the pointer and what a drag there does; the picked line first, so an overlapped one can be reached. */
    hitTest(time) {
      const px = this.secondsPerPixel();
      const lines = [...this.lines].sort((a, b) => Number(b.index === this.selected) - Number(a.index === this.selected));
      for (const line of lines) {
        // A narrow block keeps its middle for moving it.
        const inside = Math.min(EDGE_PX * px, (line.to - line.from) / 4);
        const outside = this.editable && line.index === this.selected ? EDGE_PX * px : 0;
        if (time < line.from - outside || time > Math.max(line.to, line.from + 3 * px) + outside) continue;
        if (time <= line.from + inside) return { mode: "start", index: line.index };
        if (time >= line.to - inside) return { mode: "end", index: line.index };
        const cut = this.cutAt(time, line.index);
        if (cut > 0) return { mode: "cut", index: line.index, cut };
        return { mode: "move", index: line.index };
      }
      return { mode: "gap", index: -1 };
    },
    /** The picked line's syllable whose start is under the pointer, -1 when none. */
    cutAt(time, index) {
      if (!this.editable || index !== this.selected) return -1;
      const { syllables } = this.track.lines[index];
      const reach = CUT_PX * this.secondsPerPixel();
      let best = -1;
      let bestDistance = Infinity;
      for (let i = 1; i < syllables.length; i++) {
        const distance = Math.abs(syllables[i].time - time);
        // A narrow word keeps its middle for moving the line.
        const room = Math.min(reach, (time < syllables[i].time ? syllables[i].time - syllables[i - 1].time : syllables[i].duration) / 3);
        if (distance <= room && distance < bestDistance) {
          bestDistance = distance;
          best = i;
        }
      }
      return best;
    },
    /** How far to push `times` so that the closest of them lands on the playhead or on another line's edge. */
    snapOffset(times, event, index) {
      if (event.altKey) return 0;
      const targets = [this.playhead(), ...this.lines.filter((line) => line.index !== index).flatMap((line) => [line.from, line.to])];
      let best = 0;
      let bestDistance = SNAP_PX * this.secondsPerPixel();
      times.forEach((time) => targets.forEach((target) => {
        if (Math.abs(target - time) < bestDistance) {
          bestDistance = Math.abs(target - time);
          best = target - time;
        }
      }));
      return best;
    },
    onPointerDown(event) {
      if (event.button !== 0 || !(this.end > this.start)) return;
      const time = this.timeAt(event.clientX);
      const hit = this.hitTest(time);
      this.drag = { ...hit, x: event.clientX, time, moved: false, line: this.lines.find((line) => line.index === hit.index) };
      this.$refs.root.setPointerCapture?.(event.pointerId);
    },
    onPointerMove(event) {
      const time = this.timeAt(event.clientX);
      const drag = this.drag;
      if (!drag) {
        this.hover = this.hitTest(time);
        return;
      }
      if (!this.editable || !drag.line || (!drag.moved && Math.abs(event.clientX - drag.x) < DRAG_PX)) return;
      drag.moved = true;
      const songEnd = this.duration > 0 ? this.duration : Infinity;
      const shift = time - drag.time;
      let { from, to } = drag.line;
      if (drag.mode === "cut") {
        const line = this.track.lines[drag.index];
        const range = syllableStartRange(line, drag.cut);
        const moved = line.syllables[drag.cut].time + shift;
        const cutTime = Math.max(range.from, Math.min(range.to, moved + this.snapOffset([moved], event, drag.index)));
        this.draft = { index: drag.index, cut: drag.cut, time: cutTime };
        return;
      }
      if (drag.mode === "move") {
        const length = to - from;
        from += shift;
        from += this.snapOffset([from, from + length], event, drag.index);
        from = Math.max(0, Math.min(from, songEnd - length));
        to = from + length;
      } else if (drag.mode === "start") {
        from += shift;
        from += this.snapOffset([from], event, drag.index);
        from = Math.max(0, Math.min(from, to - MIN_LINE_SECONDS));
      } else {
        to += shift;
        to += this.snapOffset([to], event, drag.index);
        to = Math.min(songEnd, Math.max(to, from + MIN_LINE_SECONDS));
      }
      this.draft = { index: drag.index, from, to };
    },
    onPointerUp(event) {
      const { drag, draft } = this;
      this.onPointerCancel();
      this.$refs.root.releasePointerCapture?.(event.pointerId);
      if (!drag) return;
      if (draft?.cut) this.$emit("cut", { index: draft.index, syllable: draft.cut, time: draft.time });
      else if (draft) this.$emit("change", { index: draft.index, start: draft.from, end: draft.to });
      else if (drag.index >= 0) this.$emit("select", drag.index);
      else this.$emit("seek", Math.max(0, drag.time));
    },
    onPointerCancel() {
      this.drag = null;
      this.draft = null;
    },
  },
};
</script>

<style scoped>
.lane-lyrics {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}
.lane-lyrics.is-editable {
  touch-action: none;
  user-select: none;
}
.lane-lyrics__line {
  position: absolute;
  top: 7px;
  bottom: 7px;
  display: flex;
  align-items: center;
  padding: 0 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  border-left: 2px solid rgba(255, 92, 134, 0.8);
  color: var(--lt-text-dim);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  pointer-events: none;
}
.is-editable .lane-lyrics__line {
  top: 4px;
  bottom: 4px;
  font-size: 13px;
  /* Solid: of two lines that overlap one is read, not a mix */
  background: color-mix(in srgb, var(--lt-paint-right) 38%, var(--lt-card-solid));
  border-right: 2px solid rgba(255, 92, 134, 0.8);
  color: var(--lt-text);
}
.is-editable .lane-lyrics__line.is-selected {
  z-index: 1;
  outline: 2px solid #fff;
  outline-offset: -2px;
  box-shadow: 0 0 10px rgba(255, 255, 255, 0.45);
}
.lane-lyrics__cell {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  padding-left: 4px;
  overflow: hidden;
}
.lane-lyrics__cell + .lane-lyrics__cell {
  border-left: 1px solid rgba(255, 255, 255, 0.75);
}
.lane-lyrics__cell.is-guess + .lane-lyrics__cell.is-guess {
  border-left: 1px dashed rgba(255, 255, 255, 0.45);
}
.is-editable .lane-lyrics__line.is-held {
  background: var(--lt-paint);
}
</style>
