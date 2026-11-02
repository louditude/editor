<template>
  <header class="app-header" :class="{ 'is-compact': compact }">
    <!-- The version tells which build a friend is running (also in the window / tab title, App.vue). -->
    <div class="app-header__brand">
      <img class="app-header__icon" :src="iconUrl" alt="" />
      <span class="lt-display app-header__logo">Louditude</span>
      <span class="app-header__product">{{ $t("header.product") }}</span>
      <span v-if="version" class="app-header__version">{{ version }}</span>
    </div>

    <button v-if="hasProject" type="button" class="app-header__song" :title="$t('header.editSongInfo')" @click="editProject">
      <span class="app-header__title">{{ songTitle }}</span>
      <span v-if="songArtist" class="app-header__artist">{{ songArtist }}</span>
      <v-icon icon="mdi-pencil" size="14" class="app-header__song-edit"></v-icon>
    </button>

    <div class="app-header__spacer"></div>

    <nav class="app-header__actions">
      <v-btn variant="text" prepend-icon="mdi-file-plus-outline" :title="compact ? $t('header.new') : undefined" @click="newProject"><span class="app-header__label">{{ $t("header.new") }}</span></v-btn>
      <v-btn variant="text" prepend-icon="mdi-folder-open-outline" :title="compact ? $t('header.open') : undefined" @click="openProject"><span class="app-header__label">{{ $t("header.open") }}</span></v-btn>
      <template v-if="hasProject">
        <v-btn variant="text" prepend-icon="mdi-information-outline" :title="compact ? $t('header.songInfo') : undefined" @click="editProject"><span class="app-header__label">{{ $t("header.songInfo") }}</span></v-btn>
        <v-btn variant="text" prepend-icon="mdi-lightbulb-on-outline" :title="compact ? $t('header.lights') : undefined" @click="editLights"><span class="app-header__label">{{ $t("header.lights") }}</span></v-btn>
        <v-btn
          variant="text"
          prepend-icon="mdi-format-list-checks"
          :class="{ 'is-on': checklistOpen }"
          :title="compact ? $t('header.checklist') : undefined"
          @click="$emit('toggle-checklist')"
        ><span class="app-header__label">{{ $t("header.checklist") }}</span></v-btn>
        <v-btn color="primary" prepend-icon="mdi-content-save" class="ml-2" @click="saveProject">{{ $t("header.save") }}</v-btn>
      </template>
      <LanguageMenu />
      <!-- The Light editor lives on editor.louditude.com: "/" was the editor itself, not the site. -->
      <v-btn v-if="!showDebugTools" variant="text" icon="mdi-web" title="louditude.com" href="https://louditude.com"></v-btn>
      <v-menu v-if="showDebugTools">
        <template #activator="{ props }">
          <v-btn v-bind="props" variant="text" icon="mdi-bug-outline" title="Debug tools"></v-btn>
        </template>
        <v-list density="compact" class="app-header__menu">
          <v-list-item title="Debug timing" @click="openDebugTiming"></v-list-item>
          <v-list-item title="Debug colors" @click="openDebugColors"></v-list-item>
        </v-list>
      </v-menu>
    </nav>
  </header>
</template>

<script>
import { projectStore } from "@/store/project";
import { isFullEdition } from "@/platform/edition";
import LanguageMenu from "@/components/LanguageMenu.vue";
import { onLanguageChange } from "@/i18n";
import iconUrl from "@/assets/louditude-icon.png";

export default {
  components: { LanguageMenu },
  emits: ["new-project", "open-project", "edit-project", "edit-lights", "save-project", "toggle-checklist", "debug-timing", "debug-colors"],
  props: {
    checklistOpen: { type: Boolean, default: false },
  },
  data() {
    return {
      iconUrl,
      /** The buttons show only their icons: their labels did not fit (narrow window, a long language). */
      compact: false,
      /** Header width the full labels need (measured when they overflowed). */
      fullWidth: 0,
    };
  },
  computed: {
    version() {
      return process.env.VUE_APP_VERSION;
    },
    showDebugTools() {
      return isFullEdition();
    },
    hasProject() {
      return projectStore.getAudioCount() > 0;
    },
    songTitle() {
      return projectStore.getMetaSnapshot().title || this.$t("header.untitledSong");
    },
    songArtist() {
      return projectStore.getMetaSnapshot().artist;
    },
  },
  watch: {
    hasProject() {
      this.refit();
    },
  },
  mounted() {
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.fitLabels());
      this.resizeObserver.observe(this.$el);
    }
    // Every language has its own label widths: measure again with the labels shown.
    this.stopLanguageWatch = onLanguageChange(() => this.refit());
  },
  beforeUnmount() {
    this.resizeObserver?.disconnect();
    this.stopLanguageWatch?.();
  },
  methods: {
    refit() {
      this.compact = false;
      this.fullWidth = 0;
      this.$nextTick(() => this.fitLabels());
    },
    fitLabels() {
      const header = this.$el;
      if (!header) return;
      if (!this.compact) {
        if (header.scrollWidth > header.clientWidth + 1) {
          this.fullWidth = header.scrollWidth;
          this.compact = true;
        }
      } else if (header.clientWidth >= this.fullWidth) {
        this.compact = false;
      }
    },
    newProject() {
      this.$emit("new-project");
    },
    openProject() {
      this.$emit("open-project");
    },
    editProject() {
      this.$emit("edit-project");
    },
    editLights() {
      this.$emit("edit-lights");
    },
    saveProject() {
      this.$emit("save-project");
    },
    openDebugTiming() {
      this.$emit("debug-timing");
    },
    openDebugColors() {
      this.$emit("debug-colors");
    },
  },
};
</script>

<style scoped>
.app-header {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 24px;
  height: 64px;
  padding: 0 16px 0 20px;
  background: rgba(14, 11, 10, 0.72);
  backdrop-filter: blur(16px);
  border-bottom: 1px solid var(--lt-line);
  /* Narrow windows: scroll the buttons instead of cutting Save off. */
  overflow-x: auto;
  overflow-y: hidden;
}
.app-header__brand {
  display: flex;
  align-items: baseline;
  gap: 8px;
  /* The name and version keep their width (they shrank to nothing on a narrow window). */
  min-width: max-content;
}
.app-header__icon {
  align-self: center;
  width: 26px;
  height: 26px;
}
.app-header__logo {
  font-size: 22px;
  text-transform: uppercase;
  background: var(--lt-paint);
  background-clip: text;
  -webkit-background-clip: text;
  color: transparent;
  filter: brightness(1.35);
}
.app-header__product {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: var(--lt-text-dim);
}
.app-header__version {
  font-size: 12px;
  color: var(--lt-text-faint);
}
.app-header__song {
  display: flex;
  align-items: baseline;
  gap: 10px;
  /* The song keeps some room: the buttons turn into icons first (fitLabels), the title shortens after. */
  min-width: min(220px, 15vw);
  max-width: 40vw;
  padding: 6px 12px;
  border-radius: 6px;
  color: var(--lt-text);
  cursor: pointer;
  transition: background-color var(--lt-fast) var(--lt-ease);
}
.app-header__song:hover {
  background: rgba(255, 255, 255, 0.06);
}
.app-header__title {
  min-width: 0;
  font-size: 18px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.app-header__artist {
  min-width: 0;
  flex-shrink: 4;
  font-size: 15px;
  color: var(--lt-text-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.app-header__song-edit {
  opacity: 0;
  color: var(--lt-text-faint);
  transition: opacity var(--lt-fast) var(--lt-ease);
}
.app-header__song:hover .app-header__song-edit {
  opacity: 1;
}
.app-header__spacer {
  flex: 1;
}
.app-header__actions {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: max-content;
}
.app-header__actions .v-btn--variant-text {
  color: var(--lt-text-dim);
}
.app-header.is-compact .app-header__label {
  display: none;
}
.app-header.is-compact .app-header__actions .v-btn--variant-text :deep(.v-btn__prepend) {
  margin-inline: 0;
}
.app-header.is-compact .app-header__actions .v-btn--variant-text:not(.v-btn--icon) {
  min-width: 0;
  padding-inline: 10px;
}
.app-header.is-compact .app-header__product {
  display: none;
}
/* The language button keeps only its icon too (the interface itself shows the language). */
.app-header.is-compact :deep(.language-menu .v-btn__content) {
  display: none;
}
.app-header.is-compact :deep(.language-menu) {
  min-width: 0;
  padding-inline: 10px;
}
.app-header.is-compact :deep(.language-menu .v-btn__prepend) {
  margin-inline: 0;
}
.app-header__actions .v-btn.is-on {
  color: #fff;
  background: rgba(255, 255, 255, 0.08);
}
</style>
