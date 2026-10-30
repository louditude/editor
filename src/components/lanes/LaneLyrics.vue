<template>
  <div class="lane-lyrics">
    <div
      v-for="line in visibleLines"
      :key="line.key"
      class="lane-lyrics__line"
      :style="{ left: `${line.left}%`, width: `${line.width}%` }"
      :title="line.text"
    >{{ line.text }}</div>
  </div>
</template>

<script>
/**
 * A lyrics track's lane: each line as a block from its first syllable to the end of its last, over
 * the window on screen.
 */
export default {
  props: {
    track: { type: Object, default: null },
    start: { type: Number, default: 0 },
    end: { type: Number, default: 0 },
  },
  computed: {
    lines() {
      return (this.track?.lines || [])
        .map((line, index) => {
          const syllables = line.syllables || [];
          if (!syllables.length) return null;
          const first = syllables[0];
          const lastSyllable = syllables[syllables.length - 1];
          const text = syllables.map((s) => s.text + (s.join ? "" : " ")).join("").trim();
          return {
            key: index,
            from: Number(first.time) || 0,
            to: (Number(lastSyllable.time) || 0) + (Number(lastSyllable.duration) || 0),
            text,
          };
        })
        .filter(Boolean);
    },
    visibleLines() {
      const span = this.end - this.start;
      if (!(span > 0)) return [];
      return this.lines
        .filter((line) => line.to >= this.start && line.from <= this.end)
        .map((line) => ({
          ...line,
          left: ((line.from - this.start) / span) * 100,
          width: (Math.max(line.to - line.from, span * 0.004) / span) * 100,
        }));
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
.lane-lyrics__line {
  position: absolute;
  top: 7px;
  bottom: 7px;
  padding: 0 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  border-left: 2px solid rgba(255, 92, 134, 0.8);
  color: var(--lt-text-dim);
  font-size: 12px;
  line-height: 22px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
