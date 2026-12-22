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
        :class="{ 'is-done': item.done, 'is-open': shownId === item.id, 'is-again': item.again }"
      >
        <button type="button" class="checklist__row" @click="toggle(item.id)">
          <span class="checklist__mark">
            <v-icon v-if="item.again" icon="mdi-refresh" size="16"></v-icon>
            <v-icon v-else-if="item.done" icon="mdi-check" size="16"></v-icon>
          </span>
          <span class="checklist__title">{{ item.title }}</span>
          <span v-if="item.optional" class="checklist__optional">{{ $t("checklist.optional") }}</span>
        </button>
        <div v-show="shownId === item.id" class="checklist__body">
          <p>{{ item.hint }}</p>
          <!-- Check the parts: one button per part, its window opens -->
          <div v-if="item.id === 'checkParts' && parts.length" class="checklist__parts">
            <v-btn
              v-for="part in parts"
              :key="part.index"
              size="small"
              variant="outlined"
              class="checklist__part"
              :style="{ '--part-color': part.color }"
              :prepend-icon="part.reviewed ? 'mdi-check' : undefined"
              @click="$emit('edit-instrument', part.index)"
            >{{ part.name }}</v-btn>
          </div>
          <v-btn
            v-if="item.action"
            size="small"
            :color="item.done && !item.again ? undefined : 'primary'"
            :variant="item.done && !item.again ? 'outlined' : 'flat'"
            @click="$emit(item.action)"
          >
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
import { effectiveSongKind, readChecklistSnapshot, songChecklistSteps } from "@/services/songChecklist";
import { instrumentColor } from "@/constants/instrumentTypes";
import { isFullEdition } from "@/platform/edition";

/**
 * The beginner's guide (owner 2026-10-29): what a song needs before the game can play it, in the order the
 * work depends on (owner 2026-11-09, game ADR 0084), each step with a hint and the button that does it. The
 * steps and their rules: src/services/songChecklist.js. The next step left stays open until the user picks one.
 */
export default {
  emits: [
    "close", "edit-project", "import-audio", "import-instrument", "edit-instrument", "link-parts",
    "split-song", "split-again", "split-guitars", "edit-lyrics", "edit-lights", "save-project",
  ],
  props: {
    /** Bumped by the parent after edits the store does not make reactive (sync points, cover). */
    revision: { type: Number, default: 0 },
  },
  data() {
    // undefined: the next step left is open; null: the user closed it; an id: the user's pick.
    return { openId: undefined };
  },
  computed: {
    snapshot() {
      this.revision;
      const snapshot = readChecklistSnapshot(projectStore);
      // The guitar split needs the stem engine: no step the Light editor could never finish.
      return snapshot.guitars === "shared" && !isFullEdition() ? { ...snapshot, guitars: null } : snapshot;
    },
    kind() {
      return effectiveSongKind(this.snapshot.kind, this.snapshot.audioCount);
    },
    parts() {
      return this.snapshot.parts.map((part) => ({ ...part, color: instrumentColor(part.type) }));
    },
    items() {
      return songChecklistSteps(this.snapshot).map((step) => {
        const item = { ...step, title: this.$t(`checklist.items.${step.id}.title`), hint: "" };
        switch (step.id) {
          case "info":
          case "cover":
            Object.assign(item, {
              hint: this.$t(`checklist.items.${step.id}.hint`),
              action: "edit-project",
              actionLabel: this.$t(`checklist.items.${step.id}.action`),
            });
            break;
          case "audio":
            item.hint = this.$t(`checklist.items.audio.hint.${this.kind}`);
            // More tracks only for separate tracks: a second track would undo "one file".
            if (this.kind === "stems") Object.assign(item, { action: "import-audio", actionLabel: this.$t("checklist.items.audio.action") });
            break;
          case "parts":
            Object.assign(item, {
              hint: this.$t("checklist.items.parts.hint"),
              action: "import-instrument",
              actionLabel: step.done ? this.$t("checklist.items.parts.actionMore") : this.$t("checklist.items.parts.action"),
            });
            break;
          case "checkParts":
            item.hint = this.parts.length ? this.$t("checklist.items.checkParts.hint") : this.$t("checklist.items.checkParts.hintNoParts");
            break;
          case "link":
            Object.assign(item, {
              hint: this.$t("checklist.items.link.hint"),
              action: "link-parts",
              actionLabel: this.$t("checklist.items.link.action"),
            });
            break;
          case "sync":
            // Names the transport's button, so it reads the same as the button.
            item.hint = this.$t("checklist.items.sync.hint", { addSync: this.$t("transport.addSync") });
            break;
          case "split":
            if (step.again) {
              Object.assign(item, {
                hint: this.$t("checklist.items.split.hintAgain"),
                action: "split-again",
                actionLabel: this.$t("checklist.items.split.actionAgain"),
              });
            } else if (step.done) {
              item.hint = this.$t("checklist.items.split.hintDone");
            } else {
              Object.assign(item, {
                hint: this.$t("checklist.items.split.hint"),
                action: "split-song",
                actionLabel: this.$t("checklist.items.split.action"),
              });
            }
            break;
          case "guitars":
            if (step.done) {
              item.hint = this.$t("checklist.items.guitars.hintDone");
            } else {
              Object.assign(item, {
                hint: this.$t("checklist.items.guitars.hint"),
                action: "split-guitars",
                actionLabel: this.$t("checklist.items.guitars.action"),
              });
            }
            break;
          case "lyrics":
          case "lights":
            Object.assign(item, {
              hint: this.$t(`checklist.items.${step.id}.hint`),
              action: `edit-${step.id}`,
              actionLabel: this.$t(`checklist.items.${step.id}.action`),
            });
            break;
        }
        return item;
      });
    },
    /**
     * The open step: the user's pick, else a split to redo, else the next required step left, else the guitars that
     * still share one track (optional, but nobody would look for it).
     */
    shownId() {
      if (this.openId !== undefined) return this.openId;
      const next = this.items.find((item) => item.again)
        || this.items.find((item) => !item.optional && !item.done)
        || this.items.find((item) => item.id === "guitars" && !item.done);
      return next?.id ?? null;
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
      this.openId = this.shownId === id ? null : id;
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
/* A split to redo: a ring in the paint colour with a refresh arrow, not a filled tick. */
.is-done.is-again .checklist__mark {
  border-color: var(--lt-paint);
  background: transparent;
  color: var(--lt-paint);
}
.is-done .checklist__title {
  color: var(--lt-text-dim);
}
.is-again .checklist__title {
  color: var(--lt-text);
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
/* Check the parts: one outlined button per part, its edge in the part's instrument colour (like its lane). */
.checklist__parts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 8px;
}
.checklist__part {
  border-color: var(--part-color) !important;
  text-transform: none;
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
