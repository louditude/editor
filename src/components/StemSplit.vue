<template>
  <v-dialog :model-value="dialogOpen" persistent max-width="620px">
    <v-card>
      <v-card-title>{{ dialogTitle }}</v-card-title>

      <v-card-text v-if="phase === 'setup'">
        <p>{{ $t("stems.setupDownload", { size: downloadText, variant: variantName }) }}</p>
        <p v-if="engineNote" class="mt-2 text-medium-emphasis">{{ engineNote }}</p>
      </v-card-text>

      <v-card-text v-else-if="phase === 'installing'">
        <p>{{ installLabel }}</p>
        <v-progress-linear class="mt-3" :model-value="installPercent" height="8" rounded color="primary"></v-progress-linear>
        <p class="mt-2 text-medium-emphasis">{{ installAmountText }}</p>
      </v-card-text>

      <v-card-text v-else-if="phase === 'probing'">
        <p>{{ $t("stems.probeIntro") }}</p>
        <v-progress-linear class="mt-3" indeterminate height="8" rounded color="primary"></v-progress-linear>
        <p class="mt-2 text-medium-emphasis">{{ probeStepText }}</p>
      </v-card-text>

      <v-card-text v-else-if="phase === 'choosing'">
        <v-radio-group v-model="chosenModel" hide-details>
          <v-radio :value="MODEL_BEST">
            <template #label>
              <div>
                <div><strong>{{ $t("stems.bestQuality") }}</strong> · {{ $t("stems.etaOnThisComputer", { eta: etaFor(MODEL_BEST) }) }}</div>
                <div class="text-medium-emphasis">
                  {{ $t("stems.bestQualityHint") }}
                </div>
              </div>
            </template>
          </v-radio>
          <v-radio :value="MODEL_FAST" class="mt-3">
            <template #label>
              <div>
                <div><strong>{{ $t("stems.fast") }}</strong> · {{ etaFor(MODEL_FAST) }}</div>
                <div class="text-medium-emphasis">
                  {{ $t("stems.fastHint") }}
                </div>
              </div>
            </template>
          </v-radio>
        </v-radio-group>
        <div class="mt-4 d-flex align-center flex-wrap">
          <span class="mr-2">{{ $t("stems.previewLabel", { seconds: previewSeconds }) }}</span>
          <v-btn size="small" variant="tonal" class="mr-2" :prepend-icon="playing === MODEL_BEST ? 'mdi-stop' : 'mdi-play'" @click="togglePreview(MODEL_BEST)">{{ $t("stems.previewBest") }}</v-btn>
          <v-btn size="small" variant="tonal" :prepend-icon="playing === MODEL_FAST ? 'mdi-stop' : 'mdi-play'" @click="togglePreview(MODEL_FAST)">{{ $t("stems.previewFast") }}</v-btn>
        </div>
        <p class="mt-4 text-medium-emphasis">{{ $t("stems.editorWaits") }}</p>
      </v-card-text>

      <v-card-text v-else-if="phase === 'error'">
        <template v-if="lowMemory">
          <p>{{ $t("stems.lowMemory") }}</p>
          <p class="mt-2">{{ $t("stems.lowMemoryAdvice") }}</p>
          <p class="mt-2 text-caption text-medium-emphasis">{{ error }}</p>
        </template>
        <p v-else>{{ error }}</p>
        <p class="mt-2 text-medium-emphasis">{{ mode === "notes" || inPlace ? $t("stems.notesSplit.keepsTrack", { track: noteTrackName }) : $t("stems.keepsFullMix") }}</p>
      </v-card-text>

      <v-card-actions>
        <v-spacer></v-spacer>
        <template v-if="phase === 'setup'">
          <v-btn @click="finish">{{ $t("common.cancel") }}</v-btn>
          <v-btn color="primary" variant="flat" @click="installEngine">{{ $t("stems.download") }}</v-btn>
        </template>
        <template v-else-if="phase === 'installing'">
          <v-btn @click="cancelInstall">{{ $t("common.cancel") }}</v-btn>
        </template>
        <template v-else-if="phase === 'probing'">
          <v-btn @click="cancelJob">{{ $t("common.cancel") }}</v-btn>
        </template>
        <template v-else-if="phase === 'choosing'">
          <v-btn @click="cancelJob">{{ $t("common.cancel") }}</v-btn>
          <v-btn color="primary" variant="flat" @click="runSeparation(chosenModel)">{{ $t("stems.start") }}</v-btn>
        </template>
        <template v-else-if="phase === 'error'">
          <template v-if="canRetry">
            <v-btn @click="finish">{{ $t("common.close") }}</v-btn>
            <v-btn color="primary" variant="flat" prepend-icon="mdi-refresh" @click="retry">{{ $t("common.retry") }}</v-btn>
          </template>
          <v-btn v-else color="primary" variant="flat" @click="finish">{{ $t("common.close") }}</v-btn>
        </template>
      </v-card-actions>
    </v-card>
  </v-dialog>

  <!-- While the split runs the editor is locked (owner, 2026-10-29): a full-screen modal, only Stop. -->
  <v-dialog
    :model-value="phase === 'running'"
    persistent
    fullscreen
    :scrim="false"
    transition="fade-transition"
    content-class="stem-split-run-dialog"
  >
    <div class="stem-split-run">
      <div class="stem-split-run__inner">
        <div class="lt-caption">{{ runningTitle }}</div>
        <div class="stem-split-run__title">{{ songTitle }}</div>
        <div class="stem-split-run__stage"><TabularText :text="runningText" /></div>
        <div class="stem-split-run__bar">
          <div class="stem-split-run__fill" :style="{ width: `${runPercent}%` }"></div>
        </div>
        <p class="stem-split-run__hint">{{ mode === "notes" || inPlace ? $t("stems.notesSplit.runningHint", { track: noteTrackName }) : $t("stems.runningHint") }}</p>
        <v-btn variant="outlined" prepend-icon="mdi-stop" @click="cancelJob">{{ guitarStage ? $t("stems.stopGuitarSplit") : $t("stems.stopSplitting") }}</v-btn>
      </div>
    </div>
  </v-dialog>

  <v-snackbar v-model="snackbar" :timeout="6000">{{ snackbarText }}</v-snackbar>
</template>

<script>
import { markRaw, toRaw } from "vue";
import { projectStore } from "@/store/project";
import { getStemBridge } from "@/platform/electronShell";
import { applyStemsToProject } from "@/services/StemApplyService";
import { applyPartSplit, applyTrackStems, remainderTrackName } from "@/services/AudioTrackEditService";
import { refreshLinkedLoudnessCurves } from "@/services/PresetLoudnessService";
import { STEM_MODEL_BEST, STEM_MODEL_FAST, autoStemModel } from "@/stemEngine/choice";
import { guitarTrackBudget } from "@/constants/stemAudio";
import { guitarPartsForSplit } from "@/stemEngine/guitarParts";
import { beatsKey, songGuitars } from "@/services/songChecklist";
import TabularText from "@/components/TabularText.vue";
import { errorText } from "@/i18n/errors";
import { formatNumber } from "@/i18n";

// torch ("not enough memory", "CUDA out of memory"), ffmpeg ("Cannot allocate memory"), Python (MemoryError)
// and Windows' silent crash (0xC0000005, exit code 3221225477): seen with ~6 GB of memory free.
const LOW_MEMORY_ERROR = /memory|allocat|0xC0000005|3221225477|-1073741819/i;

/** "mp3" / "ogg" / "wav" of a track's file (its name, else its type): the job's input file name. */
function audioExtension(file) {
  const fromName = /\.([a-z0-9]{2,5})$/i.exec(file?.name || "")?.[1];
  if (fromName) return fromName.toLowerCase();
  if (/ogg/.test(file?.type || "")) return "ogg";
  if (/wav/.test(file?.type || "")) return "wav";
  return "mp3";
}

/** Engine package sets (src/stemEngine/engine.js VARIANTS) -> stemEngine.variants.* */
const VARIANT_KEYS = { "win-x64-cuda": "nvidiaGpu", "win-x64-cpu": "cpu", "linux-x64-cuda": "nvidiaGpu", "linux-x64-cpu": "cpu", "mac-arm64": "appleSilicon", "mac-x64": "intelMac" };

/** Install steps with a label (stemEngine.install.*; `step` of engine.js installEngine's progress). */
const INSTALL_STEPS = ["starting", "installer", "python", "engine", "verify", "bestModel", "fastModel", "ready"];

/**
 * Stem split of the current project's mix (Full edition): engine setup on first use, speed probe,
 * model choice when the best quality would take long, then the split in the background. The
 * stems replace the "Full song" track when they are ready (src/services/StemApplyService.js).
 * See docs/architecture/stem-engine.md.
 */
export default {
  components: { TabularText },
  data() {
    return {
      MODEL_BEST: STEM_MODEL_BEST,
      MODEL_FAST: STEM_MODEL_FAST,
      /** idle | setup | installing | probing | choosing | running | error */
      phase: "idle",
      /** "stems": a song's mix into six stems (+ guitars); "notes": Split by notes, one track by its parts' notes. */
      mode: "stems",
      /** Split by notes: { trackName, parts: [{ index, name, notes }], partInstruments, maxTracks } (startNoteSplit). */
      noteSplit: null,
      /** A stem split of one track of several: the stems take that track's place (AudioTrackEditService.applyTrackStems). */
      inPlace: false,
      /** The split track's name (song data), for a split by notes or a stem split in place. */
      trackName: "",
      engine: null,
      install: { label: "", step: "", done: 0, total: 1 },
      mixFile: null,
      songKey: "",
      title: "",
      jobId: null,
      /** Bumped by every start / cancel / finish: a step of an older run that resumes after it stops. */
      run: 0,
      probe: null,
      probeStep: null,
      previewUrls: {},
      playing: null,
      audio: null,
      chosenModel: STEM_MODEL_BEST,
      runModel: null,
      runStartedAt: 0,
      runProgress: { done: 0, total: 0 },
      runStage: "",
      splitGuitars: false,
      /** Stems the song does not have (src/stemEngine/stemMoves.js). */
      stemMoves: {},
      /** "Split again": the mix is the kept one (projectStore.getSplitSource()), the stems replace every track. */
      again: false,
      /** The bars when the guitar split read the notes (src/services/songChecklist.js beatsKey). */
      guitarBeatsKey: "",
      /** The guitar split of a finished stem split is running; a Cancel then stops only it. */
      guitarStage: false,
      guitarsStopped: false,
      now: Date.now(),
      clock: null,
      /** The failure in the editor's language. */
      error: "",
      /** Its English text (the engine's own words): what the out-of-memory check reads. */
      errorRaw: "",
      snackbar: false,
      snackbarText: "",
      unsubscribe: [],
    };
  },
  computed: {
    dialogOpen() {
      return ["setup", "installing", "probing", "choosing", "error"].includes(this.phase);
    },
    dialogTitle() {
      if (this.phase === "installing") return this.$t("stems.titleInstalling");
      if (this.phase === "probing") return this.$t("stems.titleProbing");
      if (this.phase === "error") return this.mode === "notes" ? this.$t("stems.notesSplit.titleFailed") : this.$t("stems.titleFailed");
      return this.mode === "notes" ? this.$t("stems.notesSplit.title") : this.$t("stems.title");
    },
    /** The track a split by notes splits (its name is song data: shown as it is). */
    noteTrackName() {
      return this.trackName || this.$t("splitStems.thisTrack");
    },
    runningTitle() {
      if (this.mode === "notes") return this.$t("stems.notesSplit.running", { track: this.noteTrackName });
      return this.inPlace ? this.$t("stems.runningTrack", { track: this.noteTrackName }) : this.$t("stems.running");
    },
    /** The song's title, or "this song". */
    songTitle() {
      return this.title || this.$t("stems.thisSong");
    },
    variantName() {
      return this.variantLabel(this.engine?.variant, this.engine?.variantLabel);
    },
    /** A note about the GPU (too old, old driver) from the engine, coded (src/stemEngine/engine.js pickVariant). */
    engineNote() {
      if (!this.engine?.note) return "";
      return errorText({ code: this.engine.noteCode, params: this.engine.noteParams, error: this.engine.note });
    },
    downloadText() {
      return this.bytesText(this.engine?.downloadBytes);
    },
    installPercent() {
      return Math.round((this.install.done / Math.max(this.install.total, 1)) * 100);
    },
    installLabel() {
      const { step, params, label } = this.install;
      if (!INSTALL_STEPS.includes(step)) return label;
      return this.$t(`stemEngine.install.${step}`, { variant: this.variantLabel(params?.variant, "") });
    },
    installAmountText() {
      return this.$t("stems.installAmount", { done: this.bytesText(this.install.done), total: this.bytesText(this.install.total) });
    },
    probeStepText() {
      if (!this.probeStep) return this.$t("stems.startingEngine");
      return this.$t("stems.probeStep", { step: this.probeStep.step, steps: this.probeStep.steps });
    },
    previewSeconds() {
      return Math.round(this.probe?.excerpt?.seconds || 13);
    },
    runPercent() {
      const { done, total } = this.runProgress;
      return total ? Math.round((done / total) * 100) : 0;
    },
    runningText() {
      if (this.runStage === "queued") return this.$t("stems.queued");
      if (this.runStage === "write") return this.mode === "notes" ? this.$t("stems.notesSplit.saving") : this.$t("stems.saving");
      if (this.mode === "notes") return this.$t("stems.notesSplit.progress", { percent: this.runPercent });
      if (this.runStage === "guitars") return this.$t("stems.splittingGuitars", { percent: this.runPercent });
      return this.$t("stems.progress", { percent: this.runPercent, remaining: this.durationText(this.remainingSeconds) });
    },
    remainingSeconds() {
      this.now;
      const estimate = this.probe?.models?.[this.runModel]?.estimateSeconds ?? 0;
      const elapsed = (Date.now() - this.runStartedAt) / 1000;
      const { done, total } = this.runProgress;
      // Measured pace once a quarter is done; the probe's estimate before that.
      if (total && done / total >= 0.25) return (elapsed / done) * (total - done);
      return Math.max(estimate - elapsed, 0);
    },
    /** The failure reads like a lack of memory (RAM or video memory): the dialog says so. */
    lowMemory() {
      return LOW_MEMORY_ERROR.test(this.errorRaw);
    },
    /** A failed split can run again on the same mix while it is still in the project. */
    canRetry() {
      return this.mixInProject && Boolean(this.engine?.supported);
    },
    /** Still in this project (not deleted, no other project opened); a split again: still the song's kept mix. */
    mixInProject() {
      if (!this.mixFile) return false;
      if (this.again) return projectStore.getSplitSource()?.file === this.mixFile;
      return projectStore.getAudios().some((audio) => audio.file === this.mixFile);
    },
  },
  watch: {
    mixInProject(present) {
      if (!present && this.jobId && ["probing", "choosing", "running"].includes(this.phase)) {
        this.cancelJob();
      }
    },
  },
  beforeUnmount() {
    this.unsubscribe.forEach((off) => off());
    this.stopPreview();
    if (this.clock) clearInterval(this.clock);
  },
  methods: {
    /** True while a split of the open project is still running. */
    isBusy() {
      return ["probing", "choosing", "running"].includes(this.phase);
    },
    /** For confirmations: what is running and how long it still needs. */
    busyText() {
      if (this.phase === "running") {
        return this.$t("stems.busyRunning", { title: this.songTitle, remaining: this.durationText(this.remainingSeconds) });
      }
      return this.$t("stems.busySetup", { title: this.songTitle });
    },
    etaFor(model) {
      return this.durationText(this.probe?.models?.[model]?.estimateSeconds);
    },
    /**
     * "about 2 h 30 min", "about 15 min", "under a minute" in the editor's language. src/stemEngine/choice.js
     * formatDuration is the English copy for Node, which has no translator.
     */
    durationText(seconds) {
      if (!Number.isFinite(seconds) || seconds < 60) return this.$t("stems.duration.underMinute");
      const minutes = Math.round(seconds / 60);
      if (minutes < 60) return this.$t("stems.duration.minutes", { minutes });
      const hours = Math.floor(minutes / 60);
      const rest = minutes % 60;
      return rest ? this.$t("stems.duration.hoursMinutes", { hours, minutes: rest }) : this.$t("stems.duration.hours", { hours });
    },
    /** "3,6 GB", "750 MB" (choice.js formatBytes, with the language's decimal separator). */
    bytesText(bytes) {
      if (!Number.isFinite(bytes) || bytes <= 0) return this.$t("stems.megabytes", { value: formatNumber(0) });
      if (bytes >= 1e9) return this.$t("stems.gigabytes", { value: formatNumber(bytes / 1e9, 1) });
      return this.$t("stems.megabytes", { value: formatNumber(Math.max(1, Math.round(bytes / 1e6))) });
    },
    /** "NVIDIA GPU acceleration", "CPU" ... for an engine package set; `fallback` for one without a label. */
    variantLabel(variant, fallback) {
      const key = VARIANT_KEYS[variant];
      return key ? this.$t(`stemEngine.variants.${key}`) : fallback || "";
    },
    /**
     * @param {{ mixFile: File, songKey: string, title: string, splitGuitars?: boolean, stemMoves?: Record<string, string>,
     *   again?: boolean, inPlace?: boolean, trackName?: string }} params
     *   splitGuitars: after the stems, split the guitar stem by the project's guitar parts
     *   stemMoves: stems the song does not have -> the stem that takes their sound
     *   again: the mix is the one an earlier split kept; the new stems replace every audio track
     *   inPlace: `mixFile` is one track of several; the stems take its place and only its parts change (no guitar split)
     */
    async start({ mixFile, songKey, title, splitGuitars = false, stemMoves = {}, again = false, inPlace = false, trackName = "" }) {
      const bridge = getStemBridge();
      if (!bridge || !(mixFile instanceof Blob)) return;
      if (this.isBusy()) {
        // A new split replaces the running one entirely, the guitar stage included.
        this.guitarStage = false;
        await this.cancelJob();
      }
      const run = ++this.run;
      this.mode = "stems";
      this.noteSplit = null;
      this.mixFile = mixFile;
      this.again = Boolean(again);
      this.inPlace = Boolean(inPlace) && !this.again;
      this.trackName = trackName || "";
      this.songKey = songKey || "song";
      // Empty: shown as "this song" in the current language (songTitle).
      this.title = title || "";
      this.stemMoves = stemMoves;
      // No Guitar stem, nothing to split by part; a track of several is split into stems only.
      this.splitGuitars = Boolean(splitGuitars) && !stemMoves.guitar && !this.inPlace;
      this.error = "";
      this.errorRaw = "";
      this.listen(bridge);

      const status = await bridge.status();
      if (run !== this.run) return;
      if (!status.ok) return this.fail(status);
      this.engine = status.status;
      if (!this.engine.supported) return this.fail({ code: this.engine.noteCode, params: this.engine.noteParams, error: this.engine.note });
      if (!this.engine.ready) {
        this.phase = "setup";
        return;
      }
      await this.openJob();
    },
    /**
     * Split by notes (owner 2026-11-12): one audio track of the song -> one track per picked part, from the parts'
     * notes (`stems:split-parts`, the guitar split's model on any track). Engine setup on first use like a stem
     * split; no probe and no model choice. The new tracks replace the track (AudioTrackEditService.applyPartSplit).
     *
     * @param {{ file: File, songKey: string, title: string, trackName: string,
     *   parts: { index: number, name: string, notes: object[] }[], maxTracks: number }} params
     *   parts: partsForSplit() entries of the picked parts; maxTracks: the room for new tracks in the song
     */
    async startNoteSplit({ file, songKey, title, trackName, parts, maxTracks }) {
      const bridge = getStemBridge();
      if (!bridge || !(file instanceof Blob) || !Array.isArray(parts) || parts.length < 2) return;
      if (this.isBusy()) {
        this.guitarStage = false;
        await this.cancelJob();
      }
      const run = ++this.run;
      this.mode = "notes";
      this.mixFile = file;
      this.again = false;
      this.inPlace = false;
      this.trackName = trackName || "";
      this.songKey = songKey || "song";
      this.title = title || "";
      this.splitGuitars = false;
      this.guitarStage = false;
      this.guitarsStopped = false;
      this.stemMoves = {};
      // The parts themselves, not their indices: a part deleted during the split must not get another's tracks.
      const instruments = projectStore.getInstruments();
      // markRaw: the notes go to the main process as they are, and the parts are compared by identity.
      this.noteSplit = markRaw({
        trackName: trackName || "",
        parts: parts.map(({ index, name, notes }) => ({ index, name, notes: notes.map((note) => ({ ...toRaw(note) })) })),
        partInstruments: parts.map((part) => toRaw(instruments[part.index])),
        maxTracks: Math.max(2, Number(maxTracks) || 2),
        beatsKey: beatsKey(projectStore.getBeats()),
      });
      this.error = "";
      this.errorRaw = "";
      this.listen(bridge);

      const status = await bridge.status();
      if (run !== this.run) return;
      if (!status.ok) return this.fail(status);
      this.engine = status.status;
      if (!this.engine.supported) return this.fail({ code: this.engine.noteCode, params: this.engine.noteParams, error: this.engine.note });
      if (!this.engine.ready) {
        this.phase = "setup";
        return;
      }
      await this.openJob();
    },
    listen(bridge) {
      if (this.unsubscribe.length) return;
      this.unsubscribe.push(
        bridge.onInstallProgress((progress) => {
          this.install = progress;
        }),
        bridge.onJobEvent((event) => this.onJobEvent(event))
      );
    },
    onJobEvent(event) {
      if (event.jobId !== this.jobId) return;
      if (event.event === "stage" && event.stage === "probe") this.probeStep = event;
      else if (event.event === "progress") this.runProgress = { done: event.done, total: event.total };
      else if (event.event === "stage") this.runStage = event.stage;
      else if (event.event === "fallback") console.warn("[stems] GPU failed, running on the CPU:", event.reason);
      else if (event.event === "model-failed") console.warn(`[stems] ${event.model} failed in the probe, the fast model is used:`, event.reason);
    },
    async installEngine() {
      const bridge = getStemBridge();
      this.phase = "installing";
      this.install = { label: "Starting", step: "starting", done: 0, total: this.engine?.downloadBytes || 1 };
      const run = this.run;
      const result = await bridge.install();
      if (run !== this.run) return;
      if (result.cancelled) return this.finish();
      if (!result.ok) return this.fail(result);
      this.engine = { ...this.engine, ...result.status };
      if (!this.mixInProject) return this.finish();
      await this.openJob();
    },
    async cancelInstall() {
      await getStemBridge()?.cancelInstall();
    },
    async openJob() {
      const bridge = getStemBridge();
      const run = this.run;
      this.phase = "probing";
      this.probeStep = null;
      // FFmpeg reads the file whatever its name says; the extension only keeps a track's Ogg or WAV recognisable.
      const extension = audioExtension(this.mixFile);
      const opened = await bridge.openJob(await this.mixFile.arrayBuffer(), extension);
      if (run !== this.run) {
        // Cancelled (or another split started) while the mix was being handed over.
        if (opened.ok) bridge.closeJob(opened.jobId);
        return;
      }
      if (!opened.ok) return this.fail(opened);
      this.jobId = opened.jobId;
      if (this.mode === "notes") return this.runNoteSplit();
      const result = await bridge.probe(this.jobId);
      if (result.cancelled || run !== this.run || !this.jobId) return;
      if (!result.ok) return this.fail(result);
      this.probe = result.probe;
      this.makePreviews(result.previews || {});
      const model = autoStemModel(this.probe, this.engine?.autoLimitSeconds ?? undefined);
      if (model) {
        await this.runSeparation(model);
      } else {
        this.chosenModel = STEM_MODEL_BEST;
        this.phase = "choosing";
      }
    },
    makePreviews(previews) {
      this.revokePreviews();
      for (const [model, bytes] of Object.entries(previews)) {
        this.previewUrls[model] = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
      }
    },
    revokePreviews() {
      this.stopPreview();
      Object.values(this.previewUrls).forEach((url) => URL.revokeObjectURL(url));
      this.previewUrls = {};
    },
    togglePreview(model) {
      const wasPlaying = this.playing === model;
      this.stopPreview();
      if (wasPlaying || !this.previewUrls[model]) return;
      this.audio = new Audio(this.previewUrls[model]);
      this.audio.onended = () => {
        this.playing = null;
      };
      this.audio.play();
      this.playing = model;
    },
    stopPreview() {
      if (this.audio) {
        this.audio.pause();
        this.audio = null;
      }
      this.playing = null;
    },
    async runSeparation(model) {
      const bridge = getStemBridge();
      this.stopPreview();
      this.runModel = model;
      this.runProgress = { done: 0, total: 0 };
      this.runStage = "";
      this.runStartedAt = Date.now();
      this.phase = "running";
      this.clock = setInterval(() => {
        this.now = Date.now();
      }, 1000);
      const jobId = this.jobId;
      // A plain copy: IPC cannot clone Vue's reactive proxy.
      const stemMoves = { ...this.stemMoves };
      const result = await bridge.separate(jobId, model, stemMoves);
      clearInterval(this.clock);
      this.clock = null;
      if (jobId !== this.jobId) return;
      if (result.cancelled) return this.finish();
      if (!result.ok) return this.fail(result);
      let guitars = null;
      let guitarNote = "";
      if (this.splitGuitars) {
        this.guitarStage = true;
        this.guitarsStopped = false;
        const outcome = await this.runGuitarSplit(jobId);
        this.guitarStage = false;
        // Cancelled as a whole (cancelJob already finished it; a new split may be running now).
        if (jobId !== this.jobId) return;
        if (outcome === "cancelled") {
          // Stopped during the guitar stage: the six stems are done, keep them (cancelJob).
          if (!this.guitarsStopped) return this.finish();
          guitarNote = this.$t("stems.guitarNotes.stopped");
        } else {
          guitars = outcome.guitars;
          guitarNote = outcome.note;
        }
      }
      if (this.inPlace) return this.applyInPlace(result, stemMoves);
      let applied = false;
      try {
        applied = applyStemsToProject({ stems: result.stems, mixFile: this.mixFile, songKey: this.songKey, guitars, stemMoves, replaceAll: this.again });
      } catch (e) {
        return this.fail(e instanceof Error ? e : String(e));
      }
      if (applied) {
        // The mix stays in memory until the song is closed: a sync change after a guitar split offers to split
        // again (the song checklist, game ADR 0084). The song is now a split one, also when split from its lane.
        projectStore.setSplitSource({
          file: this.mixFile,
          songKey: this.songKey,
          beatsKey: guitars ? this.guitarBeatsKey : "",
          splitGuitars: Boolean(guitars),
          stemMoves: { ...stemMoves },
        });
        projectStore.setSongKind("split");
      }
      // Two sentences: what happened, then what became of the guitars (if they were split).
      const done = applied ? this.$t("stems.added", { title: this.songTitle }) : this.$t("stems.dropped", { title: this.songTitle });
      this.notify(applied && guitarNote ? `${done} ${guitarNote}` : done);
      // Each part's loudness curve came from the mix; rebuild it from the part's own stems.
      if (applied) refreshLinkedLoudnessCurves();
      if (result.manifest?.fallbackReason) console.warn("[stems] split ran on the CPU:", result.manifest.fallbackReason);
      this.finish();
    },
    /** The stems of one track of several take its place (AudioTrackEditService.applyTrackStems). */
    applyInPlace(result, stemMoves) {
      let names = null;
      try {
        names = applyTrackStems({ sourceFile: this.mixFile, stems: result.stems, stemMoves, songKey: this.songKey });
      } catch (e) {
        return this.fail(e instanceof Error ? e : String(e));
      }
      // Track names are song data (English, like the stems'): shown as they are.
      this.notify(names
        ? this.$t("stems.notesSplit.added", { track: this.noteTrackName, names: names.join(", ") })
        : this.$t("stems.notesSplit.dropped", { track: this.noteTrackName }));
      // The parts over the track measured their loudness curves on it: measure them on their stems.
      if (names) refreshLinkedLoudnessCurves();
      if (result.manifest?.fallbackReason) console.warn("[stems] split ran on the CPU:", result.manifest.fallbackReason);
      this.finish();
    },
    /**
     * Second stage: the guitar stem -> one track per guitar part. A failure keeps one Guitar
     * stem (the six stems still apply). Resolves "cancelled" or { guitars, note }.
     */
    async runGuitarSplit(jobId) {
      const parts = guitarPartsForSplit(projectStore.getInstruments());
      // The parts themselves, not their indices: a part deleted during the split must not hand its
      // tracks to the part that took its place.
      const partInstruments = parts.map((part) => projectStore.getInstruments()[part.index]);
      // A split again replaces every track: the budget is that of a song with only its mix.
      const budget = guitarTrackBudget(this.again ? 1 : projectStore.getAudioCount());
      this.guitarBeatsKey = beatsKey(projectStore.getBeats());
      if (parts.length < 2) return { guitars: null, note: this.$t("stems.guitarNotes.fewParts") };
      if (budget < 2) return { guitars: null, note: this.$t("stems.guitarNotes.noRoom") };
      this.runStage = "guitars";
      this.runProgress = { done: 0, total: 0 };
      const result = await getStemBridge().splitGuitars(jobId, parts.map(({ name, notes }) => ({ name, notes })), budget);
      if (result.cancelled) return "cancelled";
      if (!result.ok) {
        console.warn("[stems] guitar split failed:", result.error);
        return { guitars: null, note: this.$t("stems.guitarNotes.failed", { error: errorText(result) }) };
      }
      // Track names are saved into the song ("Guitar other" too, src/services/StemApplyService.js): English.
      const names = result.tracks.map((track) => track.name).concat(result.guitarOther ? ["Guitar other"] : []);
      return {
        guitars: {
          tracks: result.tracks.map((track) => ({ name: track.name, data: track.bytes })),
          partTracks: result.manifest.partTracks,
          guitarParts: partInstruments.map((instrument) => projectStore.getInstruments().indexOf(instrument)),
          guitarOther: result.guitarOther,
          other: result.other,
        },
        note: this.$t("stems.guitarNotes.tracks", { names: names.join(", ") }, names.length),
      };
    },
    /** Split by notes, once the job holds the track: the sidecar, then the new tracks replace the track. */
    async runNoteSplit() {
      const bridge = getStemBridge();
      const jobId = this.jobId;
      const { parts, partInstruments, maxTracks, trackName } = this.noteSplit;
      this.runModel = null;
      this.runProgress = { done: 0, total: 0 };
      this.runStage = "";
      this.runStartedAt = Date.now();
      this.phase = "running";
      let result;
      try {
        // Plain copies: IPC cannot clone Vue's reactive proxies ("An object could not be cloned").
        const payload = parts.map(({ name, notes }) => ({ name: String(name), notes: notes.map((note) => ({ ...toRaw(note) })) }));
        result = await bridge.splitParts(jobId, payload, maxTracks);
      } catch (e) {
        // Never leave the editor behind the locked run screen.
        if (jobId === this.jobId) this.fail(e instanceof Error ? e : String(e));
        return;
      }
      if (jobId !== this.jobId) return;
      if (result.cancelled) return this.finish();
      if (!result.ok) return this.fail(result);
      let applied = false;
      // The song's Guitar track (not another one the author splits): read before the parts move to the new tracks.
      const guitars = songGuitars(projectStore.getInstruments(), projectStore.getAudios());
      const isSongGuitar = Boolean(guitars?.shared) && projectStore.getAudios()[guitars.track].file === this.mixFile;
      try {
        applied = applyPartSplit({
          sourceFile: this.mixFile,
          tracks: (result.tracks || []).map((track) => ({ name: track.name, data: track.bytes })),
          remainder: result.remainder || null,
          partInstruments,
          partTracks: result.manifest?.partTracks || [],
          songKey: this.songKey,
        });
      } catch (e) {
        return this.fail(e instanceof Error ? e : String(e));
      }
      // Track names are song data (English, like the stems'): shown as they are.
      const names = (result.tracks || []).map((track) => track.name).concat(result.remainder ? [remainderTrackName(trackName)] : []);
      const track = trackName || this.$t("splitStems.thisTrack");
      this.notify(applied
        ? this.$t("stems.notesSplit.added", { track, names: names.join(", ") })
        : this.$t("stems.notesSplit.dropped", { track }));
      // The guitar tracks now follow the notes: a sync change after this offers "Split again" from the kept mix.
      const source = projectStore.getSplitSource();
      if (applied && isSongGuitar && source) {
        projectStore.setSplitSource({ ...source, splitGuitars: true, beatsKey: this.noteSplit.beatsKey });
      }
      // The parts' loudness curves were measured on the old track: measure them on their new tracks.
      if (applied) refreshLinkedLoudnessCurves();
      this.finish();
    },
    async cancelJob() {
      const bridge = getStemBridge();
      if (this.guitarStage && this.jobId && bridge) {
        // Only the guitar split stops; runSeparation applies the six stems it already has.
        this.guitarsStopped = true;
        await bridge.cancel(this.jobId);
        return;
      }
      const jobId = this.jobId;
      this.jobId = null;
      if (jobId && bridge) {
        await bridge.cancel(jobId);
        await bridge.closeJob(jobId);
      }
      this.finish();
    },
    /** "Try again" in the error dialog: the same mix, title, guitar choice and moves from the start. */
    retry() {
      if (this.mode === "notes" && this.noteSplit) {
        const { trackName, parts, partInstruments, maxTracks } = this.noteSplit;
        // Parts deleted since are left out; with fewer than two left there is nothing to split.
        const instruments = projectStore.getInstruments();
        const kept = parts
          .map((part, i) => ({ ...part, index: instruments.indexOf(partInstruments[i]) }))
          .filter((part) => part.index >= 0);
        if (kept.length < 2) return this.finish();
        return this.startNoteSplit({ file: this.mixFile, songKey: this.songKey, title: this.title, trackName, parts: kept, maxTracks });
      }
      const { mixFile, songKey, title, splitGuitars, stemMoves, again, inPlace, trackName } = this;
      // Not busy in the error phase, so start() keeps these and moves on to setup or probing.
      this.start({ mixFile, songKey, title, splitGuitars, stemMoves, again, inPlace, trackName });
    },
    /** @param {Error|{ code?: string, params?: object, error?: string }|string} source  a failure, coded or not */
    fail(source) {
      this.run++;
      this.error = errorText(source, this.$t("stems.unknownError"));
      this.errorRaw = typeof source === "string" ? source : (source instanceof Error ? source.message : source?.error) || "";
      this.phase = "error";
      if (this.jobId) {
        getStemBridge()?.closeJob(this.jobId);
        this.jobId = null;
      }
      this.revokePreviews();
    },
    finish() {
      this.run++;
      if (this.jobId) {
        getStemBridge()?.closeJob(this.jobId);
        this.jobId = null;
      }
      if (this.clock) {
        clearInterval(this.clock);
        this.clock = null;
      }
      this.revokePreviews();
      this.probe = null;
      this.mixFile = null;
      this.again = false;
      this.mode = "stems";
      this.noteSplit = null;
      this.phase = "idle";
    },
    notify(text) {
      this.snackbarText = text;
      this.snackbar = true;
    },
  },
};
</script>

<style scoped>
.stem-split-run {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100%;
  padding: 48px 24px;
  /* The editor stays visible behind, dimmed and blurred: it is locked, not gone. */
  background: rgba(14, 11, 10, 0.82);
  backdrop-filter: blur(14px);
}
.stem-split-run__inner {
  width: min(560px, 100%);
  text-align: center;
  animation: lt-fade-in 0.25s var(--lt-ease);
}
.stem-split-run__title {
  margin-top: 10px;
  font-size: 34px;
  font-weight: 700;
  line-height: 1.15;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  overflow-wrap: anywhere;
}
.stem-split-run__stage {
  margin-top: 18px;
  font-size: 18px;
  color: var(--lt-text-dim);
}
.stem-split-run__bar {
  height: 10px;
  margin-top: 14px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
}
.stem-split-run__fill {
  height: 100%;
  border-radius: 5px;
  background: var(--lt-paint);
  transition: width 0.4s var(--lt-ease);
}
.stem-split-run__hint {
  margin: 18px 0 28px;
  font-size: 14px;
  color: var(--lt-text-faint);
}
</style>

<style>
/* The run screen draws its own backdrop; no dark glass card around it. */
.stem-split-run-dialog {
  background: transparent !important;
}
</style>
