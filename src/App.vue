<template>
  <v-app>
    <AppHeader
        :checklist-open="checklistOpen"
        @new-project="newProject"
        @open-project="openProject"
        @edit-project="editProject"
        @save-project="saveProject"
        @toggle-checklist="toggleChecklist"
        @debug-timing="showDebugTiming = true"
        @debug-colors="showDebugColors = true"
    />
    <!-- Lanes, waveform and sheet; the song checklist on the right (docs/architecture/ui-theme.md) -->
    <div v-if="hasAudioTracks" class="workspace" :class="{ 'has-checklist': checklistOpen }">
      <AppContent ref="content"
                  :selected-audio="activeAudioId"
                  :selected-instrument="activeInstrumentId"
                  @edit-audio="openEditAudio"
                  @import-audio="openImportAudio"
                  @import-instrument="openImportInstrument"
                  @edit-instrument="openEditInstrument"
                  @edit-lyrics="showEditLyrics = true"
                  @split-audio="openSplitStems"
                  @split-audio-by-notes="openSplitByNotes"
                  @merge-audio="mergeTracksIndex = $event"
                  @trim-end="trimEndAt = $event"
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
          @edit-instrument="openEditInstrument"
          @link-parts="showPartTracks = true"
          @split-song="splitSong"
          @split-again="splitAgain"
          @edit-lyrics="showEditLyrics = true"
          @edit-lights="editLights"
          @save-project="saveProject"
        />
      </transition>
    </div>



    <IntroModal :visible="showIntroModal && !audioCount" @openProject="introToOpen" @newProject="introToNew" :showSongsterr="songsterrEnabled || songsterrLocked" @importPsarc="openImportPsarc" @importSongsterr="openImportSongsterr" @openProjectFile="onDropSngzip" @importPsarcFile="onDropPsarc" />
    <!-- Over the start page, which shows again when it is cancelled (docs/flows/new-song.md) -->
    <NewSong :visible="showNewSong" @close="showNewSong = false" @created="newSongCreated" />
    <EditProject v-model:visible="showEditProject" @close="showEditProject = false"/>

    <EditAudio :visible="showEditAudioModal" :audioIndex="selectedAudio" @close="closeEditAudio" />
    <SplitStems :visible="splitStemsIndex > -1" :audioIndex="splitStemsIndex" @close="splitStemsIndex = -1" @split="splitAudioTrack" />
    <SplitByNotes :visible="splitByNotesIndex > -1" :audioIndex="splitByNotesIndex" @close="splitByNotesIndex = -1" @split="splitTrackByNotes" />
    <MergeTracks :visible="mergeTracksIndex > -1" :audioIndex="mergeTracksIndex" @close="mergeTracksIndex = -1" />
    <TrimEnd :visible="trimEndAt > -1" :time="trimEndAt" @close="trimEndAt = -1" />

    <ImportAudio :visible="showImportAudio" @close="closeImportAudio" @editProject="showEditProject = true" />
    <ImportInstrument :visible="showImportInstrument" @imported="afterImportInstrument" @close="closeImportInstrument" @loading="loading" @progress="loadingMessage = $event"/>
    <PartTracks :visible="showPartTracks" @close="showPartTracks = false" />
    <!-- :is, not a tag: the Light build has no ImportPsarc / ImportSongsterr and the tag warned on every render. -->
    <component :is="importPsarcComponent" v-if="importPsarcComponent" :visible="showImportPsarc" :initialFile="psarcInitialFile" @close="closeImportPsarc" @confirm="handlePsarcImport" />
    <component :is="importSongsterrComponent" v-if="songsterrEnabled" :visible="showImportSongsterr" @close="closeImportSongsterr" @confirm="handleSongsterrImport" />
    <StartBeatShift :visible="showStartBeatShift" :ratio="startBeatRatio" :guessBeats="startBeatGuess" @confirm="onStartBeatConfirm" @cancel="onStartBeatCancel" />
    <ChordsFound />
    <QuestionDialog />
    <FullVersionOnly />
    <StemSplit ref="stemSplit" />

    <EditInstrument :visible="showEditInstrumentModal" :instrumentIndex="selectedInstrument" @close="closeEditInstrument" @open-part="openGeneratedPart" />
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
import SplitByNotes from "@/components/Modals/SplitByNotes.vue";
import MergeTracks from "@/components/Modals/MergeTracks.vue";
import TrimEnd from "@/components/Modals/TrimEnd.vue";
import ImportAudio from "@/components/Modals/ImportAudio.vue";
import EditProject from "@/components/Modals/EditProject.vue";
import ChordsFound from "@/components/Modals/ChordsFound.vue";
import QuestionDialog from "@/components/Modals/QuestionDialog.vue";
import { askQuestion } from "@/services/askQuestion";
import { askAboutFoundChords } from "@/services/chords/chordQuestion";
import IntroModal from "@/components/Modals/IntroModal.vue";
import NewSong from "@/components/Modals/NewSong.vue";
import ImportInstrument from "@/components/Modals/ImportInstrument.vue";
import PartTracks from "@/components/Modals/PartTracks.vue";
import EditInstrument from "@/components/Modals/EditInstrument.vue";
import EditLyrics from "@/components/Modals/EditLyrics.vue";
import StartBeatShift from "@/components/Modals/StartBeatShift.vue";
import FullVersionOnly from "@/components/Modals/FullVersionOnly.vue";
import StemSplit from "@/components/StemSplit.vue";
import DebugScoreTiming from "@/components/DebugScoreTiming.vue";
import DebugColorExtractor from "@/components/DebugColorExtractor.vue";
import { editorService } from "@/EditorService";
import { projectStore } from "@/store/project";
import { defineAsyncComponent } from "vue";
import { isElectronSongsterrAvailable } from "@/platform/electronShell";
import { FULL_FEATURES, isFullFeatureLocked, requireFullVersion } from "@/platform/fullVersionGate";
import { missingRequiredSteps, readChecklistSnapshot, songChecklistSteps } from "@/services/songChecklist";
import { guitarPartsForSplit } from "@/stemEngine/guitarParts";

// Full edition only. VUE_APP_EDITION is replaced at build time (vue.config.cjs names the edition of
// every build), so in the light (browser) build this is `null` and the Songsterr modal never enters the bundle.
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

// Full edition only, the same way: the Light build carries no PSARC / SNG code at all (no archive
// keys on the public web editor; game ADR 0114). `publish:editor` refuses a Light build that has them.
const ImportPsarc = process.env.VUE_APP_EDITION === "full"
  ? defineAsyncComponent(() => import("@/components/Modals/ImportPsarc.vue"))
  : null;
const loadPsarcImportService = process.env.VUE_APP_EDITION === "full"
  ? () => import("@/services/PsarcImportService")
  : null;
const loadSongsterrImportService = process.env.VUE_APP_EDITION === "full"
  ? () => import("@/services/SongsterrImportService")
  : null;

export default {
  components: {AppHeader, SongChecklist, AppContent, EditAudio, SplitStems, SplitByNotes, MergeTracks, TrimEnd, EditInstrument, IntroModal, NewSong, EditProject, ImportAudio, ImportInstrument, PartTracks, StartBeatShift, FullVersionOnly, StemSplit, EditLyrics, DebugScoreTiming, DebugColorExtractor, ChordsFound, QuestionDialog},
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
      /** The active audio lane's "Split by notes" and "Merge tracks" dialogs: the track's index, -1 when closed. */
      splitByNotesIndex: -1,
      mergeTracksIndex: -1,
      /** Trim end: the cursor's time it was opened at, -1 when closed. */
      trimEndAt: -1,
      showEditProject: false,
      showEditInstrumentModal: false,
      showIntroModal: true,
      /** New song: what audio, the files, title and cover (NewSong.vue). */
      showNewSong: false,
      showImportAudio: false,
      showImportInstrument: false,
      /** The checklist's "Which part plays over which track" (separate tracks). */
      showPartTracks: false,
      showImportPsarc: false,
      psarcInitialFile: null,
      showImportSongsterr: false,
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
    importPsarcComponent() {
      return ImportPsarc;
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
      return this.showEditAudioModal || this.showEditProject || this.showEditInstrumentModal || this.showImportAudio || this.showNewSong
        || this.showImportInstrument || this.showPartTracks || this.showImportPsarc || this.showImportSongsterr
        || this.showEditLyrics || this.showLoading || this.splitByNotesIndex > -1 || this.mergeTracksIndex > -1
        || this.trimEndAt > -1;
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
      this.showNewSong = true;
    },
    /** New song made its tracks, title and cover: the start page goes, the song opens with its checklist. */
    newSongCreated() {
      this.showNewSong = false;
      this.showIntroModal = false;
      // The checklist leads from here (owner 2026-11-09), also when it was folded away for another song.
      if (!this.checklistOpen) this.toggleChecklist();
      // The first track's waveform: the lanes draw it when the active track changes after they mount.
      this.$nextTick(() => projectStore.setActiveAudioId(0));
    },
    toIntro() {
      this.showIntroModal = true;
    },
    /**
     * The header's New: the start page, as at launch, where the user picks New song / PSARC / Songsterr / Open.
     * Opening NewSong here too left it hidden behind the start page and showing after a PSARC import.
     */
    async newProject() {
      if (!(await this.confirmCloseSong("newSong"))) return;
      editorService.clear();
      this.showNewSong = false;
      this.showIntroModal = true;
    },
    /**
     * New / Open replace the open song and nothing can bring it back: always ask while one is open (the
     * project keeps no "saved" state to skip the question by). action: newSong | openSong.
     * Resolves true to go on; the buttons say what they do (askQuestion), not OK / Cancel.
     */
    async confirmCloseSong(action) {
      const stemSplit = this.$refs.stemSplit;
      if (stemSplit?.isBusy()) return this.confirmStemSplitStop(action);
      if (!this.audioCount) return true;
      const title = projectStore.getMetaSnapshot().title || this.$t("header.untitledSong");
      return askQuestion({
        title: this.$t(`app.closeSong.${action}Title`),
        message: this.$t(`app.closeSong.${action}`, { title }),
        confirm: this.$t(`app.closeSong.${action}Button`),
        cancel: this.$t("app.keepEditing"),
      });
    },
    /** A stem split still running for the open song: ask before an action that skips it (newSong | openSong | saveWithMix). */
    async confirmStemSplitStop(action) {
      const stemSplit = this.$refs.stemSplit;
      if (!stemSplit?.isBusy()) return true;
      return askQuestion({
        message: `${stemSplit.busyText()} ${this.$t(`app.stopSplit.${action}`)}`,
        confirm: this.$t(`app.stopSplit.${action}Button`),
        cancel: this.$t(action === "saveWithMix" ? "app.stopSplit.waitButton" : "app.stopSplit.keepButton"),
      });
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
    async openProject() {
      if (!(await this.confirmCloseSong("openSong"))) return;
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
    /** Header / checklist -> Lights: the LIGHTS lanes under the parts (docs/flows/lighting-authoring.md). */
    editLights() {
      this.$refs.content?.revealLights();
    },
    async saveProject() {
      if (!(await this.confirmStemSplitStop("saveWithMix"))) return;
      if (!(await this.confirmDraft())) return;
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
    /**
     * Required checklist steps left: saving makes a draft (owner 2026-11-09, game ADR 0084), so say which steps
     * are left and, without parts, that the game cannot play it yet. Without a title the save itself says why.
     */
    async confirmDraft() {
      const missing = missingRequiredSteps(songChecklistSteps(readChecklistSnapshot(projectStore)));
      if (!missing.length || !String(projectStore.getMetaSnapshot().title).trim()) return true;
      const steps = missing.map((step) => `• ${this.$t(`checklist.items.${step.id}.title`)}`).join("\n");
      const noParts = missing.some((step) => step.id === "parts");
      return askQuestion({
        title: this.$t("app.draft.title"),
        message: this.$t(noParts ? "app.draft.noParts" : "app.draft.unfinished", { steps }),
        confirm: this.$t("app.draft.save"),
        cancel: this.$t("app.keepEditing"),
      });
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
    /** The checklist's "Split into instruments" (one file to split): the lane's split dialog for the song's track. */
    splitSong() {
      if (projectStore.getAudioCount() === 1) this.openSplitStems(0);
    },
    /**
     * A guitar split tells the guitars apart by their notes in audio time: with 0-1 sync points, ask whether the
     * notes are in time first (owner 2026-11-09). Six stems alone do not read the notes, so no question.
     */
    async confirmSplitSync({ byNotes = false } = {}) {
      const points = (projectStore.getMultiSyncPoints() || []).length;
      if (points > 1) return true;
      // A split by notes always reads the notes; a stem split only with its guitar split.
      if (!byNotes && guitarPartsForSplit(projectStore.getInstruments()).length < 2) return true;
      return askQuestion({
        title: this.$t("app.splitSync.title"),
        message: `${this.$t(points ? "app.splitSync.onePoint" : "app.splitSync.noPoints")} ${this.$t(byNotes ? "app.splitSync.messageNotes" : "app.splitSync.message")}`,
        confirm: this.$t("app.splitSync.split"),
        cancel: this.$t("app.splitSync.syncFirst"),
      });
    },
    /** The checklist's "Split again": the mix the split kept, split again with its choices; the stems replace every track. */
    async splitAgain() {
      if (!requireFullVersion(FULL_FEATURES.stemSplit)) return;
      const source = projectStore.getSplitSource();
      if (!source) return;
      const again = await askQuestion({
        title: this.$t("app.splitAgain.title"),
        message: this.$t("app.splitAgain.message"),
        confirm: this.$t("app.splitAgain.confirm"),
        cancel: this.$t("app.splitAgain.cancel"),
      });
      if (!again) return;
      this.$refs.stemSplit?.start({
        mixFile: source.file,
        songKey: source.songKey,
        title: projectStore.getMetaSnapshot().title,
        splitGuitars: source.splitGuitars,
        stemMoves: { ...source.stemMoves },
        again: true,
      });
    },
    /** The split dialog's Start: the project's single full-mix track, split like after an import. */
    async splitAudioTrack({ audioIndex, splitGuitars, stemMoves }) {
      const audio = projectStore.getAudios()[audioIndex];
      if (!audio?.file) return;
      if (splitGuitars && !(await this.confirmSplitSync())) return;
      const meta = projectStore.getMetaSnapshot();
      const songKey = String(meta.title || audio.description || "song").replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "song";
      this.startStemSplit({ mixFile: audio.file, songKey }, { splitGuitars, stemMoves });
    },
    /** "Split by notes" on the active audio lane (stem engine); Light answers with "Full version only". */
    openSplitByNotes(index) {
      if (!requireFullVersion(FULL_FEATURES.stemSplit)) return;
      this.splitByNotesIndex = index;
    },
    /**
     * The Split by notes dialog's Start: the track and the picked parts go to the stem engine; the new tracks replace
     * the track when they are ready (StemSplit.vue startNoteSplit, AudioTrackEditService.applyPartSplit).
     */
    async splitTrackByNotes({ audioIndex, parts, maxTracks }) {
      const audio = projectStore.getAudios()[audioIndex];
      if (!(audio?.file instanceof Blob) || !Array.isArray(parts) || parts.length < 2) return;
      if (!(await this.confirmSplitSync({ byNotes: true }))) return;
      const meta = projectStore.getMetaSnapshot();
      const songKey = String(meta.title || audio.description || "song").replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "song";
      this.$refs.stemSplit?.startNoteSplit({
        file: audio.file,
        songKey,
        title: meta.title,
        trackName: audio.description || "",
        parts,
        maxTracks,
      });
    },
    closeIntroModal() {
      this.showIntroModal = false;
    },
    openEditInstrument(index) {
      // The checklist's "Check the parts": a part whose window was opened counts as checked.
      const instrument = projectStore.getInstruments()[index];
      if (instrument) instrument.reviewed = true;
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
    async openImportInstrument() {
      if(projectStore._multiSyncPoints.length) {
        const clear = await askQuestion({
          message: this.$t("app.confirmImportClearsSync"),
          confirm: this.$t("app.importClearsSyncButton"),
          cancel: this.$t("app.dontImport"),
        });
        if(clear) {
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
      if (!requireFullVersion(FULL_FEATURES.externalImport)) return;
      this.psarcInitialFile = null;
      this.showIntroModal = false;
      this.showImportPsarc = true;
    },
    closeImportPsarc() {
      this.showImportPsarc = false;
      this.psarcInitialFile = null;
    },
    async onDropSngzip(file) {
      if (!(await this.confirmCloseSong("openSong"))) return;
      this.showIntroModal = false;
      this.loadProjectFile(file);
    },
    onDropPsarc(file) {
      if (!requireFullVersion(FULL_FEATURES.externalImport)) return;
      this.psarcInitialFile = file;
      this.showIntroModal = false;
      this.showImportPsarc = true;
    },
    openImportSongsterr() {
      if (!requireFullVersion(FULL_FEATURES.externalImport)) return;
      this.showIntroModal = false;
      this.showImportSongsterr = true;
    },
    closeImportSongsterr() {
      this.showImportSongsterr = false;
    },
    async handleSongsterrImport({ prepared, parts, audioFiles = null, splitStems, splitGuitars = false, stemMoves = {} }) {
      this.closeImportSongsterr();
      this.loadingMessage = '';
      this.showLoading = true;

      try {
        if (!loadSongsterrImportService) return;
        const { importSongsterr } = await loadSongsterrImportService();
        const imported = await importSongsterr({
          prepared,
          parts,
          audioFiles,
          hooks: this.$platform.psarcImport,
          onProgress: (message) => {
            this.loadingMessage = message;
          },
        });
        if (prepared?.warnings?.length) {
          console.warn('[songsterr-import] converter warnings', prepared.warnings);
        }
        // The recording's A4 from the tab's description ("A = 446 Hz"), for every part (game ADR 0088)
        if (Number(prepared?.song?.a4) > 0) projectStore.setSongA4(prepared.song.a4);
        // The song checklist: a split song gets "Split into instruments", own tracks are stems, the others keep one track.
        projectStore.setSongKind(audioFiles?.length > 1 ? "stems" : splitStems ? "split" : "single");
        if (splitStems) this.startStemSplit(imported, { splitGuitars, stemMoves });
        askAboutFoundChords(imported.chords);
      } catch (error) {
        console.error('Online tab import error:', error);
        this.dropFailedImport();
        alert(this.$t("app.errors.songsterrImportFailed", { error: error.message || this.$t("app.errors.unknown") }));
      } finally {
        this.showLoading = false;
        this.loadingMessage = '';
      }
    },
    loading(value) {
      this.showLoading = value;
      if (!value) this.loadingMessage = "";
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
    /** Parts imported: the first new part's sheet shows; their windows open from the checklist's "Check the parts". */
    afterImportInstrument({ first }) {
      projectStore.setActiveInstrumentId(first);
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
      startBeatShift = 0
    }) {
      if (!loadPsarcImportService) return;
      this.loadingMessage = '';
      this.showLoading = true;
      this.closeImportPsarc();

      try {
        const { importPsarc } = await loadPsarcImportService();
        const imported = await importPsarc({
          psarc,
          psarcRawBytes,
          songKey,
          song,
          metadata: payloadMetadata,
          coverDataUrl,
          cutSilence,
          startBeatShift,
          hooks: {
            ...this.$platform.psarcImport,
            confirmStartBeatShift: (prompt) => this.confirmStartBeatShift(prompt),
          },
          onProgress: (message) => {
            this.loadingMessage = message;
          },
        });
        projectStore.setSongKind(splitStems ? "split" : "single");
        if (splitStems) this.startStemSplit(imported, { splitGuitars, stemMoves });
        askAboutFoundChords(imported.chords);
      } catch (error) {
        console.error('Song archive import error:', error);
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
