<template>
  <div class="lane-waveform" :class="{ 'is-loading': loading }">
    <canvas ref="canvas"></canvas>
  </div>
</template>

<script>
import { getLaneWaveform } from "@/composables/useWaveform";
import { hasWindow, observeLaneSize, prepareLaneCanvas } from "./laneCanvas";

/**
 * An audio track's lane: its waveform over the window on screen, drawn from the cached peaks
 * (useWaveform getLaneWaveform: the finest copy that still has a point per pixel).
 */
export default {
  props: {
    file: { type: Blob, default: null },
    start: { type: Number, default: 0 },
    end: { type: Number, default: 0 },
  },
  data() {
    return { loading: true };
  },
  watch: {
    file: {
      immediate: true,
      handler() {
        this.load();
      },
    },
    start() {
      this.queueDraw();
    },
    end() {
      this.queueDraw();
    },
  },
  mounted() {
    this.stopObserving = observeLaneSize(this.$refs.canvas, () => this.draw());
  },
  beforeUnmount() {
    this.stopObserving?.();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.levels = null;
  },
  methods: {
    load() {
      // Not reactive: the peaks are large and never change for a Blob.
      this.levels = null;
      this.loading = true;
      const file = this.file;
      if (!(file instanceof Blob)) return;
      getLaneWaveform(file).then(
        (levels) => {
          if (file !== this.file) return;
          this.levels = levels;
          this.loading = false;
          this.queueDraw();
        },
        () => {
          if (file === this.file) this.loading = false;
        },
      );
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
      if (!surface || !this.levels || !hasWindow(this.start, this.end)) return;
      const { ctx, width, height } = surface;
      const secondsPerPixel = (this.end - this.start) / width;
      // The coarsest copy with at least one point per pixel
      let data = this.levels[0];
      for (const level of this.levels) {
        if (level.seconds_per_pixel <= secondsPerPixel) data = level;
      }
      const channel = data.channel(0);
      const pointsPerSecond = data.sample_rate / data.scale;
      const mid = height / 2;
      const gain = (height / 2 - 2) / 128;
      const gradient = ctx.createLinearGradient(0, 0, width, 0);
      gradient.addColorStop(0, "rgba(186, 120, 205, 0.85)");
      gradient.addColorStop(1, "rgba(235, 110, 140, 0.85)");
      ctx.fillStyle = gradient;
      ctx.beginPath();
      const last = data.length - 1;
      for (let x = 0; x < width; x++) {
        const from = Math.max(0, Math.floor((this.start + x * secondsPerPixel) * pointsPerSecond));
        const to = Math.min(last, Math.ceil((this.start + (x + 1) * secondsPerPixel) * pointsPerSecond));
        if (from > last) break;
        let min = 0;
        let max = 0;
        for (let i = from; i <= to; i++) {
          const low = channel.min_sample(i);
          const high = channel.max_sample(i);
          if (low < min) min = low;
          if (high > max) max = high;
        }
        const top = mid - max * gain;
        const bottom = mid - min * gain;
        ctx.rect(x, top, 1, Math.max(1, bottom - top));
      }
      ctx.fill();
    },
  },
};
</script>

<style scoped>
.lane-waveform {
  position: relative;
  width: 100%;
  height: 100%;
}
.lane-waveform canvas {
  display: block;
  width: 100%;
  height: 100%;
  animation: lt-fade-in 0.25s var(--lt-ease);
}
.lane-waveform.is-loading::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.25), transparent);
  background-size: 40% 100%;
  background-repeat: no-repeat;
  animation: lane-loading 1.1s linear infinite;
}
@keyframes lane-loading {
  from {
    background-position: -40% 0;
  }
  to {
    background-position: 140% 0;
  }
}
</style>
