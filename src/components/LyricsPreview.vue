<template>
  <!-- The lyrics as the game shows them at the play position: the line being sung fills in word by word (a line without word times lights up at once), the next one under it. -->
  <div class="lyrics-preview">
    <div class="lyrics-preview__line">
      <span v-for="(part, i) in parts" :key="i" :class="{ 'is-sung': part.sung }">{{ part.text }}</span>
    </div>
    <div class="lyrics-preview__next">{{ nextText }}</div>
  </div>
</template>

<script>
import { songPlayer } from "@/playback/songPlayer";
import { findDisplayLineIndex, isSyllableSung, lineDisplayText, timedLineOrder } from "@/services/LyricsService";

const REFRESH_MS = 60;

export default {
  props: {
    track: { type: Object, default: null },
  },
  /** `line`: the line shown now changed (its index, -1 for none). */
  emits: ["line"],
  data() {
    return { time: 0 };
  },
  computed: {
    lineIndex() {
      return findDisplayLineIndex(this.track, this.time);
    },
    parts() {
      const line = this.track?.lines[this.lineIndex];
      const syllables = line?.syllables || [];
      return syllables.map((s, i) => ({
        text: s.text + (!s.join && i < syllables.length - 1 ? " " : ""),
        sung: isSyllableSung(line, i, this.time),
      }));
    },
    nextText() {
      if (this.lineIndex < 0) return "";
      const order = timedLineOrder(this.track);
      return lineDisplayText(this.track.lines[order[order.indexOf(this.lineIndex) + 1]]);
    },
  },
  watch: {
    lineIndex(index) {
      this.$emit("line", index);
    },
  },
  mounted() {
    let last = 0;
    const tick = (now) => {
      if (now - last > REFRESH_MS) {
        last = now;
        this.time = songPlayer.currentTime();
      }
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  },
  beforeUnmount() {
    cancelAnimationFrame(this.frame);
  },
};
</script>

<style scoped>
.lyrics-preview {
  padding: 8px 12px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.35);
  text-align: center;
}
.lyrics-preview__line {
  min-height: 28px;
  font-size: 19px;
  line-height: 28px;
  color: var(--lt-text-faint);
}
.lyrics-preview__line .is-sung {
  color: #ffd54f;
}
.lyrics-preview__next {
  min-height: 20px;
  font-size: 14px;
  line-height: 20px;
  color: var(--lt-text-faint);
  opacity: 0.8;
}
</style>
