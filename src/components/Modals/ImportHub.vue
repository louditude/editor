<template>
  <!-- Import (owner 2026-12-19, game ADR 0145): what the installed importers offer, the importers themselves, and
       adding one. The editor itself comes with none. See docs/architecture/importers.md -->
  <v-dialog :model-value="visible" :max-width="shown?.window.wide ? '1000px' : '760px'" :persistent="Boolean(running)" scrollable @update:model-value="(open) => !open && close()">
    <v-card
      class="import-hub"
      @dragover.prevent="dragging = !running"
      @dragleave.prevent="onDragLeave"
      @drop.prevent.stop="onDrop"
    >
      <v-card-title class="import-hub__title">
        <v-icon v-if="running" :icon="running.icon" size="24"></v-icon>
        {{ running ? running.title : $t("importers.title") }}
      </v-card-title>

      <!-- One import at work: its own window, or what it is doing -->
      <v-card-text v-if="running">
        <ImporterWindow v-if="shown" :shown="shown" :status="status" />
        <template v-else>
          <p class="import-hub__status">{{ status }}</p>
          <v-progress-linear indeterminate></v-progress-linear>
        </template>
      </v-card-text>

      <!-- Asked before anything is stored -->
      <v-card-text v-if="!running && candidate">
        <h3 class="import-hub__question">{{ candidateTitle }}</h3>
        <!-- The package's own words are marked as such: they could claim anything -->
        <p class="import-hub__facts">
          {{ $t("importers.author", { author: candidate.package.manifest.author }) }}<br />
          <template v-if="candidate.package.manifest.description">{{ $t("importers.description", { text: candidate.package.manifest.description }) }}<br /></template>
          {{ candidate.address ? $t("importers.source", { address: candidate.address }) : $t("importers.sourceFile") }}
          <template v-if="updateHosts"><br />{{ $t("importers.updatesFrom", { hosts: updateHosts }) }}</template>
        </p>
        <p class="import-hub__facts">{{ candidate.package.manifest.internet ? $t("importers.connects") : $t("importers.sandbox") }}</p>
        <p v-if="candidate.change === 'same'">{{ $t("importers.sameVersion") }}</p>
        <p v-else>{{ $t("importers.trust") }}</p>
        <v-alert v-if="error" type="error" density="compact">{{ error }}</v-alert>
      </v-card-text>

      <v-card-text v-if="!running && !candidate">
        <v-alert v-if="error" type="error" density="compact" class="mb-4">{{ error }}</v-alert>

        <p v-if="file" class="import-hub__status">{{ $t("importers.choose", { file: file.name }) }}</p>
        <div v-if="imports.length" class="import-hub__tiles">
          <button v-for="entry in imports" :key="`${entry.importer.manifest.id}/${entry.id}`" type="button" class="import-hub__tile" @click="start(entry, file)">
            <v-icon :icon="entry.icon" size="32"></v-icon>
            <span class="import-hub__tile-title">{{ entry.title }}</span>
            <span class="import-hub__tile-text">{{ tileText(entry) }}</span>
          </button>
          <!-- A folder or several files, one after another (docs/flows/batch-import.md) -->
          <button v-for="entry in batches" :key="`${entry.importer.manifest.id}/${entry.id}/batch`" type="button" class="import-hub__tile" @click="$emit('batch', [], entry)">
            <v-icon icon="mdi-folder-multiple-outline" size="32"></v-icon>
            <span class="import-hub__tile-title">{{ entry.batch }}</span>
            <span class="import-hub__tile-text">{{ $t("importers.batch.tileText") }}</span>
          </button>
        </div>
        <p v-else-if="state.loaded && !error" class="import-hub__empty">{{ $t("importers.none") }}</p>

        <template v-if="state.items.length">
          <div class="import-hub__heading import-hub__heading--row">
            <h3>{{ $t("importers.installed") }}</h3>
            <span v-if="upToDate">{{ $t("importers.noUpdates") }}</span>
            <v-btn v-if="updatable" size="small" variant="text" prepend-icon="mdi-refresh" :loading="checking" :disabled="busy" @click="checkUpdates">{{ $t("importers.checkUpdates") }}</v-btn>
          </div>
          <ul class="import-hub__list">
            <li v-for="item in state.items" :key="item.manifest.id">
              <div class="import-hub__who">
                <span class="import-hub__name">{{ item.manifest.name }}</span>
                <span class="import-hub__facts">{{ $t("importers.version", { version: item.manifest.version, author: item.manifest.author }) }}</span>
              </div>
              <v-btn v-if="state.updates[item.manifest.id]" size="small" color="primary" variant="flat" :loading="busy" :disabled="checking" @click="inspect({ address: state.updates[item.manifest.id].address })">
                {{ $t("importers.update", { version: state.updates[item.manifest.id].version }) }}
              </v-btn>
              <v-btn size="small" variant="text" :disabled="busy || checking" @click="remove(item)">{{ $t("importers.remove") }}</v-btn>
            </li>
          </ul>
        </template>

        <h3 class="import-hub__heading">{{ $t("importers.add") }}</h3>
        <p class="import-hub__facts">{{ $t("importers.addHint") }}</p>
        <form class="import-hub__add" @submit.prevent="inspect({ address })">
          <v-text-field v-model="address" :label="$t('importers.address')" :disabled="busy" density="compact" hide-details autocomplete="off" spellcheck="false"></v-text-field>
          <v-btn type="submit" :disabled="!address.trim() || busy" :loading="busy">{{ $t("importers.find") }}</v-btn>
          <v-btn :disabled="busy" @click="chooseFile">{{ $t("importers.chooseFile") }}</v-btn>
        </form>
      </v-card-text>

      <v-card-actions>
        <v-btn v-if="catalogueUrl && !running && !candidate" variant="text" :href="catalogueUrl" target="_blank" rel="noopener" append-icon="mdi-open-in-new">{{ $t("importers.catalogue") }}</v-btn>
        <!-- Always said: the window above is the importer's, not the editor's -->
        <span v-if="running" class="import-hub__by"><v-icon icon="mdi-puzzle-outline" size="16"></v-icon>{{ running.importer.manifest.name }}</span>
        <v-spacer></v-spacer>
        <template v-if="candidate && !running">
          <v-btn :disabled="busy" @click="candidate = null">{{ $t("common.back") }}</v-btn>
          <v-btn color="primary" variant="flat" :loading="busy" @click="install">
            {{ candidate.change === "same" ? $t("importers.reinstall") : $t("importers.install") }}
          </v-btn>
        </template>
        <v-btn v-else @click="running ? stop() : close()">{{ running ? $t("common.cancel") : $t("common.close") }}</v-btn>
        <template v-if="running && shown">
          <v-btn
            v-for="(button, index) in shown.window.buttons"
            :key="index"
            :color="button.primary ? 'primary' : undefined"
            :variant="button.primary ? 'flat' : 'text'"
            :prepend-icon="button.icon || undefined"
            :disabled="button.disabled || shown.busy || button.click === null"
            @click="shown.use(button.click)"
          >{{ button.label || $t("common.next") }}</v-btn>
        </template>
      </v-card-actions>

      <div v-if="dragging" class="import-hub__drop"><v-icon icon="mdi-tray-arrow-down" size="40"></v-icon></div>
      <LinkAudioDialog />
    </v-card>
  </v-dialog>
</template>

<script>
import { markRaw } from "vue";
import { EDITION } from "@/platform/edition";
import { currentLanguage } from "@/i18n";
import { errorText } from "@/i18n/errors";
import { askQuestion } from "@/services/askQuestion";
import { droppedFiles, isManyFiles, openFileDialog, openFilesDialog } from "@/utils/domHelpers";
import { PACKAGE_EXTENSION } from "@/importers/packageFormat";
import { runImporter } from "@/importers/runImporter";
import { checkForUpdates, importerState, importsForFile, inspectImporter, installImporter, installedImports, loadImporters, removeImporter, updatePlaces } from "@/importers/importerStore";
import { fileKinds, pickerFilter, wantsFile } from "@/importers/fileMatch";
import ImporterWindow from "@/components/Importers/ImporterWindow.vue";
import LinkAudioDialog from "@/components/Importers/LinkAudioDialog.vue";

/** A page that lists importers, if the build names one (.env); the editor itself lists none (game ADR 0145). */
const CATALOGUE_URL = process.env.VUE_APP_CATALOGUE_URL || "";

const openOneFile = async (options) => [await openFileDialog(options)].filter(Boolean);

/** The host of an address as people paste it, with or without "https://". */
const hostOf = (place) => new URL(/^https:/i.test(place) ? place : `https://${place}`).hostname;

export default {
  components: { ImporterWindow, LinkAudioDialog },
  props: {
    visible: { type: Boolean, default: false },
    /** A file dropped on the start page: an importer to install, or a song for one of the installed. */
    initialFile: { type: Object, default: null },
  },
  emits: ["close", "draft", "batch"],
  data() {
    return {
      state: importerState,
      catalogueUrl: CATALOGUE_URL,
      address: "",
      error: "",
      busy: false,
      /** Asking for newer versions; `upToDate`: asked in this window, and there are none. */
      checking: false,
      upToDate: false,
      dragging: false,
      /** The package the user is asked about (inspectImporter's result). */
      candidate: null,
      /** The import at work (an entry of installedImports), null on the list. */
      running: null,
      status: "",
      /** The import's own window as it stands (runImporter's onWindow), null while it shows none. */
      shown: null,
      /** A dropped song several importers open: the tiles show those (`matching`), the user picks. */
      file: null,
      matching: [],
    };
  },
  computed: {
    imports() {
      return this.file ? this.matching : this.state.items.length ? installedImports() : [];
    },
    /** The imports that take many files, on tiles of their own; a dropped song needs one import only. */
    batches() {
      return this.file ? [] : this.imports.filter((entry) => entry.batch);
    },
    /** An importer from a file that names no address for updates leaves nothing to ask. */
    updatable() {
      return this.state.items.some((item) => updatePlaces(item).length);
    },
    updateHosts() {
      const places = updatePlaces({ manifest: this.candidate.package.manifest, address: this.candidate.address });
      return [...new Set(places.map((place) => hostOf(place)))].join(", ");
    },
    candidateTitle() {
      const { package: { manifest }, change } = this.candidate;
      const key = change === "update" ? "updateTitle" : change === "older" ? "olderTitle" : "installTitle";
      return this.$t(`importers.${key}`, { name: manifest.name, version: manifest.version });
    },
  },
  watch: {
    visible: {
      immediate: true,
      async handler(open) {
        if (!open) return;
        Object.assign(this, { address: "", error: "", candidate: null, running: null, shown: null, file: null, dragging: false, checking: false, upToDate: false });
        try {
          await loadImporters();
        } catch (error) {
          this.error = errorText(error);
          return;
        }
        if (this.initialFile) this.take(this.initialFile);
      },
    },
  },
  beforeUnmount() {
    this.stop();
    this.updatesController?.abort();
  },
  methods: {
    tileText(entry) {
      return entry.description || (wantsFile(entry) ? this.$t("importers.dropFile", { extensions: fileKinds(entry) }) : "");
    },
    close() {
      if (this.running || this.busy) return;
      this.updatesController?.abort();
      this.$emit("close");
    },
    stop() {
      this.runController?.abort();
    },
    async checkUpdates() {
      const controller = new AbortController();
      this.updatesController = controller;
      Object.assign(this, { error: "", upToDate: false, checking: true });
      try {
        await checkForUpdates({ signal: controller.signal });
        this.upToDate = !Object.keys(this.state.updates).length;
      } catch (error) {
        if (!controller.signal.aborted) this.error = errorText(error);
      } finally {
        // A window closed and opened again is not this check's business any more.
        if (this.updatesController === controller && !controller.signal.aborted) this.checking = false;
      }
    },
    onDragLeave(event) {
      if (!event.currentTarget.contains(event.relatedTarget)) this.dragging = false;
    },
    async onDrop(event) {
      this.dragging = false;
      const file = event.dataTransfer?.files?.[0];
      if (!file || this.running || this.busy) return;
      if (isManyFiles(event.dataTransfer)) this.$emit("batch", await droppedFiles(event.dataTransfer));
      else this.take(file);
    },
    /** A file from outside: an importer, or a song for the importer that takes it. */
    async take(file) {
      this.error = "";
      this.file = null;
      this.candidate = null;
      if (file.name.toLowerCase().endsWith(PACKAGE_EXTENSION)) {
        this.inspect({ file });
        return;
      }
      const matching = await importsForFile(file);
      if (this.running || this.busy) return;
      if (!matching.length) {
        const dot = file.name.lastIndexOf(".");
        const none = this.$t("importers.noneFor", { extension: dot > 0 ? file.name.slice(dot).toLowerCase().slice(0, 20) : file.name.slice(0, 40) });
        this.error = CATALOGUE_URL ? `${none} ${this.$t("importers.lookInCatalogue")}` : none;
        return;
      }
      if (matching.length > 1) Object.assign(this, { file, matching: matching.map(markRaw) });
      else this.start(matching[0], file);
    },
    async chooseFile() {
      const file = await openFileDialog({ accept: PACKAGE_EXTENSION });
      if (file) this.inspect({ file });
    },
    async inspect(source) {
      this.error = "";
      this.busy = true;
      try {
        this.candidate = await inspectImporter(source);
      } catch (error) {
        console.warn("[importers] not installable", error);
        this.error = errorText(error);
      } finally {
        this.busy = false;
      }
    },
    async install() {
      this.error = "";
      this.busy = true;
      try {
        await installImporter(this.candidate);
        this.candidate = null;
        this.upToDate = false;
        this.address = "";
      } catch (error) {
        console.error("[importers] install failed", error);
        this.error = errorText(error);
      } finally {
        this.busy = false;
      }
    },
    async remove({ manifest }) {
      const agreed = await askQuestion({
        message: this.$t("importers.removeQuestion", { name: manifest.name }),
        confirm: this.$t("importers.remove"),
        cancel: this.$t("importers.keep"),
      });
      if (!agreed) return;
      try {
        await removeImporter(manifest.id);
      } catch (error) {
        this.error = errorText(error);
      }
    },
    /** Runs one import. An importer for files gets its file first: dropped, or picked now. */
    async start(entry, file = null) {
      if (this.running) return;
      this.error = "";
      this.file = null;
      let chosen = file;
      if (!chosen && wantsFile(entry)) {
        const files = await (entry.batch ? openFilesDialog : openOneFile)({ accept: pickerFilter(entry) });
        if (files.length > 1) {
          this.$emit("batch", files, entry);
          return;
        }
        [chosen] = files;
        if (!chosen) return;
      }
      this.shown = null;
      this.status = this.$t("importers.starting", { name: entry.importer.manifest.name });
      this.running = entry;
      this.runController = new AbortController();
      try {
        const draft = await runImporter({
          importer: entry.importer,
          importId: entry.id,
          file: chosen,
          language: currentLanguage(),
          edition: EDITION,
          onWindow: (shown) => {
            this.shown = shown && markRaw(shown);
          },
          onProgress: (text) => {
            this.status = text;
          },
          signal: this.runController.signal,
        });
        if (draft) this.$emit("draft", draft);
      } catch (error) {
        console.error("[importers] import failed", entry.importer.manifest.id, error);
        this.error = errorText(error);
      } finally {
        this.running = null;
        this.shown = null;
      }
    },
  },
};
</script>

<style scoped>
.import-hub { position: relative; }
.import-hub__title { display: flex; align-items: center; gap: 10px; }
.import-hub__tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
.import-hub__tile {
  display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 18px 16px 16px;
  border: 1px solid var(--lt-line); border-radius: var(--lt-radius); background: var(--lt-card); color: var(--lt-text);
  text-align: left; cursor: pointer;
  transition: transform var(--lt-fast) var(--lt-ease), background-color var(--lt-fast) var(--lt-ease), border-color var(--lt-fast) var(--lt-ease);
}
.import-hub__tile:hover, .import-hub__tile:focus-visible { transform: translateY(-2px); background: var(--lt-card-hover); border-color: var(--lt-line-strong); outline: none; }
.import-hub__tile-title { font-size: 18px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; overflow-wrap: anywhere; }
.import-hub__tile-text, .import-hub__facts { font-size: 14px; color: var(--lt-text-dim); overflow-wrap: anywhere; }
.import-hub__empty { margin-bottom: 8px; }
.import-hub__question { margin-bottom: 10px; font-size: 20px; font-weight: 700; overflow-wrap: anywhere; }
.import-hub__question ~ p { margin-bottom: 12px; }
.import-hub__heading { margin: 26px 0 8px; font-size: 14px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: var(--lt-text-dim); }
.import-hub__heading--row { display: flex; align-items: center; gap: 12px; min-height: 28px; }
.import-hub__heading--row h3 { flex: 1; font: inherit; }
.import-hub__heading--row span { font-weight: 500; letter-spacing: normal; text-transform: none; }
.import-hub__list { list-style: none; padding: 0; }
.import-hub__list li { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-top: 1px solid var(--lt-line); }
.import-hub__who { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.import-hub__name { font-size: 16px; overflow-wrap: anywhere; }
.import-hub__add { display: flex; align-items: center; gap: 10px; margin-top: 12px; }
.import-hub__by { display: flex; align-items: center; gap: 6px; margin-left: 8px; font-size: 14px; color: var(--lt-text-faint); }
.import-hub__status { margin-bottom: 10px; color: var(--lt-text-dim); }
.import-hub__drop {
  position: absolute; inset: 10px; z-index: 5; display: flex; align-items: center; justify-content: center; pointer-events: none;
  border: 2px dashed rgba(255, 92, 134, 0.8); border-radius: var(--lt-radius); background: rgba(130, 0, 130, 0.25);
}
@media (max-width: 600px) {
  .import-hub__add { flex-wrap: wrap; }
}
</style>
