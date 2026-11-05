<template>
  <v-app>
    <AppHeader
        :checklist-open="checklistOpen"
        @new-project="newProject"
        @open-project="openProject"
        @edit-project="editProject"
        @edit-lights="editLights"
        @save-project="saveProject"
        @toggle-checklist="toggleChecklist"
        @debug-timing="showDebugTiming = true"
        @debug-colors="showDebugColors = true"
    />
    <!-- Lanes, waveform and sheet; the song checklist on the right (docs/architecture/ui-theme.md) -->
    <div v-if="hasAudioTracks" class="workspace" :class="{ 'has-checklist': checklistOpen }">
      <AppContent :selected-audio="activeAudioId"
                  :selected-instrument="activeInstrumentId"
                  @edit-audio="openEditAudio"
                  @import-audio="openImportAudio"
                  @import-instrument="openImportInstrument"
                  @edit-instrument="openEditInstrument"
                  @edit-lyrics="showEditLyrics = true"
                  @split-audio="openSplitStems"
      />
      <transition name="checklist-slide">
        <SongChecklist
          v-if="checklistOpen"
          class="workspace__checklist"
          :revision="checklistRevision"
          @close="toggleChecklist"
          @edit-project="editProject"
          @import-audio="openImportAudio"
          @import-instrument="openImportInstrument"
          @edit-lyrics="showEditLyrics = true"
          @edit-lights="editLights"
          @save-project="saveProject"
        />
      </transition>
    </div>



    <IntroModal :visible="showIntroModal && !audioCount" @openProject="introToOpen" @newProject="introToNew" :showSongsterr="songsterrEnabled || songsterrLocked" @importPsarc="openImportPsarc" @importSongsterr="openImportSongsterr" @openProjectFile="onDropSngzip" @importPsarcFile="onDropPsarc" />
    <EditProject v-model:visible="showEditProject" @close="showEditProject = false"/>

    <EditAudio :visible="showEditAudioModal" :audioIndex="selectedAudio" @close="closeEditAudio" />
    <SplitStems :visible="splitStemsIndex > -1" :audioIndex="splitStemsIndex" @close="splitStemsIndex = -1" @split="splitAudioTrack" />

    <ImportAudio :visible="showImportAudio" @close="closeImportAudio" @editProject="showEditProject = true" />
    <ImportInstrument :visible="showImportInstrument" @edit="afterImportInstrument" @close="closeImportInstrument" @loading="loading"/>
    <ImportPsarc :visible="showImportPsarc" :initialFile="psarcInitialFile" @close="closeImportPsarc" @confirm="handlePsarcImport" />
    <!-- :is, not a tag: the Light build has no ImportSongsterr and the tag warned on every render. -->
    <component :is="importSongsterrComponent" v-if="songsterrEnabled" :visible="showImportSongsterr" @close="closeImportSongsterr" @confirm="handleSongsterrImport" />
    <StartBeatShift :visible="showStartBeatShift" :ratio="startBeatRatio" :guessBeats="startBeatGuess" @confirm="onStartBeatConfirm" @cancel="onStartBeatCancel" />
    <FullVersionOnly />
    <StemSplit ref="stemSplit" />

    <EditInstrument :visible="showEditInstrumentModal" :instrumentIndex="selectedInstrument" @close="closeEditInstrument" @open-part="openGeneratedPart" />
    <EditLights v-model:visible="showEditLights" />
    <EditLyrics v-model:visible="showEditLyrics" />
    <v-dialog v-model="showDebugTiming" max-width="1400px" fullscreen>
      <v-card>
        <!-- eslint-disable-next-line @intlify/vue-i18n/no-raw-text -- debug-only, stays English -->
        <v-card-title>
          Debug Score Timing
          <v-spacer></v-spacer>
          <v-btn icon @click="showDebugTiming = false">
            <v-icon icon="mdi-close"></v-icon>
          </v-btn>
        </v-card-title>
        <v-card-text>
          <DebugScoreTiming />
        </v-card-text>
      </v-card>
    </v-dialog>
    <v-dialog v-model="showDebugColors" max-width="1400px" fullscreen>
      <v-card>
        <!-- eslint-disable-next-line @intlify/vue-i18n/no-raw-text -- debug-only, stays English -->
        <v-card-title>
          Debug Color Extractor
          <v-spacer></v-spacer>
          <v-btn icon @click="showDebugColors = false">
            <v-icon icon="mdi-close"></v-icon>
          </v-btn>
        </v-card-title>
        <v-card-text>
          <DebugColorExtractor />
        </v-card-text>
      </v-card>
    </v-dialog>
    <v-dialog persistent v-model="showLoading" max-width="800px">
      <v-card>
        <v-card-title>{{ $t("app.processing") }}</v-card-title>
        <v-card-text v-if="loadingMessage">{{ loadingMessage }}</v-card-text>
      </v-card>
    </v-dialog>
  </v-app>
</template>

<script>
import AppHeader from "@/components/AppHeader.vue";
import SongChecklist from "@/components/SongChecklist.vue";
import AppContent from "@/components/AppContent.vue";
import EditAudio from "@/components/Modals/EditAudio.vue";
import SplitStems from "@/components/Modals/SplitStems.vue";
import ImportAudio from "@/components/Modals/ImportAudio.vue";
import EditProject from "@/components/Modals/EditProject.vue";
import IntroModal from "@/components/Modals/IntroModal.vue";
import ImportInstrument from "@/components/Modals/ImportInstrument.vue";
import EditInstrument from "@/components/Modals/EditInstrument.vue";
import EditLights from "@/components/Modals/EditLights.vue";
import EditLyrics from "@/components/Modals/EditLyrics.vue";
import ImportPsarc from "@/components/Modals/ImportPsarc.vue";
import StartBeatShift from "@/components/Modals/StartBeatShift.vue";
import FullVersionOnly from "@/components/Modals/FullVersionOnly.vue";
import StemSplit from "@/components/StemSplit.vue";
import DebugScoreTiming from "@/components/DebugScoreTiming.vue";
import DebugColorExtractor from "@/components/DebugColorExtractor.vue";
import { editorService } from "@/EditorService";
import { projectStore } from "@/store/project";
import { importPsarc } from "@/services/PsarcImportService";
import { defineAsyncComponent } from "vue";
import { isElectronSongsterrAvailable } from "@/platform/electronShell";
import { FULL_FEATURES, isFullFeatureLocked, requireFullVersion } from "@/platform/fullVersionGate";

// Full edition only. VUE_APP_EDITION is replaced at build time, so in the light
// (browser) build this is `null` and the Songsterr modal never enters the bundle.
/** The song checklist is open unless the user closed it (per browser / desktop profile). */
const CHECKLIST_KEY = "louditude-editor.checklist-open";
function readChecklistOpen() {
  try {
    return localStorage.getItem(CHECKLIST_KEY) !== "0";
  } catch (e) {
    return true;
  }
}

const ImportSongsterr = process.env.VUE_APP_EDITION === "full"
  ? defineAsyncComponent(() => import("@/components/Modals/ImportSongsterr.vue"))
  : null;

export default {
  components: {AppHeader, SongChecklist, AppContent, EditAudio, SplitStems, EditInstrument, IntroModal, EditProject, ImportAudio, ImportInstrument, ImportPsarc, StartBeatShift, FullVersionOnly, StemSplit, EditLights, EditLyrics, DebugScoreTiming, DebugColorExtractor},
  data() {
    return {
      projectStore: projectStore,
      selectedAudio: null,
      selectedInstrument: null,
      showStartBeatShift: false,
      startBeatRatio: 1,
      startBeatGuess: 0,
      startBeatResolver: null,
      showEditAudioModal: false,
      /** The audio lane's "Split into stems" dialog: the track's index, -1 when closed. */
      splitStemsIndex: -1,
      showEditProject: false,
      showEditInstrumentModal: false,
      showIntroModal: true,
      showImportAudio: false,
      showImportInstrument: false,
      showImportPsarc: false,
      psarcInitialFile: null,
      showImportSongsterr: false,
      showEditLights: false,
      showEditLyrics: false,
      showDebugTiming: false,
      showDebugColors: false,
      showLoading: false,
      loadingMessage: '',
      checklistOpen: readChecklistOpen(),
      /** Bumped when a dialog closes: the checklist re-reads what the store does not report (cover, sync points). */
      checklistRevision: 0,
    };
  },
  computed: {
    importSongsterrComponent() {
      return ImportSongsterr;
    },
    songsterrEnabled() {
      return Boolean(ImportSongsterr) && isElectronSongsterrAvailable();
    },
    /** Light edition: the Songsterr and PSARC buttons are shown with a lock and open the "Full version only" dialog. */
    songsterrLocked() {
      return isFullFeatureLocked();
    },
    audioCount() {
      return projectStore.getAudioCount();
    },
    hasAudioTracks() {
      return this.audioCount > 0;
    },
    activeAudioId() {
      return projectStore.getActiveAudioId();
    },
    activeInstrumentId() {
      return projectStore.getActiveInstrumentId();
    },
    anyDialogOpen() {
      return this.showEditAudioModal || this.showEditProject || this.showEditInstrumentModal || this.showImportAudio
        || this.showImportInstrument || this.showImportPsarc || this.showImportSongsterr || this.showEditLights
        || this.showEditLyrics || this.showLoading;
    },
  },
  watch: {
    // A dialog closed: the checklist looks at the project again (cover, preview, sync points, lights).
    anyDialogOpen(open) {
      if (!open) this.checklistRevision++;
    },
    // Desktop: closing the window with a song open asks first (the browser does it via beforeunload).
    audioCount: {
      immediate: true,
      handler(count) {
        window.musicEditorShell?.setHasProject?.(count > 0);
      },
    },
  },
  mounted() {
    // The version tells which build a friend is running (desktop window title, browser tab).
    if (process.env.VUE_APP_VERSION) document.title = `Louditude Editor ${process.env.VUE_APP_VERSION}`;
    const handleBeforeUnload = (e) => {
      // Electron (file://): blocking beforeunload often ignores the tab close UX and
      // swallows the traffic-light / window close with no dialog — looks like a hang.
      if (typeof window !== 'undefined' && window.musicEditorShell) return;
      if (projectStore.getAudioCount() > 0) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    this._beforeUnloadHandler = handleBeforeUnload;
  },
  beforeUnmount() {
    if (this._beforeUnloadHandler) {
      window.removeEventListener('beforeunload', this._beforeUnloadHandler);
    }
  },
  methods: {
    introToOpen() {
      this.openProject();
    },
    introToNew() {
      this.showIntroModal = false;
      this.showImportAudio = true;
    },
    toIntro() {
      this.showIntroModal = true;
    },
    newProject() {
      if (!this.confirmCloseSong("newSong")) return;
      this.showIntroModal = true;
      editorService.clear();
    },
    /**
     * New / Open replace the open song and nothing can bring it back: always ask while one is open (the
     * project keeps no "saved" state to skip the question by). action: newSong | openSong.
     */
    confirmCloseSong(action) {
      const stemSplit = this.$refs.stemSplit;
      if (stemSplit?.isBusy()) return confirm(`${stemSplit.busyText()} ${this.$t(`app.stopSplit.${action}`)}`);
      if (!this.audioCount) return true;
      const title = projectStore.getMetaSnapshot().title || this.$t("header.untitledSong");
      return confirm(this.$t(`app.closeSong.${action}`, { title }));
    },
    /** A stem split still running for the open song: ask before an action that skips it. */
    confirmStemSplitStop(question) {
      const stemSplit = this.$refs.stemSplit;
      if (!stemSplit?.isBusy()) return true;
      return confirm(`${stemSplit.busyText()} ${question}`);
    },
    /**
     * After an import with "Split mix into stems", or "Split…" in Edit Audio: split the mix in the
     * background; with splitGuitars the guitar stem is then split by the guitar parts, with stemMoves
     * the stems the song does not have go into others (src/stemEngine/stemMoves.js).
     */
    startStemSplit(imported, { splitGuitars = false, stemMoves = {} } = {}) {
      if (!imported?.mixFile) return;
      this.$refs.stemSplit?.start({
        mixFile: imported.mixFile,
        songKey: imported.songKey,
        title: projectStore.getMetaSnapshot().title,
        splitGuitars,
        stemMoves,
      });
    },
    /**
     * An import clears the project before it builds the new one: on an error the half-built song
     * (audio and metadata, no parts) must not stay, or it can be saved as a package without parts.
     */
    dropFailedImport() {
      editorService.clear();
      this.showIntroModal = true;
    },
    /** Opens a .sngzip; a broken one leaves an empty project, so say why and show the start screen. */
    async loadProjectFile(file) {
      const result = await editorService.loadProject(file);
      if (!result.ok) {
        this.showIntroModal = true;
        alert(this.$t("app.errors.openFailed", { error: result.error }));
      }
    },
    openProject() {
      if (!this.confirmCloseSong("openSong")) return;
      editorService.openFile((file)=>{
            this.loadProjectFile(file);
          },
          function (){},
          ".sngzip"
      );
    },
    editProject() {
      this.showEditProject = true;
    },
    editLights() {
      this.showEditLights = true;
    },
    async saveProject() {
      if (!this.confirmStemSplitStop(this.$t("app.stopSplit.saveWithMix"))) return;
      this.showLoading = true;
      const result = await editorService.save();
      this.showLoading = false;
      // e.g. "Project title is required before saving." (only in the console before)
      if (!result.ok) alert(this.$t("app.errors.saveFailed", { error: result.error }));
      // e.g. notes after the end of the audio (game T-259): saved, but worth a look
      else if (result.warnings?.length) {
        alert(this.$t("app.savedWithWarnings", { warnings: result.warnings.map((line) => `• ${line}`).join("\n\n") }));
      }
    },
    toggleChecklist() {
      this.checklistOpen = !this.checklistOpen;
      try {
        localStorage.setItem(CHECKLIST_KEY, this.checklistOpen ? "1" : "0");
      } catch (e) {
        // Storage blocked: the panel just opens again next time.
      }
    },

    openEditAudio(index) {
      this.selectedAudio = index;
      this.showEditAudioModal = true;
    },
    closeEditAudio() {
      this.showEditAudioModal = false;
    },
    /** "Split into stems" on the audio lane (one track only); Light answers with "Full version only". */
    openSplitStems(index) {
      if (!requireFullVersion(FULL_FEATURES.stemSplit)) return;
      this.splitStemsIndex = index;
    },
    /** The split dialog's Start: the project's single full-mix track, split like after an import. */
    splitAudioTrack({ audioIndex, splitGuitars, stemMoves }) {
      const audio = projectStore.getAudios()[audioIndex];
      if (!audio?.file) return;
      const meta = projectStore.getMetaSnapshot();
      const songKey = String(meta.title || audio.description || "song").replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "song";
      this.startStemSplit({ mixFile: audio.file, songKey }, { splitGuitars, stemMoves });
    },
    closeIntroModal() {
      this.showIntroModal = false;
    },
    openEditInstrument(index) {
      this.selectedInstrument = index;
      this.showEditInstrumentModal = true;
    },
    closeEditInstrument() {
      this.showEditInstrumentModal = false;
    },
    openImportAudio() {
      this.showImportAudio = true;
    },
    closeImportAudio() {
      this.showImportAudio = false;
    },
    openImportInstrument() {
      if(projectStore._multiSyncPoints.length) {
        if(confirm(this.$t("app.confirmImportClearsSync"))) {
          projectStore.clearAllSyncPoints();
          projectStore.activeInstrumentID = null;
        } else {
          return;
        }
      }
      this.showImportInstrument = true;
    },
    closeImportInstrument() {
      this.showImportInstrument = false;
    },
    openImportPsarc() {
      if (!requireFullVersion(FULL_FEATURES.psarcImport)) return;
      this.psarcInitialFile = null;
      this.showIntroModal = false;
      this.showImportPsarc = true;
    },
    closeImportPsarc() {
      this.showImportPsarc = false;
      this.psarcInitialFile = null;
    },
    onDropSngzip(file) {
      if (!this.confirmCloseSong("openSong")) return;
      this.showIntroModal = false;
      this.loadProjectFile(file);
    },
    onDropPsarc(file) {
      if (!requireFullVersion(FULL_FEATURES.psarcImport)) return;
      this.psarcInitialFile = file;
      this.showIntroModal = false;
      this.showImportPsarc = true;
    },
    openImportSongsterr() {
      if (!requireFullVersion(FULL_FEATURES.songsterrImport)) return;
      this.showIntroModal = false;
      this.showImportSongsterr = true;
    },
    closeImportSongsterr() {
      this.showImportSongsterr = false;
    },
    async handleSongsterrImport({ prepared, parts, splitStems, splitGuitars = false, stemMoves = {} }) {
      this.closeImportSongsterr();
      this.loadingMessage = '';
      this.showLoading = true;

      try {
        const { importSongsterr } = await import("@/services/SongsterrImportService");
        const imported = await importSongsterr({
          prepared,
          parts,
          hooks: this.$platform.psarcImport,
          onProgress: (message) => {
            this.loadingMessage = message;
          },
        });
        if (prepared?.warnings?.length) {
          console.warn('[songsterr-import] converter warnings', prepared.warnings);
        }
        if (splitStems) this.startStemSplit(imported, { splitGuitars, stemMoves });
      } catch (error) {
        console.error('Songsterr import error:', error);
        this.dropFailedImport();
        alert(this.$t("app.errors.songsterrImportFailed", { error: error.message || this.$t("app.errors.unknown") }));
      } finally {
        this.showLoading = false;
        this.loadingMessage = '';
      }
    },
    loading(value) {
      this.showLoading = value;
    },
    /** A part made from another (piano from guitar): close its window, open the new part's. */
    openGeneratedPart(index) {
      this.showEditInstrumentModal = false;
      this.$nextTick(() => {
        projectStore.activeInstrumentID = index;
        this.selectedInstrument = index;
        this.showEditInstrumentModal = true;
      });
    },
    afterImportInstrument(value) {
      this.selectedInstrument = value;
      this.showEditInstrumentModal = true;
    },
    async handlePsarcImport({
      psarc,
      psarcRawBytes,
      songKey,
      song,
      metadata: payloadMetadata,
      coverDataUrl,
      cutSilence = true,
      splitStems = false,
      splitGuitars = false,
      stemMoves = {},
      twoFilesMode = false,
      audioPsarc = null,
      startBeatShift = 0
    }) {
      this.loadingMessage = '';
      this.showLoading = true;
      this.closeImportPsarc();

      try {
        const imported = await importPsarc({
          psarc,
          psarcRawBytes,
          songKey,
          song,
          metadata: payloadMetadata,
          coverDataUrl,
          cutSilence,
          twoFilesMode,
          audioPsarc,
          startBeatShift,
          hooks: {
            ...this.$platform.psarcImport,
            confirmStartBeatShift: (prompt) => this.confirmStartBeatShift(prompt),
          },
          onProgress: (message) => {
            this.loadingMessage = message;
          },
        });
        if (splitStems) this.startStemSplit(imported, { splitGuitars, stemMoves });
      } catch (error) {
        console.error('PSARC import error:', error);
        this.dropFailedImport();
        alert(this.$t("app.errors.psarcImportFailed", { error: error.message || this.$t("app.errors.unknown") }));
      } finally {
        this.showLoading = false;
        this.loadingMessage = '';
      }
    },
    // Promise bridge for the import service's start-beat dialog hook (browser + Electron).
    confirmStartBeatShift({ ratio, guessBeats }) {
      return new Promise((resolve) => {
        this.startBeatRatio = Number(ratio) || 1;
        this.startBeatGuess = Math.trunc(Number(guessBeats) || 0);
        this.startBeatResolver = resolve;
        this.showStartBeatShift = true;
      });
    },
    onStartBeatConfirm(beats) {
      this.showStartBeatShift = false;
      const resolve = this.startBeatResolver;
      this.startBeatResolver = null;
      if (resolve) resolve({ apply: true, beats: Math.trunc(Number(beats) || 0) });
    },
    onStartBeatCancel() {
      this.showStartBeatShift = false;
      const resolve = this.startBeatResolver;
      this.startBeatResolver = null;
      if (resolve) resolve({ apply: false, beats: 0 });
    },
  },
};
</script>

<style>
.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  padding: 12px 16px 24px;
}
.workspace.has-checklist {
  grid-template-columns: minmax(0, 1fr) 300px;
}
.workspace__checklist {
  position: sticky;
  top: 76px;
  max-height: calc(100vh - 92px);
}
.checklist-slide-enter-active,
.checklist-slide-leave-active {
  transition: opacity 0.2s var(--lt-ease), transform 0.2s var(--lt-ease);
}
.checklist-slide-enter-from,
.checklist-slide-leave-to {
  opacity: 0;
  transform: translateX(16px);
}
</style>
