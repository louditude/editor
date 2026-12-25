<template>
  <!-- Many files into songs (docs/flows/batch-import.md): what, where and how, the work, the questions, the stems, the report. -->
  <v-dialog :model-value="visible" :max-width="asked?.window.wide ? '1000px' : '760px'" persistent scrollable @keydown.esc="close">
    <v-card class="batch" @dragover.prevent @drop.prevent.stop="onDrop" @pointerdown.capture="batch?.seen()" @keydown.capture="batch?.seen()">
      <v-card-title>{{ title }}</v-card-title>

      <v-card-text v-if="step === 'setup'" class="batch__body">
        <v-alert v-if="!canSave" type="info" density="compact">{{ $t("importers.batch.noFolder") }}</v-alert>
        <v-alert v-else-if="loaded && !takers.length" type="info" density="compact">{{ $t("importers.batch.noImporter") }}</v-alert>
        <template v-else>
          <section class="batch__row">
            <div class="batch__what">
              <h3>{{ $t("importers.batch.songs") }}</h3>
              <p v-if="items.length">{{ $t("importers.batch.found", { count: number(items.length) }, items.length) }}</p>
              <p v-else>{{ looked ? $t("importers.batch.foundNone", { extensions }) : $t("importers.batch.pick", { extensions }) }}</p>
            </div>
            <v-btn :disabled="busy" @click="pickFolder">{{ $t("importers.batch.chooseFolder") }}</v-btn>
            <v-btn :disabled="busy" @click="pickFiles">{{ $t("importers.batch.chooseFiles") }}</v-btn>
          </section>
          <section class="batch__row">
            <div class="batch__what">
              <h3>{{ $t("importers.batch.saveTo") }}</h3>
              <p :class="{ batch__path: folder }">{{ folder ? folder.name : $t(isDesktop ? "importers.batch.saveToHint" : "importers.batch.saveToHintBrowser") }}</p>
              <p v-if="there">{{ $t("importers.batch.there", { count: number(there) }, there) }}</p>
              <p v-if="withStems && thereWithoutStems">{{ $t("importers.batch.thereGetStems", { count: number(thereWithoutStems) }, thereWithoutStems) }}</p>
            </div>
            <v-btn :disabled="busy" @click="pickTarget">{{ $t("importers.batch.chooseFolder") }}</v-btn>
          </section>
          <section class="batch__stems">
            <StemSplitOptions v-model="stems" many :disabled="busy || engine?.supported === false" />
            <template v-if="withStems">
              <v-radio-group v-model="model" class="batch__quality" density="compact" hide-details :disabled="busy">
                <v-radio v-for="choice in qualities" :key="choice.model" :value="choice.model">
                  <template #label>
                    <div>
                      <strong>{{ $t(choice.title) }}</strong>
                      <p>{{ $t(choice.hint) }}</p>
                    </div>
                  </template>
                </v-radio>
              </v-radio-group>
              <p v-if="engine && !engine.ready">{{ $t("stems.setupDownload", { size: bytes(engine.downloadBytes), variant: variant(engine.variant, engine.variantLabel) }) }}</p>
            </template>
            <p v-if="engine?.note">{{ errorText({ code: engine.noteCode, params: engine.noteParams, error: engine.note }) }}</p>
          </section>
          <v-checkbox v-model="keepBroken" :label="$t('importers.batch.keepBroken')" :hint="$t('importers.batch.keepBrokenHint')" persistent-hint density="compact"></v-checkbox>
          <!-- The importer's own options, for all songs -->
          <ImporterWindow v-if="options" :shown="options" />
          <p v-if="folder && (toDo || (toSplit && stemSeconds))" class="batch__time">
            {{ $t("importers.batch.time", { time: duration(toDo * speed.import + toSplit * stemSeconds) }) }}
          </p>
          <p v-if="folder && toSplit && !stemSeconds" class="batch__time">{{ $t("importers.batch.stemsTime") }}</p>
        </template>
        <v-alert v-if="error" type="error" density="compact">{{ error }}</v-alert>
      </v-card-text>

      <!-- The stem engine, once on this computer -->
      <v-card-text v-else-if="step === 'engine'" class="batch__body">
        <p>{{ installLabel(install) }}</p>
        <v-progress-linear :model-value="(install.done / Math.max(install.total, 1)) * 100" height="8" rounded color="primary"></v-progress-linear>
        <p class="batch__status">{{ installAmount(install) }}</p>
      </v-card-text>

      <!-- A question of the importer about one of the songs put aside -->
      <v-card-text v-else-if="step === 'work' && asked" class="batch__body">
        <p class="batch__count">{{ $t("importers.batch.count", { number: number(state.question.number), total: number(state.question.count) }) }}</p>
        <ImporterWindow :key="state.question.number" :shown="asked" />
        <p v-if="withStems && !state.stems" class="batch__time">{{ $t("importers.batch.patience", { minutes: number(patience) }) }}</p>
      </v-card-text>

      <v-card-text v-else-if="step === 'work'" class="batch__body">
        <p class="batch__count">{{ $t("importers.batch.count", { number: number(position), total: number(splitting ? state.stems.total : state.total) }) }}</p>
        <v-progress-linear :model-value="percent" height="8" rounded color="primary"></v-progress-linear>
        <p class="batch__file">{{ state.current || $t("importers.batch.preparing") }}</p>
        <p class="batch__status">{{ state.stopping ? $t("importers.batch.stopping") : state.status }}</p>
        <p v-if="timeLeft">{{ $t("importers.batch.left", { time: timeLeft }) }}</p>
        <p v-if="state.waiting && (splitting || state.phase === 'importing')">{{ $t("importers.batch.waiting", { count: number(state.waiting) }, state.waiting) }}</p>
        <p v-if="withStems && state.phase === 'importing'">{{ $t("importers.batch.stemsNext") }}</p>
      </v-card-text>

      <v-card-text v-else class="batch__body">
        <v-alert v-if="state.error" type="error" density="compact">{{ $t("importers.batch.folderFailed", { error: errorText(state.error) }) }}</v-alert>
        <p class="batch__count">{{ $t("importers.batch.saved", { count: number(count("saved")), folder: folder.name }, count("saved")) }}</p>
        <p v-if="count('there')">{{ $t("importers.batch.wereThere", { count: number(count("there")) }, count("there")) }}</p>
        <p v-if="count('twin')">{{ $t("importers.batch.twins", { count: number(count("twin")) }, count("twin")) }}</p>
        <p v-if="state.stems?.done">{{ $t("importers.batch.split", { count: number(state.stems.done) }, state.stems.done) }}</p>
        <p v-if="state.withoutStems">{{ $t("importers.batch.withoutStems", { count: number(state.withoutStems) }, state.withoutStems) }}</p>
        <p v-if="notImported">{{ $t("importers.batch.goOn") }}</p>
        <p v-if="count('saved') && !folder.open">{{ $t("importers.batch.dropInGame") }}</p>
        <section v-for="group in groups" :key="group.title">
          <h3>{{ group.title }}</h3>
          <ul class="batch__list">
            <li v-for="(result, index) in group.results" :key="index">
              <strong>{{ result.song || result.source }}</strong>
              <span v-if="result.song">{{ result.source }}</span>
              <span v-for="note in result.notes" :key="note">{{ note }}</span>
              <span v-if="result.kind === 'failed'">{{ errorText(result.error, $t("importers.batch.nothing")) }}</span>
              <span v-else-if="result.error">{{ splitError(result.error) }}</span>
            </li>
          </ul>
        </section>
      </v-card-text>

      <v-card-actions>
        <v-spacer></v-spacer>
        <template v-if="step === 'setup'">
          <v-btn :disabled="busy" @click="close">{{ $t("common.close") }}</v-btn>
          <v-btn v-if="canSave && takers.length" color="primary" variant="flat" :loading="busy" :disabled="!(toDo || toSplit) || !folder" @click="start">
            <template v-if="toDo">{{ $t("importers.batch.start", { count: number(toDo) }, toDo) }}</template>
            <template v-else-if="toSplit">{{ $t("importers.batch.startStems", { count: number(toSplit) }, toSplit) }}</template>
            <template v-else>{{ $t("importers.title") }}</template>
          </v-btn>
        </template>
        <v-btn v-else-if="step === 'engine'" @click="cancelInstall">{{ $t("common.cancel") }}</v-btn>
        <template v-else-if="step === 'work'">
          <v-btn :disabled="state.stopping" @click="batch.stop()">{{ $t("importers.batch.stop") }}</v-btn>
          <template v-if="asked">
            <v-btn @click="batch.takeDefaults()">{{ $t("importers.batch.defaults") }}</v-btn>
            <v-btn
              v-for="(button, index) in asked.window.buttons"
              :key="index"
              :color="button.primary ? 'primary' : undefined"
              :variant="button.primary ? 'flat' : 'text'"
              :prepend-icon="button.icon || undefined"
              :disabled="button.disabled || asked.busy || button.click === null"
              @click="asked.use(button.click)"
            >{{ button.label || $t("common.next") }}</v-btn>
          </template>
        </template>
        <template v-else>
          <v-btn v-if="folder.open" @click="openFolder">{{ $t("importers.batch.openFolder") }}</v-btn>
          <v-btn color="primary" variant="flat" @click="close">{{ $t("common.close") }}</v-btn>
        </template>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { markRaw } from "vue";
import { currentLanguage, formatNumber } from "@/i18n";
import { errorText, resultError } from "@/i18n/errors";
import { EDITION } from "@/platform/edition";
import { getStemBridge } from "@/platform/electronShell";
import { canSaveToFolder, chooseSongFolder, lastSongFolder, whileAwake } from "@/platform/songFolder";
import { PATIENCE_MS, createBatch, newBatchState } from "@/importers/batch/batchImport";
import { ImportedSongs } from "@/importers/batch/importedSongs";
import { importerState, installedImports, loadImporters } from "@/importers/importerStore";
import { runImporter } from "@/importers/runImporter";
import { STEM_MODEL_BEST, STEM_MODEL_FAST } from "@/stemEngine/choice";
import { durationText } from "@/utils/durationText";
import { droppedFiles, openFilesDialog, openFolderDialog } from "@/utils/domHelpers";
import { bytesText, installAmountText, installText, splitErrorText, variantText } from "@/utils/stemEngineText";
import { fileKinds, importsThatTake, pickerFilter } from "@/importers/fileMatch";
import ImporterWindow from "@/components/Importers/ImporterWindow.vue";
import StemSplitOptions from "@/components/Importers/StemSplitOptions.vue";

/**
 * Seconds a song takes on this computer, for the import and for the stems of either model: measured by every batch, kept
 * for the next one's estimate. The stems have no typical time: a graphics card is twenty times as fast as a processor.
 */
const SPEED_KEY = "louditude-editor.batch-speed";
const TYPICAL_SPEED = { import: 6 };

function readSpeed() {
  try {
    return { ...TYPICAL_SPEED, ...JSON.parse(localStorage.getItem(SPEED_KEY)) };
  } catch (e) {
    return TYPICAL_SPEED;
  }
}

const QUALITIES = [
  { model: STEM_MODEL_BEST, title: "stems.bestQuality", hint: "stems.bestQualityHint" },
  { model: STEM_MODEL_FAST, title: "stems.fast", hint: "stems.fastHint" },
];

export default {
  components: { ImporterWindow, StemSplitOptions },
  props: {
    visible: { type: Boolean, default: false },
    /** Files dropped on the start page or the Import window. */
    initialFiles: { type: Array, default: () => [] },
    /** The import whose tile was pressed (installedImports); null: the files decide. */
    initialEntry: { type: Object, default: null },
  },
  /** `running`: a song is in the project store that is not the player's to see. */
  emits: ["close", "running"],
  data() {
    return {
      canSave: canSaveToFolder(),
      isDesktop: EDITION === "full",
      loaded: false,
      qualities: QUALITIES,
      patience: PATIENCE_MS / 60000,
      /** "setup" | "engine" (being installed) | "work" | "report" */
      step: "setup",
      busy: false,
      error: "",
      /** Files were picked, whether or not a song is among them. */
      looked: false,
      /** The import that opens the files. */
      entry: null,
      /** @type {Array<{ file: File, entry: object }>} */
      items: [],
      folder: null,
      /** Songs of the list that are in the folder already, and those of them that no batch has split. */
      there: 0,
      thereWithoutStems: 0,
      /** { split, guitars, moves } (StemSplitOptions.vue), null in a browser. */
      stems: null,
      model: STEM_MODEL_BEST,
      /** The stem engine's status (src/stemEngine/engine.js engineStatus), null until it is known. */
      engine: null,
      install: { label: "", step: "", done: 0, total: 1 },
      keepBroken: false,
      /** The importer's window with its options for all songs (runImporter's onWindow), null without. */
      options: null,
      optionsRun: null,
      speed: readSpeed(),
      state: newBatchState(),
      batch: null,
    };
  },
  computed: {
    title() {
      if (this.step === "setup") return this.entry?.batch || this.$t("importers.title");
      if (this.step === "engine") return this.$t("stems.titleInstalling");
      if (this.step === "report") return this.$t(this.stopped ? "importers.batch.stopped" : "importers.batch.finished");
      if (this.asked) return this.$t("importers.batch.unsure");
      if (this.splitting) return this.$t("stems.running");
      return this.$t(this.state.phase === "importing" ? "importers.batch.running" : "importers.batch.savingAnswered");
    },
    /** The imports that go through many files without a window of their own. */
    takers() {
      return importerState.items.length ? installedImports().filter((entry) => entry.batch) : [];
    },
    extensions() {
      return this.entry && fileKinds(this.entry);
    },
    toDo() {
      return this.items.length - this.there;
    },
    withStems() {
      return this.stems?.split === true && this.engine?.supported !== false;
    },
    toSplit() {
      return this.withStems ? this.toDo + this.thereWithoutStems : 0;
    },
    /** What the stems of a song take, 0 while no batch has measured it. */
    stemSeconds() {
      return this.speed[this.model] || 0;
    },
    splitting() {
      return this.state.phase === "splitting";
    },
    percent() {
      const { stems, results, total } = this.state;
      return (this.splitting ? (stems.over + stems.share) / stems.total : results.length / total) * 100;
    },
    stopped() {
      const { left, error, withoutStems, stems } = this.state;
      return left > 0 || error !== null || withoutStems > (stems?.failed.length ?? 0);
    },
    asked() {
      return this.state.question?.shown ?? null;
    },
    position() {
      if (this.splitting) return Math.min(this.state.stems.total, this.state.stems.over + 1);
      return Math.min(this.state.total, this.state.results.length + (this.state.phase === "importing" ? this.state.waiting : 0) + 1);
    },
    timeLeft() {
      const { phase, secondsPerSong, total, results, waiting, stopping, stems } = this.state;
      if (stopping) return "";
      if (this.splitting) return stems.secondsPerSong === null ? "" : this.duration((stems.total - stems.over - stems.share) * stems.secondsPerSong);
      if (secondsPerSong === null || phase === "asking") return "";
      return this.duration((phase === "importing" ? total - results.length - waiting : waiting) * secondsPerSong);
    },
    notImported() {
      return this.state.left + this.count("unanswered");
    },
    groups() {
      const group = (title, results) => ({ title: this.$t(`importers.batch.${title}`), results });
      const { results } = this.state;
      return [
        group("lookAt", results.filter(({ file, notes }) => file && notes.length)),
        group("noStems", this.state.stems?.failed ?? []),
        group("failed", results.filter(({ kind }) => kind === "failed")),
        group("broken", results.filter(({ kind }) => kind === "broken")),
        group("unanswered", results.filter(({ kind }) => kind === "unanswered")),
      ].filter(({ results: list }) => list.length);
    },
  },
  watch: {
    visible: {
      immediate: true,
      async handler(open) {
        if (!open) return;
        Object.assign(this, { step: "setup", busy: false, error: "", looked: false, items: [], there: 0, thereWithoutStems: 0, stems: null, keepBroken: false, speed: readSpeed(), state: newBatchState(), batch: null });
        if (!this.canSave) return;
        this.readEngine();
        try {
          if (!importerState.loaded) await loadImporters();
          this.entry = this.initialEntry && markRaw(this.initialEntry);
          const folder = await lastSongFolder();
          this.folder = folder && markRaw(folder);
        } catch (error) {
          this.error = errorText(error);
        }
        this.loaded = true;
        if (this.initialFiles.length) await this.take(this.initialFiles);
        // An empty folder was dropped.
        else if (!this.entry && this.takers.length) this.entry = markRaw(this.takers[0]);
      },
    },
    entry: {
      // The watcher above may have set it already.
      immediate: true,
      handler(entry) {
        if (entry) this.showOptions(entry);
      },
    },
  },
  beforeUnmount() {
    this.batch?.stop();
    this.optionsRun?.controller.abort();
  },
  methods: {
    errorText,
    number: (value) => formatNumber(value),
    duration: durationText,
    bytes: bytesText,
    variant: variantText,
    installLabel: installText,
    installAmount: installAmountText,
    splitError: splitErrorText,
    count(kind) {
      return this.state.results.filter((result) => result.kind === kind).length;
    },
    close() {
      if (this.step === "work" || this.step === "engine" || this.busy) return;
      this.$emit("close");
    },
    async pickFolder() {
      this.take(await openFolderDialog());
    },
    async pickFiles() {
      this.take(await openFilesDialog({ accept: pickerFilter(this.entry) }));
    },
    async onDrop(event) {
      if (this.step === "setup" && !this.busy && this.canSave) this.take(await droppedFiles(event.dataTransfer));
    },
    /** The songs among the picked files. Dropped without a tile: for the import that opens most of them. */
    async take(files) {
      if (!files.length || !this.takers.length) return;
      this.looked = true;
      // A folder can hold thousands of files, and some are opened to be known: a few at a time.
      const taken = [];
      while (taken.length < files.length) taken.push(...(await Promise.all(files.slice(taken.length, taken.length + 32).map((file) => importsThatTake(this.takers, file)))));
      const songs = (entry) => files.filter((_, index) => taken[index].some((taker) => taker.id === entry.id && taker.importer === entry.importer));
      if (!this.entry) this.entry = markRaw(this.takers.reduce((best, entry) => (songs(entry).length > songs(best).length ? entry : best)));
      this.items = songs(this.entry).map((file) => markRaw({ file, entry: this.entry }));
      await this.countThere();
    },
    /** The importer's own options: its first run, without a file (runImporter). */
    showOptions(entry) {
      this.optionsRun?.controller.abort();
      const controller = new AbortController();
      const result = this.runEntry(entry, {
        file: null,
        batch: { song: null },
        signal: controller.signal,
        onProgress: () => {},
        onWindow: (shown) => {
          this.options = shown && markRaw(shown);
        },
      }).catch((error) => {
        console.warn("[batch] the importer shows no options", error);
        return null;
      });
      this.optionsRun = markRaw({ controller, result });
    },
    /** Presses the window's button, which the settings do not show: Start stands for it. */
    async chosenOptions() {
      const button = this.options?.window.buttons.find((entry) => entry.primary && !entry.disabled);
      if (!button) return null;
      this.options.use(button.click);
      return this.optionsRun.result;
    },
    async readEngine() {
      const result = await getStemBridge()?.status();
      if (result?.ok) this.engine = result.status;
    },
    /** @returns {Promise<boolean>} false = cancelled */
    async installEngine() {
      const bridge = getStemBridge();
      this.install = { label: "Starting", step: "starting", done: 0, total: this.engine.downloadBytes || 1 };
      this.step = "engine";
      const unsubscribe = bridge.onInstallProgress((progress) => {
        this.install = progress;
      });
      try {
        const result = await bridge.install();
        if (result.cancelled) return false;
        if (!result.ok) throw resultError(result, this.$t("stems.unknownError"));
        this.engine = { ...this.engine, ...result.status };
        return true;
      } finally {
        unsubscribe();
        this.step = "setup";
      }
    },
    cancelInstall() {
      getStemBridge().cancelInstall();
    },
    async pickTarget() {
      this.error = "";
      try {
        const folder = await chooseSongFolder();
        if (!folder) return;
        this.folder = markRaw(folder);
        await this.countThere();
      } catch (error) {
        this.error = errorText(error);
      }
    },
    /** A browser may not look into the folder of the last time before the player allows it: Start asks. */
    async countThere() {
      this.there = 0;
      this.thereWithoutStems = 0;
      if (!this.folder || !this.items.length) return;
      try {
        const imported = await ImportedSongs.open(this.folder);
        const there = this.items.flatMap(({ file }) => imported.find({ file, song: 0 }) ?? []);
        this.there = there.length;
        this.thereWithoutStems = new Set(there.filter(({ file }) => !imported.hasStems(file)).map(({ file }) => file)).size;
      } catch (error) {
        console.info("[batch] the folder cannot be read yet", error);
      }
    },
    async start() {
      this.error = "";
      this.busy = true;
      try {
        if (!(await this.folder.allow())) return;
        if (this.withStems && !this.engine) await this.readEngine();
        const { withStems } = this;
        if (withStems && !this.engine?.ready && !(await this.installEngine())) return;
        const [{ buildSong }, splitter] = await Promise.all([import("@/importers/batch/buildSong"), withStems ? import("@/importers/batch/splitSong") : null]);
        // Last: the window with the options is gone after it.
        const options = await this.chosenOptions();
        this.state = newBatchState();
        this.batch = markRaw(createBatch({
          files: this.items,
          folder: this.folder,
          keepBroken: this.keepBroken,
          read: ({ file, entry, song }, run) => this.runEntry(entry, { ...run, file, batch: { song, options } }),
          build: buildSong,
          split: splitter && splitter.createSongSplitter({ model: this.model, guitars: this.stems.guitars, moves: { ...this.stems.moves } }),
          state: this.state,
        }));
        this.step = "work";
        this.$emit("running", true);
        await whileAwake(() => this.batch.run());
        this.rememberSpeed();
      } catch (error) {
        this.error = errorText(error);
      } finally {
        this.busy = false;
        this.$emit("running", false);
        if (this.step === "work") this.step = "report";
      }
    },
    runEntry(entry, { file, batch, signal, onProgress, onWindow }) {
      return runImporter({
        importer: entry.importer,
        importId: entry.id,
        file,
        language: currentLanguage(),
        edition: EDITION,
        batch,
        signal,
        onProgress,
        onWindow: (shown) => onWindow(shown && markRaw(shown)),
      });
    },
    rememberSpeed() {
      const { secondsPerSong, stems } = this.state;
      const speed = { ...this.speed, ...(secondsPerSong === null ? {} : { import: secondsPerSong }), ...(stems?.measured ? { [this.model]: stems.secondsPerSong } : {}) };
      try {
        localStorage.setItem(SPEED_KEY, JSON.stringify(speed));
      } catch (e) {
        // Storage blocked: the next estimate is the typical one.
      }
    },
    async openFolder() {
      try {
        await this.folder.open();
      } catch (error) {
        console.warn("[batch] the folder does not open", error);
      }
    },
  },
};
</script>

<style scoped>
.batch__body { display: flex; flex-direction: column; gap: 14px; }
.batch__row { display: flex; align-items: center; gap: 10px; padding-bottom: 14px; border-bottom: 1px solid var(--lt-line); }
.batch__what { flex: 1; min-width: 0; }
.batch h3 { font-size: 14px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: var(--lt-text-dim); }
.batch__path { overflow-wrap: anywhere; }
.batch__stems { display: flex; flex-direction: column; gap: 8px; }
.batch__stems:empty { display: none; }
.batch__quality { margin-left: 32px; }
.batch__quality p { font-size: 14px; color: var(--lt-text-dim); }
.batch__time, .batch__status { color: var(--lt-text-dim); }
.batch__count { font-size: 20px; font-weight: 700; }
.batch__file { overflow-wrap: anywhere; }
.batch__status { min-height: 1.5em; }
.batch__list { list-style: none; padding: 0; }
.batch__list li { display: flex; flex-direction: column; padding: 8px 0; border-top: 1px solid var(--lt-line); overflow-wrap: anywhere; }
.batch__list span { font-size: 14px; color: var(--lt-text-dim); }
@media (max-width: 600px) {
  .batch__row { flex-wrap: wrap; }
  .batch__what { flex-basis: 100%; }
}
</style>
