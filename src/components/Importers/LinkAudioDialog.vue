<template>
  <!-- "Audio from a link" (src/importers/linkAudio.js): the editor's own question over the importer's window, then the
       download. Cancel goes back to the importer with everything chosen there. -->
  <v-dialog :model-value="Boolean(request)" max-width="520px" :z-index="3000" persistent>
    <v-card v-if="request" class="link-audio">
      <v-card-title class="link-audio__title">{{ $t("importers.link.title") }}</v-card-title>
      <v-card-text>
        <p>{{ $t("importers.link.asks", { name: request.importer }) }}</p>
        <p class="link-audio__address"><a :href="address" target="_blank" rel="noopener">{{ address }}</a></p>
        <p v-if="missing.length" class="link-audio__note">{{ $t("importers.link.installs", { programs: missing.join(" + ") }) }}</p>
        <v-alert v-if="error" type="error" density="compact" class="my-3">
          {{ error }}
          <div v-if="detail" class="link-audio__detail">{{ detail }}</div>
        </v-alert>

        <template v-if="busy">
          <p class="link-audio__note">{{ status }}</p>
          <v-progress-linear :indeterminate="percent === null" :model-value="percent ?? 0"></v-progress-linear>
        </template>
        <AdvancedSection v-else :key="error" :default-open="Boolean(error)">
          <v-select
            v-model="cookies"
            :items="cookieItems"
            item-title="title"
            item-value="value"
            :label="$t('importers.link.cookies')"
            :hint="$t('importers.link.cookiesHint')"
            persistent-hint
            density="compact"
          ></v-select>
        </AdvancedSection>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn variant="text" @click="cancel">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" variant="flat" :loading="busy" @click="download">{{ error ? $t("common.retry") : $t("importers.link.download") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import AdvancedSection from "@/components/AdvancedSection.vue";
import { errorText } from "@/i18n/errors";
import { linkAudio } from "@/importers/linkAudio";
import { cookieBrowsers, videoAddress } from "@/importers/videoLink";
import { getLinkAudioBridge } from "@/platform/electronShell";

const BROWSERS = cookieBrowsers(window.navigator.userAgent).map((title) => ({ value: title.toLowerCase(), title }));
const COOKIES_KEY = "louditude-editor.link-audio.cookies";

function savedCookies() {
  try {
    const saved = window.localStorage.getItem(COOKIES_KEY);
    return BROWSERS.some(({ value }) => value === saved) ? saved : "";
  } catch {
    return "";
  }
}

let downloads = 0;

export default {
  components: { AdvancedSection },
  data() {
    return {
      state: linkAudio,
      /** Programs the download installs first. */
      missing: [],
      cookies: savedCookies(),
      busy: false,
      status: "",
      percent: null,
      error: "",
      /** yt-dlp's own words, for someone who reports the problem. */
      detail: "",
    };
  },
  computed: {
    request() {
      return this.state.request;
    },
    address() {
      return videoAddress(this.request.videoId);
    },
    cookieItems() {
      return [{ value: "", title: this.$t("importers.link.cookiesNone") }, ...BROWSERS];
    },
  },
  watch: {
    request: {
      immediate: true,
      async handler(request) {
        this.stop();
        Object.assign(this, { missing: [], busy: false, error: "", detail: "" });
        if (!request) return;
        const result = await getLinkAudioBridge().missing();
        if (this.request === request) this.missing = result.missing || [];
      },
    },
  },
  beforeUnmount() {
    this.stop();
  },
  methods: {
    /** Ends the download on its way; its answer is then ignored. */
    stop() {
      if (this.downloadId) getLinkAudioBridge().cancel(this.downloadId);
      this.downloadId = null;
    },
    cancel() {
      if (!this.busy) {
        this.request.answer(null);
        return;
      }
      // Back to the question first: the importer keeps waiting for an answer.
      this.stop();
      this.busy = false;
    },
    async download() {
      const { request } = this;
      const bridge = getLinkAudioBridge();
      const id = String((downloads += 1));
      this.downloadId = id;
      Object.assign(this, { busy: true, error: "", detail: "", percent: null, status: this.$t("importers.link.progress.downloading") });
      try {
        window.localStorage.setItem(COOKIES_KEY, this.cookies);
      } catch {
        // Storage is blocked: the choice is not remembered.
      }
      const unsubscribe = bridge.onProgress((step) => {
        if (step.id !== id || this.downloadId !== id) return;
        this.percent = step.percent ?? null;
        this.status = this.$t(`importers.link.progress.${step.code}`);
      });
      let result;
      try {
        result = await bridge.download({ id, videoId: request.videoId, cookiesFromBrowser: this.cookies });
      } catch (error) {
        result = { ok: false, error: error.message };
      } finally {
        unsubscribe();
      }
      if (this.downloadId !== id) return;
      this.downloadId = null;
      this.busy = false;
      if (result.ok) request.answer(result.mp3);
      else {
        console.warn("[importers] no sound from the link", result.error);
        const refused = result.code === "ytDlp.forbidden";
        this.error = refused ? this.$t("importers.link.refused") : errorText(result);
        this.detail = refused ? result.params.detail : "";
        // A failed download may have installed the programs already.
        this.missing = (await bridge.missing()).missing || [];
      }
    },
  },
};
</script>

<style scoped>
.link-audio__title { white-space: normal; }
.link-audio__address { margin: 6px 0 12px; overflow-wrap: anywhere; }
.link-audio__address a { color: var(--lt-text); }
.link-audio__detail { margin-top: 8px; font-size: 13px; opacity: 0.75; overflow-wrap: anywhere; }
/* Vuetify sets hints in one tight line; this one is two. */
.link-audio :deep(.v-messages__message) { line-height: 1.35; }
.link-audio__note { margin-bottom: 8px; font-size: 14px; color: var(--lt-text-dim); }
</style>
