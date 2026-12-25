<template>
  <canvas ref="canvas" class="lane-notes"></canvas>
</template>

<script>
import { DRUM_PIECES } from "@/services/drums/drumHits";
import { INSTRUMENT_TYPE, instrumentColor } from "@/constants/instrumentTypes";
import { movedSyncTime } from "@/utils/syncPoints";
import { hasWindow, observeLaneSize, prepareLaneCanvas } from "./laneCanvas";

/** Opacity of the notes of a part that is not picked: the dark purple of the piano still has to read. */
const IDLE_NOTES_ALPHA = 0.8;

/**
 * A part's lane: its notes over the window on screen as a small piano roll, the pitch range fitted to
 * the part (drums: one row per kit piece, the kick at the bottom), in the instrument's colour.
 */
export default {
  props: {
    instrument: { type: Object, default: null },
    start: { type: Number, default: 0 },
    end: { type: Number, default: 0 },
    active: { type: Boolean, default: false },
    /** Bumped by the parent when notes move (sync points): the notes array is changed in place. */
    revision: { type: Number, default: 0 },
    /** A sync point being dragged (syncBorders): the notes are drawn where they would land. */
    syncDrag: { type: Object, default: null },
  },
  watch: {
    start() {
      this.queueDraw();
    },
    end() {
      this.queueDraw();
    },
    active() {
      this.queueDraw();
    },
    syncDrag() {
      this.queueDraw();
    },
    revision() {
      this.range = null;
      this.queueDraw();
    },
    instrument() {
      this.range = null;
      this.queueDraw();
    },
  },
  mounted() {
    this.stopObserving = observeLaneSize(this.$refs.canvas, () => this.draw());
  },
  beforeUnmount() {
    this.stopObserving?.();
    if (this.frame) cancelAnimationFrame(this.frame);
  },
  methods: {
    queueDraw() {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.draw();
      });
    },
    pitchRange(groups) {
      let low = Infinity;
      let high = -Infinity;
      groups.forEach((group) => {
        (group?.g || []).forEach((note) => {
          if (!Number.isFinite(note.midi)) return;
          if (note.midi < low) low = note.midi;
          if (note.midi > high) high = note.midi;
        });
      });
      if (!Number.isFinite(low)) return { low: 40, high: 80 };
      return { low: low - 1, high: high + 1 };
    },
    draw() {
      const surface = prepareLaneCanvas(this.$refs.canvas);
      const groups = this.instrument?.notes;
      if (!surface || !Array.isArray(groups) || !hasWindow(this.start, this.end)) return;
      const { ctx, width, height } = surface;
      const isDrums = this.instrument.type === INSTRUMENT_TYPE.DRUMS;
      if (!isDrums && !this.range) this.range = this.pitchRange(groups);
      const pixelsPerSecond = width / (this.end - this.start);
      const pad = 4;
      const usable = height - pad * 2;
      const rows = isDrums ? DRUM_PIECES.length : this.range.high - this.range.low + 1;
      const rowHeight = usable / rows;
      const noteHeight = Math.max(1.5, Math.min(6, rowHeight));
      ctx.fillStyle = instrumentColor(this.instrument.type);
      ctx.globalAlpha = this.active ? 1 : IDLE_NOTES_ALPHA;
      groups.forEach((group) => {
        (group?.g || []).forEach((note) => {
          const time = movedSyncTime(Number(note.time), this.syncDrag);
          const length = isDrums ? 0 : movedSyncTime(Number(note.time) + (Number(note.duration) || 0), this.syncDrag) - time;
          if (time + length < this.start || time > this.end) return;
          const row = isDrums ? DRUM_PIECES.length - 1 - Math.max(0, DRUM_PIECES.indexOf(note.piece)) : this.range.high - note.midi;
          const x = (time - this.start) * pixelsPerSecond;
          const w = isDrums ? Math.max(2, Math.min(6, 0.04 * pixelsPerSecond)) : Math.max(1.5, length * pixelsPerSecond);
          const y = pad + row * rowHeight + (rowHeight - noteHeight) / 2;
          ctx.fillRect(x, y, w, noteHeight);
        });
      });
    },
  },
};
</script>

<style scoped>
.lane-notes {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
