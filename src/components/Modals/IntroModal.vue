<template>
  <!-- The start page (docs/architecture/ui-theme.md): full screen over the room, the actions as cards -->
  <v-dialog persistent fullscreen v-model="isVisible" :scrim="false" transition="fade-transition" content-class="intro-dialog">
    <div
      class="intro"
      @dragover.prevent="onDragOver"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <!-- The language picker, quiet in the corner: the start page is the first thing a new user sees. -->
      <div class="intro__language">
        <LanguageMenu />
      </div>

      <div class="intro__inner">
        <div class="intro__brand">
          <img class="intro__icon" :src="iconUrl" alt="" />
          <div class="lt-display intro__logo">Louditude</div>
          <!-- Which edition is running, Light (the web editor) or Full (the desktop app): owner 2026-12-08 -->
          <div class="intro__product">
            {{ $t("intro.product") }}
            <span class="intro__edition">{{ editionName }}</span>
            <span v-if="version" class="intro__version">{{ version }}</span>
          </div>
        </div>
        <p class="intro__tagline">{{ $t("intro.tagline") }}</p>

        <div class="intro__cards">
          <button type="button" class="intro__card intro__card--main" @click="openProject">
            <v-icon icon="mdi-folder-open-outline" size="34"></v-icon>
            <span class="intro__card-title">{{ $t("intro.open.title") }}</span>
            <span class="intro__card-text">{{ $t("intro.open.text") }}</span>
          </button>
          <button type="button" class="intro__card" @click="newProject">
            <v-icon icon="mdi-music-note-plus" size="34"></v-icon>
            <span class="intro__card-title">{{ $t("intro.new.title") }}</span>
            <span class="intro__card-text">{{ $t("intro.new.text") }}</span>
          </button>
          <!-- Light names no other product (game ADR 0117): the two desktop imports as CDLC and online services -->
          <template v-if="light">
            <button type="button" class="intro__card" @click="importPsarc">
              <v-icon icon="mdi-guitar-electric" size="34"></v-icon>
              <span class="intro__card-title">{{ $t("intro.cdlc.title") }}</span>
              <span class="intro__card-text">{{ $t("intro.cdlc.text") }}</span>
            </button>
            <button type="button" class="intro__card" @click="importSongsterr">
              <v-icon icon="mdi-cloud-download-outline" size="34"></v-icon>
              <span class="intro__card-title">{{ $t("intro.online.title") }}</span>
              <span class="intro__card-text">{{ $t("intro.online.text") }}</span>
            </button>
          </template>
          <template v-else>
            <button type="button" class="intro__card" @click="importPsarc">
              <v-icon icon="mdi-guitar-electric" size="34"></v-icon>
              <span class="intro__card-title">{{ $t("intro.psarc.title") }}</span>
              <span class="intro__card-text">{{ $t("intro.psarc.text") }}</span>
            </button>
            <button v-if="showSongsterr" type="button" class="intro__card" @click="importSongsterr">
              <v-icon icon="mdi-cloud-download-outline" size="34"></v-icon>
              <span class="intro__card-title">{{ $t("intro.songsterr.title") }}</span>
              <span class="intro__card-text">{{ $t("intro.songsterr.text") }}</span>
            </button>
          </template>
        </div>

        <div class="intro__drop-hint">
          <v-icon icon="mdi-tray-arrow-down" size="18"></v-icon>
          {{ $t(light ? "intro.dropHintLight" : "intro.dropHint") }}
        </div>
        <a class="intro__licences" :href="noticesUrl" target="_blank" rel="noopener">{{ $t("intro.licences") }}</a>
      </div>

      <div v-if="dragging" class="drop-overlay">
        <v-icon icon="mdi-tray-arrow-down" size="48"></v-icon>
        {{ $t(light ? "intro.dropOverlayLight" : "intro.dropOverlay") }}
      </div>
    </div>
  </v-dialog>
</template>

<script>
import LanguageMenu from "@/components/LanguageMenu.vue";
import iconUrl from "@/assets/louditude-icon.png";
import { isLightEdition, EDITION_NAME } from "@/platform/edition";

export default {
  components: { LanguageMenu },
  props: {
    audioIndex: Number,
    visible: {
      type: Boolean,
      default: true
    },
    /**
     * Full (desktop) edition with the Songsterr bridge. Light shows one CDLC card instead of the PSARC and
     * Songsterr cards; App answers its click (and a dropped .psarc) with the "Full version only" dialog.
     */
    showSongsterr: {
      type: Boolean,
      default: false
    },
  },
  data() {
    return {
      iconUrl,
      editionName: EDITION_NAME,
      light: isLightEdition(),
      isVisible: this.visible,
      dragging: false,
    };
  },
  computed: {
    version() {
      return process.env.VUE_APP_VERSION;
    },
    /** Written into every production build (scripts/third-party-notices.cjs). */
    noticesUrl() {
      return `${process.env.BASE_URL}third-party-notices.txt`;
    },
  },
  watch: {
    visible(val) {
      this.isVisible = val;
    },
    isVisible(val) {
      if (!val) this.$emit("close");
    },
  },
  methods: {
    cancel() {
      //this.$emit("close");
    },
    openProject() {
      this.$emit("openProject");
    },
    newProject() {
      this.$emit("newProject");
    },
    importPsarc() {
      this.$emit("importPsarc");
    },
    onDragOver(e) {
      this.dragging = true;
    },
    onDrop(e) {
      this.dragging = false;
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      const name = file.name.toLowerCase();
      if (name.endsWith(".sngzip")) {
        this.$emit("openProjectFile", file);
      } else if (name.endsWith(".psarc")) {
        this.$emit("importPsarcFile", file);
      }
    },
    importSongsterr() {
      this.$emit("importSongsterr");
    },
  },
};
</script>

<style scoped>
.intro {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100%;
  padding: 48px 24px;
  background: var(--lt-room);
}
.intro__language {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 1;
  opacity: 0.75;
  transition: opacity var(--lt-fast) var(--lt-ease);
}
.intro__language:hover,
.intro__language:focus-within {
  opacity: 1;
}
.intro__inner {
  width: min(980px, 100%);
  animation: lt-fade-in 0.4s var(--lt-ease);
}
.intro__brand {
  text-align: center;
}
.intro__icon {
  display: block;
  width: 112px;
  height: 112px;
  margin: 0 auto 14px;
}
.intro__logo {
  font-size: clamp(48px, 9vw, 104px);
  line-height: 1.05;
  text-transform: uppercase;
  background: var(--lt-paint);
  background-clip: text;
  -webkit-background-clip: text;
  color: transparent;
  filter: brightness(1.4) drop-shadow(0 8px 40px rgba(207, 0, 49, 0.25));
}
.intro__product {
  margin-top: 6px;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0.32em;
  text-transform: uppercase;
  color: var(--lt-text-dim);
}
.intro__edition {
  margin-left: 4px;
  color: var(--lt-text);
}
.intro__edition::before {
  content: "·";
  margin-right: 0.5em;
  color: var(--lt-text-faint);
}
.intro__version {
  margin-left: 6px;
  font-size: 14px;
  letter-spacing: 0.08em;
  color: var(--lt-text-faint);
}
.intro__tagline {
  margin: 18px 0 40px;
  text-align: center;
  font-size: 18px;
  color: var(--lt-text-dim);
}
.intro__cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 14px;
}
.intro__card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 22px 20px 20px;
  border-radius: var(--lt-radius);
  border: 1px solid var(--lt-line);
  background: var(--lt-card);
  backdrop-filter: blur(10px);
  color: var(--lt-text);
  text-align: left;
  cursor: pointer;
  transition: transform var(--lt-fast) var(--lt-ease), background-color var(--lt-fast) var(--lt-ease),
    border-color var(--lt-fast) var(--lt-ease), box-shadow var(--lt-fast) var(--lt-ease);
}
.intro__card:hover,
.intro__card:focus-visible {
  transform: translateY(-3px);
  background: var(--lt-card-hover);
  border-color: var(--lt-line-strong);
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.45);
  outline: none;
}
.intro__card--main {
  background: var(--lt-paint);
  border-color: transparent;
}
.intro__card--main:hover,
.intro__card--main:focus-visible {
  background: var(--lt-paint);
  filter: brightness(1.12);
  box-shadow: 0 14px 40px rgba(207, 0, 49, 0.35);
}
.intro__card-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.intro__card-text {
  font-size: 14px;
  color: rgba(255, 255, 255, 0.72);
}
.intro__drop-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 28px;
  font-size: 14px;
  color: var(--lt-text-faint);
}
.intro__licences {
  display: block;
  margin-top: 12px;
  text-align: center;
  font-size: 13px;
  color: var(--lt-text-faint);
}
.drop-overlay {
  position: absolute;
  inset: 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  border: 2px dashed rgba(255, 92, 134, 0.8);
  border-radius: 12px;
  background: rgba(130, 0, 130, 0.18);
  backdrop-filter: blur(4px);
  z-index: 10;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #fff;
  pointer-events: none;
}
</style>

<style>
/* The start page draws its own room; no dark glass card around it. */
.intro-dialog {
  background: transparent !important;
}
</style>
