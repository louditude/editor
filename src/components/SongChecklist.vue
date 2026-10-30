<template>
  <aside class="checklist lt-panel">
    <div class="checklist__head">
      <div>
        <div class="lt-caption">{{ $t("checklist.title") }}</div>
        <i18n-t keypath="checklist.requiredDone" tag="div" class="checklist__count" scope="global">
          <template #count><b class="checklist__count-value">{{ doneRequired }} / {{ required.length }}</b></template>
        </i18n-t>
      </div>
      <v-btn icon="mdi-chevron-right" variant="text" size="small" :title="$t('checklist.hide')" @click="$emit('close')"></v-btn>
    </div>
    <div class="checklist__progress"><div :style="{ width: `${progress}%` }"></div></div>

    <ol class="checklist__items">
      <li
        v-for="item in items"
        :key="item.id"
        class="checklist__item"
        :class="{ 'is-done': item.done, 'is-open': openId === item.id }"
      >
        <button type="button" class="checklist__row" @click="toggle(item.id)">
          <span class="checklist__mark">
            <v-icon v-if="item.done" icon="mdi-check" size="16"></v-icon>
          </span>
          <span class="checklist__title">{{ item.title }}</span>
          <span v-if="item.optional" class="checklist__optional">{{ $t("checklist.optional") }}</span>
        </button>
        <div v-show="openId === item.id" class="checklist__body">
          <p>{{ item.hint }}</p>
          <v-btn v-if="item.action" size="small" :color="item.done ? undefined : 'primary'" :variant="item.done ? 'outlined' : 'flat'" @click="$emit(item.action)">
            {{ item.actionLabel }}
          </v-btn>
        </div>
      </li>
    </ol>

    <v-btn class="checklist__save" color="primary" block size="large" prepend-icon="mdi-content-save" @click="$emit('save-project')">
      {{ $t("checklist.save") }}
    </v-btn>
    <p class="checklist__save-hint">{{ $t("checklist.saveHint") }}</p>
  </aside>
</template>

<script>
import { projectStore } from "@/store/project";

/**
 * The beginner's guide (owner 2026-10-29): what a song needs before the game can play it, each step with
 * a hint and the button that does it. Read from the project; nothing is stored.
 */
export default {
  emits: ["close", "edit-project", "import-audio", "import-instrument", "edit-lyrics", "edit-lights", "save-project"],
  props: {
    /** Bumped by the parent after edits the store does not make reactive (sync points, cover). */
    revision: { type: Number, default: 0 },
  },
  data() {
    return { openId: null };
  },
  computed: {
    items() {
      this.revision;
      const meta = projectStore.getMetaSnapshot();
      const lights = meta.lights || {};
      const lightCues = Object.values(lights).reduce((sum, track) => sum + (track?.color_timeline?.length || 0), 0);
      const audioCount = projectStore.getAudioCount();
      return [
        {
          id: "info",
          title: this.$t("checklist.items.info.title"),
          done: Boolean(String(meta.title).trim() && String(meta.artist).trim()),
          hint: this.$t("checklist.items.info.hint"),
          action: "edit-project",
          actionLabel: this.$t("checklist.items.info.action"),
        },
        {
          id: "audio",
          title: this.$t("checklist.items.audio.title"),
          done: audioCount > 0,
          hint: audioCount > 1 ? this.$t("checklist.items.audio.hintSeveral") : this.$t("checklist.items.audio.hint"),
          action: "import-audio",
          actionLabel: this.$t("checklist.items.audio.action"),
        },
        {
          id: "parts",
          title: this.$t("checklist.items.parts.title"),
          done: projectStore.getInstruments().length > 0,
          hint: this.$t("checklist.items.parts.hint"),
          action: "import-instrument",
          actionLabel: this.$t("checklist.items.parts.action"),
        },
        {
          id: "sync",
          title: this.$t("checklist.items.sync.title"),
          optional: true,
          done: (projectStore.getMultiSyncPoints() || []).length > 0,
          // Names the transport's button, so it reads the same as the button.
          hint: this.$t("checklist.items.sync.hint", { addSync: this.$t("transport.addSync") }),
        },
        {
          id: "cover",
          title: this.$t("checklist.items.cover.title"),
          done: Boolean(projectStore.getCoverImage() && projectStore.getPreviewAudio()),
          hint: this.$t("checklist.items.cover.hint"),
          action: "edit-project",
          actionLabel: this.$t("checklist.items.cover.action"),
        },
        {
          id: "lyrics",
          title: this.$t("checklist.items.lyrics.title"),
          optional: true,
          done: projectStore.getLyricsTracks().length > 0,
          hint: this.$t("checklist.items.lyrics.hint"),
          action: "edit-lyrics",
          actionLabel: this.$t("checklist.items.lyrics.action"),
        },
        {
          id: "lights",
          title: this.$t("checklist.items.lights.title"),
          optional: true,
          done: lightCues > 3,
          hint: this.$t("checklist.items.lights.hint"),
          action: "edit-lights",
          actionLabel: this.$t("checklist.items.lights.action"),
        },
      ];
    },
    required() {
      return this.items.filter((item) => !item.optional);
    },
    doneRequired() {
      return this.required.filter((item) => item.done).length;
    },
    progress() {
      return Math.round((this.items.filter((item) => item.done).length / this.items.length) * 100);
    },
  },
  methods: {
    toggle(id) {
      this.openId = this.openId === id ? null : id;
    },
  },
};
</script>

<style scoped>
.checklist {
  display: flex;
  flex-direction: column;
  padding: 16px 14px 14px;
  min-height: 0;
  overflow-y: auto;
}
.checklist__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}
/* The sentence is small and faint; only the "2 / 4" in it is big (one message, so a language can reorder it). */
.checklist__count {
  line-height: 1.2;
  font-size: 13px;
  font-weight: 500;
  color: var(--lt-text-faint);
  letter-spacing: 0.04em;
}
.checklist__count-value {
  font-size: 22px;
  font-weight: 700;
  color: var(--lt-text);
  letter-spacing: normal;
}
.checklist__progress {
  height: 4px;
  margin: 10px 0 12px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.08);
  overflow: hidden;
}
.checklist__progress div {
  height: 100%;
  background: var(--lt-paint);
  transition: width 0.4s var(--lt-ease);
}
.checklist__items {
  list-style: none;
  padding: 0;
  margin: 0 0 14px;
}
.checklist__item {
  border-radius: 6px;
  transition: background-color var(--lt-fast) var(--lt-ease);
}
.checklist__item.is-open {
  background: rgba(255, 255, 255, 0.05);
}
.checklist__row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 6px;
  border-radius: 6px;
  color: var(--lt-text);
  text-align: left;
  font: inherit;
  font-size: 15px;
  cursor: pointer;
  transition: background-color var(--lt-fast) var(--lt-ease);
}
.checklist__row:hover {
  background: rgba(255, 255, 255, 0.06);
}
.checklist__mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.28);
  transition: background var(--lt-fast) var(--lt-ease), border-color var(--lt-fast) var(--lt-ease);
}
.is-done .checklist__mark {
  border-color: transparent;
  background: var(--lt-paint);
  color: #fff;
}
.is-done .checklist__title {
  color: var(--lt-text-dim);
}
.checklist__title {
  flex: 1;
}
.checklist__optional {
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--lt-text-faint);
}
.checklist__body {
  padding: 0 8px 10px 38px;
  color: var(--lt-text-dim);
  font-size: 14px;
  line-height: 1.45;
  animation: lt-fade-in 0.2s var(--lt-ease);
}
.checklist__body p {
  margin: 0 0 8px;
}
.checklist__save {
  margin-top: auto;
}
.checklist__save-hint {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--lt-text-faint);
  text-align: center;
}
</style>
