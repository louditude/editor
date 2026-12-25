<template>
  <v-app>
    <AppHeader
        :checklist-open="checklistOpen && !lyricsEditor.open"
        @new-project="newProject"
        @open-project="openProject"
        @edit-project="editProject"
        @save-project="saveProject"
        @toggle-checklist="toggleChecklist"
        @debug-timing="showDebugTiming = true"
        @debug-colors="showDebugColors = true"
    />
    <!-- Lanes, waveform and sheet; the song checklist on the right (docs/architecture/ui-theme.md) -->
    <div v-if="hasAudioTracks && !batchRunning" class="workspace" :class="{ 'has-checklist': checklistOpen && !lyricsEditor.open, 'has-lyrics': lyricsEditor.open }">
      <AppContent ref="content"
                  :selected-audio="activeAudioId"
                  :selected-instrument="activeInstrumentId"
                  @edit-audio="openEditAudio"
                  @import-audio="openImportAudio"
                  @import-instrument="openImportInstrument"
                  @edit-instrument="openEditInstrument"
                  @edit-lyrics="openLyrics"
                  @split-audio="openSplitStems"
                  @merge-audio="mergeTracksIndex = $event"
                  @trim-end="trimEndAt = $event"
      />
      <transition name="checklist-slide" mode="out-in">
        <!-- In the checklist's place, so the waveform and the lanes stay in reach (docs/formats/lyrics.md) -->
        <LyricsPanel
          v-if="lyricsEditor.open"
          class="workspace__checklist"
          @close="closeLyrics"
          @play-pause="$refs.content.playPause()"
          @seek="$refs.content.seekTo($event)"
          @reveal="$refs.content.revealTime($event)"
        />
        <SongChecklist
          v-else-if="checklistOpen"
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
          @split-guitars="splitGuitars"
          @edit-lyrics="openLyrics()"
          @edit-lights="editLights"
          @save-project="saveProject"
        />
      </transition>
    </div>



    <IntroModal :visible="showIntroModal && (!audioCount || batchRunning)" @openProject="introToOpen" @newProject="introToNew" @openProjectFile="onDropSngzip" @openImport="openImportHub()" @importFile="openImportHub" @importFiles="openBatchImport" />
    <!-- Over the start page, like New song (docs/architecture/importers.md) -->
    <ImportHub :visible="showImportHub" :initialFile="importHubFile" @close="closeImportHub" @draft="handleSongDraft" @batch="openBatchImport" />
    <!-- Many files, each saved as a song; nothing opens in the editor (docs/flows/batch-import.md) -->
    <BatchImport v-if="showBatchImport" visible :initialFiles="batchFiles" :initialEntry="batchEntry" @running="batchRunning = $event" @close="showBatchImport = false" />
    <!-- Over the start page, which shows again when it is cancelled (docs/flows/new-song.md) -->
    <NewSong :visible="showNewSong" @close="showNewSong = false" @created="newSongCreated" />
    <EditProject v-model:visible="showEditProject" @close="showEditProject = false"/>

    <EditAudio :visible="showEditAudioModal" :audioIndex="selectedAudio" @close="closeEditAudio" />
    <SplitStems :visible="splitStemsIndex > -1" :audioIndex="splitStemsIndex" @close="splitStemsIndex = -1" @split="splitAudioTrack" @split-notes="splitTrackByNotes" />
    <MergeTracks :visible="mergeTracksIndex > -1" :audioIndex="mergeTracksIndex" @close="mergeTracksIndex = -1" />
    <TrimEnd :visible="trimEndAt > -1" :time="trimEndAt" @close="trimEndAt = -1" />

    <ImportAudio :visible="showImportAudio" @close="closeImportAudio" @editProject="showEditProject = true" />
    <ImportInstrument :visible="showImportInstrument" @imported="afterImportInstrument" @close="closeImportInstrument" @loading="loading" @progress="loadingMessage = $event"/>
    <PartTracks :visible="showPartTracks" @close="showPartTracks = false" />
    <ChordsFound />
    <QuestionDialog />
    <FullVersionOnly />
    <StemSplit ref="stemSplit" />

    <EditInstrument :visible="showEditInstrumentModal" :instrumentIndex="selectedInstrument" @close="closeEditInstrument" @open-part="openGeneratedPart" />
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
import MergeTracks from "@/components/Modals/MergeTracks.vue";
import TrimEnd from "@/components/Modals/TrimEnd.vue";
import ImportAudio from "@/components/Modals/ImportAudio.vue";
import EditProject from "@/components/Modals/EditProject.vue";
import ChordsFound from "@/components/Modals/ChordsFound.vue";
import QuestionDialog from "@/components/Modals/QuestionDialog.vue";
import { askQuestion } from "@/services/askQuestion";
import { errorText } from "@/i18n/errors";
import { askAboutFoundChords } from "@/services/chords/chordQuestion";
import IntroModal from "@/components/Modals/IntroModal.vue";
import NewSong from "@/components/Modals/NewSong.vue";
import ImportHub from "@/components/Modals/ImportHub.vue";
import BatchImport from "@/components/Modals/BatchImport.vue";
import ImportInstrument from "@/components/Modals/ImportInstrument.vue";
import PartTracks from "@/components/Modals/PartTracks.vue";
import EditInstrument from "@/components/Modals/EditInstrument.vue";
import LyricsPanel from "@/components/LyricsPanel.vue";
import FullVersionOnly from "@/components/Modals/FullVersionOnly.vue";
import StemSplit from "@/components/StemSplit.vue";
import DebugScoreTiming from "@/components/DebugScoreTiming.vue";
import DebugColorExtractor from "@/components/DebugColorExtractor.vue";
import { editorService } from "@/EditorService";
import { projectStore } from "@/store/project";
import { closeLyrics, lyricsEditor, openLyrics } from "@/composables/useLyricsEditor";
import { getStemBridge } from "@/platform/electronShell";
import { INSTRUMENT_TYPE } from "@/constants/instrumentTypes";
import { PRODUCT_NAME } from "@/platform/edition";
import { FULL_FEATURES, requireFullVersion } from "@/platform/fullVersionGate";
import { missingRequiredSteps, readChecklistSnapshot, songChecklistSteps, songGuitars } from "@/services/songChecklist";
import { refreshLinkedLoudnessCurves } from "@/services/PresetLoudnessService";
import { MAX_GAME_AUDIO_TRACKS } from "@/constants/stemAudio";
import { guitarPartsForSplit } from "@/stemEngine/guitarParts";
import { guessSplitPartTracks } from "@/utils/partTracks";

/** The song checklist is open unless the user closed it (per browser / desktop profile). */
const CHECKLIST_KEY = "louditude-editor.checklist-open";
function readChecklistOpen() {
  try {
    return localStorage.getItem(CHECKLIST_KEY) !== "0";
  } catch (e) {
    return true;
  }
}

/** A song's name as the stem engine's files may carry it. */
const stemJobName = (title) => String(title || "song").replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "song";

export default {
  components: {AppHeader, SongChecklist, AppContent, EditAudio, SplitStems, MergeTracks, TrimEnd, EditInstrument, IntroModal, NewSong, ImportHub, BatchImport, EditProject, ImportAudio, ImportInstrument, PartTracks, FullVersionOnly, StemSplit, LyricsPanel, DebugScoreTiming, DebugColorExtractor, ChordsFound, QuestionDialog},
  data() {
    return {
      projectStore: projectStore,
      selectedAudio: null,
      selectedInstrument: null,
      showEditAudioModal: false,
      /** The audio lane's "Split" dialog (into stems or by notes): the track's index, -1 when closed. */
      splitStemsIndex: -1,
      /** The active audio lane's "Merge tracks" dialog: the track's index, -1 when closed. */
      mergeTracksIndex: -1,
      /** Trim end: the cursor's time it was opened at, -1 when closed. */
      trimEndAt: -1,
      showEditProject: false,
      showEditInstrumentModal: false,
      showIntroModal: true,
      /** New song: what audio, the files, title and cover (NewSong.vue). */
      showNewSong: false,
      /** Import: the installed importers (ImportHub.vue) and a file dropped on the start page for them. */
      showImportHub: false,
      importHubFile: null,
      showBatchImport: false,
      batchFiles: [],
      batchEntry: null,
      /** The batch puts one song after another into the project store: the workspace stays away meanwhile. */
      batchRunning: false,
      showImportAudio: false,
      showImportInstrument: false,
      /** The checklist's "Which part plays over which track" (separate tracks). */
      showPartTracks: false,
      lyricsEditor,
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
    audioCount() {
      return projectStore.getAudioCount();
    },
    /** A song is open or a batch runs: leaving the editor asks first. */
    unsaved() {
      return this.audioCount > 0 || this.batchRunning;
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
      return this.showEditAudioModal || this.showEditProject || this.showEditInstrumentModal || this.showImportAudio || this.showNewSong || this.showImportHub || this.showBatchImport
        || this.showImportInstrument || this.showPartTracks || this.lyricsEditor.open || this.showLoading || this.splitStemsIndex > -1 || this.mergeTracksIndex > -1
        || this.trimEndAt > -1;
    },
  },
  watch: {
    // A dialog closed: the checklist looks at the project again (cover, preview, sync points, lights).
    anyDialogOpen(open) {
      if (!open) this.checklistRevision++;
    },
    // Desktop: closing the window with a song open asks first (the browser does it via beforeunload).
    unsaved: {
      immediate: true,
      handler(value) {
        window.musicEditorShell?.setHasProject?.(value);
      },
    },
  },
  mounted() {
    // The version tells which build is running (desktop window title, browser tab).
    if (process.env.VUE_APP_VERSION) document.title = `Louditude ${PRODUCT_NAME} ${process.env.VUE_APP_VERSION}`;
    const handleBeforeUnload = (e) => {
      // Electron (file://): blocking beforeunload often ignores the tab close UX and
      // swallows the traffic-light / window close with no dialog — looks like a hang.
      if (typeof window !== 'undefined' && window.musicEditorShell) return;
      if (this.unsaved) {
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
    openLyrics,
    closeLyrics,
    introToOpen() {
      this.openProject();
    },
    introToNew() {
      this.showNewSong = true;
    },
    /**
     * New song made its tracks, title and cover: the start page goes, the song opens with its checklist.
     * @param {{ kind: string, stemMoves?: Record<string, string> }} song
     */
    newSongCreated({ kind, stemMoves = {} }) {
      this.showNewSong = false;
      this.showIntroModal = false;
      // The checklist leads from here (owner 2026-11-09), also when it was folded away for another song.
      if (!this.checklistOpen) this.toggleChecklist();
      // The first track's waveform: the lanes draw it when the active track changes after they mount.
      this.$nextTick(() => {
        projectStore.setActiveAudioId(0);
        // "One file: split it into instruments": now, the notes are not needed for it (stopped: the checklist has it).
        if (kind === "split") {
          const songKey = stemJobName(projectStore.getMetaSnapshot().title);
          this.startStemSplit({ mixFile: projectStore.getAudios()[0]?.file, songKey }, { stemMoves });
        }
      });
    },
    toIntro() {
      this.showIntroModal = true;
    },
    /**
     * The header's New: the start page, as at launch, where the user picks New song / Import / Open.
     * Opening NewSong here too left it hidden behind the start page and showing after an import.
     */
    async newProject() {
      if (!(await this.confirmCloseSong("newSong"))) return;
      closeLyrics();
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
      closeLyrics();
      editorService.clear();
      this.showIntroModal = true;
    },
    /** Opens a .sngzip; a broken one leaves an empty project, so say why and show the start screen. */
    async loadProjectFile(file) {
      closeLyrics();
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
      else if (!result.cancelled && result.warnings?.length) {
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
      // The lyrics panel stands in its place: the button brings the checklist back.
      if (this.lyricsEditor.open) {
        closeLyrics();
        this.checklistOpen = true;
      } else {
        this.checklistOpen = !this.checklistOpen;
      }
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
    /** "Split" on the active audio lane (into stems or by notes); Light answers with "Full version only". */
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
    /**
     * The checklist's "Split the guitars": the guitar parts of a split song share its Guitar track; each gets a track
     * of its own by its notes. The kept mix then follows the notes too: a sync change offers "Split again".
     */
    async splitGuitars() {
      if (!requireFullVersion(FULL_FEATURES.stemSplit)) return;
      const guitars = songGuitars(projectStore.getInstruments(), projectStore.getAudios());
      if (!guitars?.shared) return;
      const parts = guitarPartsForSplit(projectStore.getInstruments()).filter((part) => guitars.parts.includes(part.index));
      // A track per part and one for the rest, as far as the game has room.
      const room = MAX_GAME_AUDIO_TRACKS - (projectStore.getAudioCount() - 1);
      await this.splitTrackByNotes({ audioIndex: guitars.track, parts, maxTracks: Math.min(room, parts.length + 1) });
    },
    /**
     * The split dialog's Start, into stems: the song's single full-mix track is split like after an import; a track of
     * several is replaced by its stems in place (StemSplit.vue start({ inPlace }), AudioTrackEditService.applyTrackStems).
     */
    async splitAudioTrack({ audioIndex, splitGuitars, stemMoves }) {
      const audio = projectStore.getAudios()[audioIndex];
      if (!audio?.file) return;
      if (splitGuitars && !(await this.confirmSplitSync())) return;
      const meta = projectStore.getMetaSnapshot();
      const songKey = stemJobName(meta.title || audio.description);
      if (projectStore.getAudioCount() === 1) {
        this.startStemSplit({ mixFile: audio.file, songKey }, { splitGuitars, stemMoves });
        return;
      }
      this.$refs.stemSplit?.start({
        mixFile: audio.file,
        songKey,
        title: meta.title,
        stemMoves,
        inPlace: true,
        trackName: audio.description || "",
      });
    },
    /**
     * The split dialog's Start, by notes: the track and the picked parts go to the stem engine; the new tracks replace
     * the track when they are ready (StemSplit.vue startNoteSplit, AudioTrackEditService.applyPartSplit).
     */
    async splitTrackByNotes({ audioIndex, parts, maxTracks }) {
      const audio = projectStore.getAudios()[audioIndex];
      if (!(audio?.file instanceof Blob) || !Array.isArray(parts) || parts.length < 2) return;
      if (!(await this.confirmSplitSync({ byNotes: true }))) return;
      const meta = projectStore.getMetaSnapshot();
      const songKey = stemJobName(meta.title || audio.description);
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
    openImportHub(file = null) {
      this.importHubFile = file;
      this.showImportHub = true;
    },
    /** Several files or a folder, from the start page or the Import window. */
    openBatchImport(files, entry = null) {
      this.closeImportHub();
      this.batchFiles = files;
      this.batchEntry = entry;
      this.showBatchImport = true;
    },
    closeImportHub() {
      this.showImportHub = false;
      this.importHubFile = null;
    },
    /** An importer returned a song (src/importers): the editor builds the project from it. */
    async handleSongDraft(draft) {
      this.closeImportHub();
      this.loadingMessage = '';
      this.showLoading = true;
      try {
        const { importSongDraft } = await import("@/importers/SongDraftImportService");
        const imported = await importSongDraft(draft, (message) => {
          this.loadingMessage = message;
        });
        this.showIntroModal = false;
        this.$nextTick(() => projectStore.setActiveAudioId(0));
        // One question at a time: a first split opens windows of its own (installing, measuring).
        this.showLoading = false;
        await askAboutFoundChords(imported.chords);
        if (draft.notice) this.$refs.content?.showNotice(draft.notice, 10000);
        if (draft.stems?.split && imported.mixFile && getStemBridge()) {
          const { guitars, moves } = draft.stems;
          const guitarParts = draft.parts.filter((part) => part.type === INSTRUMENT_TYPE.GUITAR).length;
          projectStore.setSongKind("split");
          this.startStemSplit({ mixFile: imported.mixFile, songKey: stemJobName(draft.title) }, { splitGuitars: guitars && guitarParts > 1 && !moves.guitar, stemMoves: moves });
        }
      } catch (error) {
        console.error('Importer song error:', error);
        this.dropFailedImport();
        alert(errorText(error, this.$t("app.errors.unknown")));
      } finally {
        this.showLoading = false;
        this.loadingMessage = '';
      }
    },
    async onDropSngzip(file) {
      if (!(await this.confirmCloseSong("openSong"))) return;
      this.showIntroModal = false;
      this.loadProjectFile(file);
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
      this.linkNewParts(first);
    },
    /**
     * A song split before its notes came: each new part plays over the track of its instrument (the game turns it
     * down while the part is played). Separate tracks of the author's own are picked in "Parts and their tracks".
     */
    linkNewParts(first) {
      if (projectStore.getSongKind() !== "split" || projectStore.getAudioCount() < 2) return;
      const instruments = projectStore.getInstruments();
      const names = projectStore.getAudios().map((audio) => audio.description);
      const guesses = guessSplitPartTracks(instruments, names, projectStore.getSplitSource()?.stemMoves);
      instruments.forEach((instrument, index) => {
        if (index >= first && !instrument.audioLinked && !instrument.audioIds?.length) instrument.audioIds = guesses[index];
      });
      // Measured on the song's first track until now
      refreshLinkedLoudnessCurves();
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
.workspace.has-lyrics {
  grid-template-columns: minmax(0, 1fr) clamp(320px, 32vw, 430px);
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
