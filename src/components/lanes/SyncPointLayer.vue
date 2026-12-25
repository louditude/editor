<template>
  <div ref="root" class="sync-layer">
    <canvas ref="canvas" class="sync-layer__canvas"></canvas>
    <!-- The flag of the point under the mouse, else of the picked one: with the cross that takes the point away -->
    <div v-if="flag" ref="flag" class="sync-layer__flag" :class="{ 'is-flipped': flag.flipped }" :style="{ left: `${flag.x}px` }">
      <TabularText v-if="flag.label" :text="flag.label" />
      <button
        type="button"
        class="sync-layer__remove"
        tabindex="-1"
        :title="$t('content.syncPoint.remove')"
        :aria-label="$t('content.syncPoint.remove')"
        @click="$emit('remove', flag.index)"
      >
        <v-icon icon="mdi-close" size="14"></v-icon>
      </button>
    </div>
    <v-menu v-model="menu.open" :target="[menu.x, menu.y]">
      <v-list density="compact">
        <v-list-item prepend-icon="mdi-delete-outline" :title="$t('content.syncPoint.remove')" @click="$emit('remove', menu.index)"></v-list-item>
      </v-list>
    </v-menu>
  </div>
</template>

<script>
/**
 * The sync points over the waveform (docs/flows/sync-points.md): a flag with the bar on every point, and the mouse.
 * A point is grabbed anywhere on its line or flag, a beat line anywhere on it; a grab that moves is a drag (`drag`
 * while it lasts, `drop` at its end), one that does not is a click (`seek`, and a point is picked).
 *
 * The layer itself lets the mouse through. It listens on the element around it before the waveform does (capture) and
 * keeps only the presses on a point or a beat; every other one seeks and scrolls the waveform as always.
 */
import { hasWindow, observeLaneSize, prepareLaneCanvas } from "./laneCanvas";
import TabularText from "@/components/TabularText.vue";
import { syncLimits } from "@/services/SyncPointService";
import { syncPointDrop } from "@/utils/syncPointLimits";
import { nearestBeat, syncBorders, syncPointLabel } from "@/utils/syncPoints";

const COLOR = "#3ee08f";
const FLAG_HEIGHT = 18;
/** How far from its line a point or a beat is still grabbed (px). A point's zone shrinks when others are close. */
const POINT_GRAB_PX = 7;
const BEAT_GRAB_PX = 4;
/** Beat lines closer than this are not grabbed: zoomed out there would be no place left to seek. */
const MIN_BEAT_GAP_PX = 14;
/** Points closer than this get no number on their flag. */
const MIN_LABEL_GAP_PX = 34;
/** Pointer distance (px) that makes a drag out of a click. */
const DRAG_PX = 3;
/** The flag under the mouse turns to the left of its line this close to the right edge. */
const FLIP_PX = 80;
/** Presses here are not the waveform's: the cross of the flag, the bar of a picked fragment. */
const OWN_CONTROLS = ".sync-layer__remove, .waveform-fragment-bar";

export default {
  components: { TabularText },
  props: {
    start: { type: Number, default: 0 },
    end: { type: Number, default: 0 },
    /** The project's sync points, [{ start }]. */
    points: { type: Array, default: () => [] },
    /** beatList() of the project's beats. */
    beats: { type: Array, default: () => [] },
    /** The picked point's index, -1 when none. */
    selected: { type: Number, default: -1 },
    /** Beat lines can be dragged (a part is picked, no lyrics are being timed). */
    grabBeats: { type: Boolean, default: false },
  },
  emits: ["select", "drag", "drop", "remove", "seek"],
  data() {
    return {
      width: 0,
      /** What the mouse is over: { index, time } (index -1: a beat), null. */
      hover: null,
      /** The grab: { index, from, offset, x, limits, moved, time, stop }, null without one. */
      grab: null,
      menu: { open: false, x: 0, y: 0, index: -1 },
    };
  },
  computed: {
    pixelsPerSecond() {
      const span = this.end - this.start;
      return span > 0 && this.width ? this.width / span : 0;
    },
    /** The points as they stand on screen: a dragged one, or a beat being dragged into one, where the mouse holds it. */
    shown() {
      const grab = this.grab?.moved ? this.grab : null;
      const list = this.points.map((point, index) => ({ index, time: grab?.index === index ? grab.time : point.start, from: point.start }));
      if (grab?.index === -1) list.push({ index: -1, time: grab.time, from: grab.from });
      return list;
    },
    visible() {
      if (!this.pixelsPerSecond) return [];
      const margin = 60 / this.pixelsPerSecond;
      return this.shown
        .filter(({ time }) => time >= this.start - margin && time <= this.end)
        .sort((a, b) => a.time - b.time)
        // The label is the beat the point sits on, also while both are on their way.
        .map((item) => ({ ...item, x: this.xOf(item.time), label: syncPointLabel(this.beats, item.from) }));
    },
    /** The point whose flag stands in front, with its cross. */
    active() {
      if (this.grab?.moved) return null;
      return this.hover?.index > -1 ? this.hover.index : this.selected;
    },
    flag() {
      const item = this.active === null || this.active < 0 ? null : this.visible.find(({ index }) => index === this.active);
      if (!item || item.x < 0) return null;
      return { ...item, flipped: item.x > this.width - FLIP_PX };
    },
  },
  watch: {
    visible: "queueDraw",
    active: "queueDraw",
    hover: "showCursor",
    grab: "queueDraw",
    // The song moved under the mouse (a scroll, a point gone): what was there is not there any more.
    points() {
      this.hover = null;
    },
    start() {
      if (!this.grab) this.hover = null;
    },
  },
  mounted() {
    this.host = this.$refs.root.parentElement;
    this.listeners = [
      ["pointermove", this.onHover],
      ["pointerleave", this.onLeave],
      ["pointerdown", this.onPointerDown],
      ["mousedown", this.keepPress],
      ["touchstart", this.keepPress],
      ["mouseup", this.keepPress],
      ["click", this.keepPress],
      ["contextmenu", this.onContextMenu],
    ];
    this.listeners.forEach(([name, handler]) => this.host.addEventListener(name, handler, true));
    this.stopObserving = observeLaneSize(this.$refs.canvas, () => {
      this.width = this.$refs.canvas?.clientWidth || 0;
      this.draw();
    });
    this.width = this.$refs.canvas?.clientWidth || 0;
    this.draw();
  },
  beforeUnmount() {
    this.stopObserving?.();
    this.listeners.forEach(([name, handler]) => this.host.removeEventListener(name, handler, true));
    this.endGrab();
    if (this.frame) cancelAnimationFrame(this.frame);
  },
  methods: {
    xOf(time) {
      return (time - this.start) * this.pixelsPerSecond;
    },
    timeAt(clientX) {
      return this.start + (clientX - this.$refs.root.getBoundingClientRect().left) / (this.pixelsPerSecond || 1);
    },
    /** The point (or the beat, index -1) a press here grabs; null: the waveform's own. */
    targetAt(event) {
      if (!this.pixelsPerSecond || event.shiftKey || event.target?.closest?.(OWN_CONTROLS)) return null;
      const rect = this.$refs.root.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      // The flag in front keeps the mouse on its way to the cross.
      if (this.flag && y <= FLAG_HEIGHT + 4) {
        const flag = this.$refs.flag?.getBoundingClientRect();
        if (flag && event.clientX >= flag.left && event.clientX <= flag.right) return { index: this.flag.index, time: this.flag.time };
      }
      let best = null;
      this.visible.forEach((item, i) => {
        const gap = Math.min(...[this.visible[i - 1], this.visible[i + 1]].map((other) => (other ? Math.abs(other.x - item.x) : Infinity)));
        const distance = Math.abs(x - item.x);
        if (distance <= Math.max(2, Math.min(POINT_GRAB_PX, gap * 0.4)) && (!best || distance < best.distance)) best = { index: item.index, time: item.time, distance };
      });
      if (best) return best;
      if (!this.grabBeats) return null;
      const beat = nearestBeat(this.beats, this.start + x / this.pixelsPerSecond);
      if (!beat || Math.abs(this.xOf(beat.time) - x) > BEAT_GRAB_PX) return null;
      const at = this.beats.indexOf(beat);
      const crowded = [this.beats[at - 1], this.beats[at + 1]].some((other) => other && Math.abs(other.time - beat.time) * this.pixelsPerSecond < MIN_BEAT_GAP_PX);
      return crowded ? null : { index: -1, time: beat.time };
    },
    onHover(event) {
      // On its cross the flag stays.
      if (this.grab || event.buttons || event.target?.closest?.(".sync-layer__remove")) return;
      const target = this.targetAt(event);
      if (target?.index !== this.hover?.index || target?.time !== this.hover?.time) this.hover = target && { index: target.index, time: target.time };
    },
    onLeave(event) {
      // Captured from the elements inside as well: only leaving the waveform itself counts.
      if (event.target === this.host && !this.grab) this.hover = null;
    },
    showCursor() {
      this.host.style.cursor = this.hover || this.grab?.moved ? "ew-resize" : "";
      this.host.title = !this.hover || this.grab ? "" : this.$t(this.hover.index > -1 ? "content.syncPoint.hint" : "content.syncPoint.beatHint");
      this.queueDraw();
    },
    /** The mouse events that follow a press of ours never reach the waveform: it neither seeks nor scrolls. */
    keepPress(event) {
      if (this.ownPress) event.stopPropagation();
    },
    onPointerDown(event) {
      this.ownPress = false;
      if (event.target?.closest?.(OWN_CONTROLS)) return;
      const target = event.button === 0 ? this.targetAt(event) : null;
      if (!target) {
        if (event.button === 0 && !event.shiftKey && this.selected > -1) this.$emit("select", -1);
        return;
      }
      this.ownPress = true;
      event.stopPropagation();
      this.grab = {
        index: target.index,
        from: target.time,
        offset: target.time - this.timeAt(event.clientX),
        x: event.clientX,
        limits: syncLimits(target.time, target.index),
        moved: false,
        time: target.time,
        stop: null,
      };
      this.grabListeners = [
        ["pointermove", this.onGrabMove],
        ["pointerup", this.onGrabEnd],
        ["pointercancel", this.endGrab],
        ["keydown", this.onGrabKey],
      ];
      this.grabListeners.forEach(([name, handler]) => window.addEventListener(name, handler, true));
    },
    onGrabMove(event) {
      const { grab } = this;
      if (!grab || (!grab.moved && Math.abs(event.clientX - grab.x) < DRAG_PX)) return;
      const { time, stop } = syncPointDrop(this.timeAt(event.clientX) + grab.offset, grab.limits);
      this.grab = { ...grab, moved: true, time, stop };
      this.$emit("drag", syncBorders(grab.limits, time));
    },
    onGrabEnd(event) {
      const { grab } = this;
      this.endGrab();
      if (!grab) return;
      if (grab.moved) {
        if (grab.time !== grab.from || grab.stop) this.$emit("drop", { index: grab.index, from: grab.from, time: grab.time, stop: grab.stop });
        return;
      }
      // A click: the playhead goes there, a point is picked as well.
      this.$emit("select", grab.index);
      this.$emit("seek", grab.index > -1 ? grab.from : Math.max(0, this.timeAt(event.clientX)));
    },
    /** Esc lets go without moving anything. */
    onGrabKey(event) {
      if (event.code !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.endGrab();
    },
    endGrab() {
      (this.grabListeners || []).forEach(([name, handler]) => window.removeEventListener(name, handler, true));
      this.grabListeners = null;
      const moved = this.grab?.moved;
      this.grab = null;
      if (moved) this.$emit("drag", null);
      this.hover = null;
      this.showCursor();
    },
    onContextMenu(event) {
      const target = this.targetAt(event);
      if (!target || target.index < 0) return;
      event.preventDefault();
      event.stopPropagation();
      this.$emit("select", target.index);
      this.menu = { open: true, x: event.clientX, y: event.clientY, index: target.index };
    },
    queueDraw() {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.draw();
      });
    },
    draw() {
      const surface = prepareLaneCanvas(this.$refs.canvas);
      if (!surface || !hasWindow(this.start, this.end)) return;
      const { ctx, height } = surface;
      ctx.font = "500 12px Oswald, sans-serif";
      ctx.textBaseline = "middle";
      const list = this.visible;
      list.forEach((item, i) => {
        const x = Math.round(item.x);
        const front = item.index === this.active || (this.grab?.moved && this.grab.index === item.index);
        ctx.fillStyle = COLOR;
        ctx.globalAlpha = front ? 1 : 0.75;
        ctx.fillRect(x - 1, 0, front ? 3 : 2, height);
        ctx.globalAlpha = 1;
        if (front) this.drawArrows(ctx, x, height / 2);
        // The flag in front is the HTML one over this canvas.
        if (this.flag?.index === item.index) return;
        const room = i + 1 < list.length ? list[i + 1].x - item.x : Infinity;
        const label = room >= MIN_LABEL_GAP_PX ? item.label : "";
        const width = label ? ctx.measureText(label).width + 10 : Math.min(8, Math.max(3, room - 2));
        ctx.fillStyle = COLOR;
        ctx.fillRect(x - 1, 0, width, label ? FLAG_HEIGHT : 8);
        if (label) {
          ctx.fillStyle = "#0e0b0a";
          ctx.fillText(label, x + 4, FLAG_HEIGHT / 2 + 1);
        }
      });
      // A beat line that can be dragged says so under the mouse.
      if (this.hover?.index === -1 && !this.grab?.moved) {
        const x = Math.round(this.xOf(this.hover.time));
        ctx.fillStyle = COLOR;
        ctx.globalAlpha = 0.8;
        ctx.fillRect(x - 1, 0, 2, height);
        this.drawArrows(ctx, x, height / 2);
        ctx.globalAlpha = 1;
      }
    },
    /** Two small arrows away from the line: it can be dragged both ways. */
    drawArrows(ctx, x, y) {
      ctx.fillStyle = COLOR;
      [-1, 1].forEach((side) => {
        ctx.beginPath();
        ctx.moveTo(x + side * 11, y);
        ctx.lineTo(x + side * 5, y - 5);
        ctx.lineTo(x + side * 5, y + 5);
        ctx.fill();
      });
    },
  },
};
</script>

<style scoped>
.sync-layer {
  position: absolute;
  inset: 0;
  z-index: 3;
  overflow: hidden;
  pointer-events: none;
}
.sync-layer__canvas {
  display: block;
  width: 100%;
  height: 100%;
}
.sync-layer__flag {
  position: absolute;
  top: 0;
  display: flex;
  align-items: center;
  height: 18px;
  margin-left: -1px;
  padding-left: 5px;
  background: #3ee08f;
  border-radius: 0 0 4px 0;
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
  color: var(--lt-page);
  white-space: nowrap;
}
.sync-layer__flag.is-flipped {
  margin-left: 2px;
  border-radius: 0 0 0 4px;
  transform: translateX(-100%);
}
.sync-layer__remove {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 18px;
  margin-left: 2px;
  color: inherit;
  cursor: pointer;
  pointer-events: auto;
}
.sync-layer__remove:hover {
  background: rgba(14, 11, 10, 0.25);
}
</style>
