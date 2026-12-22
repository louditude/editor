<template>
  <div class="editor-main">
    <!-- Transport: play, time, zoom, sync and the three volumes -->
    <div class="transport lt-panel">
      <button
        type="button"
        class="transport__play"
        :class="{ 'is-playing': playing }"
        :disabled="!hasWaveform && !playing"
        :title="playing ? $t('transport.pause') : $t('transport.play')"
        @click="playPause"
      >
        <v-icon :icon="playing ? 'mdi-pause' : 'mdi-play'" size="30"></v-icon>
      </button>
      <div class="transport__time">
        <TabularText class="transport__now" :text="formatTime(playTime)" />
        <span class="transport__total">/ <TabularText :text="formatTime(duration)" /></span>
      </div>

      <div class="transport__group transport__zoom">
        <v-icon icon="mdi-magnify-minus-outline" size="18" class="transport__icon"></v-icon>
        <v-slider v-model="zoom" min="1" :max="zoomSliderMax" hide-details density="compact"></v-slider>
        <v-icon icon="mdi-magnify-plus-outline" size="18" class="transport__icon"></v-icon>
      </div>

      <div class="transport__group">
        <v-btn
          color="primary"
          size="small"
          prepend-icon="mdi-map-marker-plus"
          :disabled="!hasWaveform"
          :title="$t('transport.addSyncHint')"
          @click="placeSyncPoint"
        >{{ $t("transport.addSync") }}</v-btn>
        <!-- Trim the end at the cursor (owner 2026-11-13); the dialog says what goes. See docs/flows/trim-end.md -->
        <v-btn
          variant="outlined"
          size="small"
          prepend-icon="mdi-content-cut"
          :disabled="!hasWaveform"
          :title="$t('transport.trimEndHint')"
          @click="openTrimEnd"
        >{{ $t("transport.trimEnd") }}</v-btn>
      </div>

      <div class="transport__spacer"></div>

      <div class="transport__volumes">
        <label class="transport__volume" :title="$t('transport.volume.audioHint')">
          <span class="lt-caption">{{ $t("transport.volume.audio") }}</span>
          <v-slider v-model="volAudio" min="0" max="1" hide-details density="compact"></v-slider>
        </label>
        <label class="transport__volume" :title="$t('transport.volume.partHint')">
          <span class="lt-caption">{{ $t("transport.volume.part") }}</span>
          <v-slider v-model="volInstrument" min="0" max="1" hide-details density="compact"></v-slider>
        </label>
        <label class="transport__volume" :title="$t('transport.volume.clickHint')">
          <span class="lt-caption">{{ $t("transport.volume.click") }}</span>
          <v-slider v-model="volMetronome" min="0" max="1" hide-details density="compact"></v-slider>
        </label>
      </div>

      <!-- Far from Add sync, and it asks first: it throws away all the manual sync work (owner, 2026-10-29). -->
      <div v-if="syncPointCount" class="transport__group">
        <v-btn variant="text" size="small" prepend-icon="mdi-delete-sweep-outline" class="transport__clear" @click="confirmClearSync = true">
          {{ $t("transport.clearSync", { count: syncPointCount }) }}
        </v-btn>
      </div>
    </div>

    <!-- Track lanes: every lane shows the same time window as the waveform; the active audio track is the waveform -->
    <div class="lanes lt-panel">
      <template v-for="row in laneRows" :key="row.key">
        <div v-if="row.kind === 'section'" class="lanes__section" :style="{ gridRow: row.row }">
          <span class="lt-caption">{{ row.title }}</span>
          <v-btn v-if="row.action" size="x-small" variant="text" :prepend-icon="row.icon" :disabled="row.disabled" :title="row.actionTitle" @click="onSectionAction(row)">
            {{ row.actionLabel }}
          </v-btn>
        </div>
        <template v-else>
          <div
            class="lane__head"
            :class="[`lane--${row.kind}`, { 'is-active': row.active }]"
            :style="{ gridRow: row.row, '--lane-color': row.kind === 'light' ? lightDotColors[row.channel] : row.color }"
            @click="selectLane(row)"
            @dblclick="openLane(row)"
          >
            <span class="lane__dot"></span>
            <div class="lane__names">
              <div class="lane__name" :title="row.title">{{ row.title }}</div>
              <div v-if="row.subtitle" class="lane__sub">{{ row.subtitle }}</div>
              <!-- The active track's own edits (owner 2026-11-12): only its tall lane has room for the buttons. -->
              <div v-if="row.splittable || row.mergeable" class="lane__tools">
                <!-- One Split for every track (owner 2026-12-06): the dialog asks into stems or by the parts' notes. -->
                <v-btn
                  v-if="row.splittable"
                  size="small"
                  variant="outlined"
                  prepend-icon="mdi-call-split"
                  @click.stop="$emit('split-audio', row.index)"
                >{{ $t("lanes.split") }}</v-btn>
                <v-btn
                  v-if="row.mergeable"
                  size="small"
                  variant="outlined"
                  prepend-icon="mdi-call-merge"
                  @click.stop="$emit('merge-audio', row.index)"
                >{{ $t("lanes.mergeTracks") }}</v-btn>
                <div v-if="row.mergeable" class="lane__hint">{{ $t("lanes.fragment.hint") }}</div>
              </div>
            </div>
            <v-btn
              v-if="row.editEvent"
              icon="mdi-pencil"
              variant="text"
              size="x-small"
              class="lane__edit"
              :title="row.editTitle"
              @click.stop="$emit(row.editEvent, row.index)"
            ></v-btn>
            <!-- A switch at every song section (Intro, Verse, Chorus...), each keeps the preset that plays there -->
            <v-btn
              v-if="row.kind === 'presets'"
              icon="mdi-view-column-outline"
              variant="text"
              size="x-small"
              class="lane__edit"
              :title="$t('presetLane.atSections')"
              :disabled="!songSectionList.length"
              @click.stop="presetsAtSections(row.index)"
            ></v-btn>
          </div>
          <div
            v-if="!(row.kind === 'audio' && row.active)"
            class="lane__body"
            :class="[`lane--${row.kind}`, { 'is-active': row.active }]"
            :style="{ gridRow: row.row, '--lane-color': row.color }"
            @click="selectLane(row)"
            @dblclick="openLane(row)"
          >
            <LaneWaveform v-if="row.kind === 'audio'" :file="row.file" :start="viewStart" :end="viewEnd" />
            <LaneNotes
              v-else-if="row.kind === 'part'"
              :instrument="row.instrument"
              :start="viewStart"
              :end="viewEnd"
              :active="row.active"
              :revision="notesRevision"
            />
            <LaneLyrics
              v-else-if="row.kind === 'lyrics'"
              :track="row.track"
              :start="viewStart"
              :end="viewEnd"
              :duration="duration"
              :editable="row.editable"
              :selected="row.active ? lyricsEditor.lineIndex : -1"
              :held="row.active ? heldLyricLine : null"
              :playhead="playheadTime"
              @select="pickLyricLine(row.index, $event)"
              @change="changeLyricLine"
              @cut="moveLyricWord"
              @seek="lyricsGapClick(row.index, $event)"
            />
            <LaneLights
              v-else-if="row.kind === 'light'"
              :blocks="lights[row.channel].blocks"
              :start="viewStart"
              :end="viewEnd"
              :duration="duration"
              :beats="lightBeats"
              :selected="selectedLightIndices(row.channel)"
              :source-labels="lightSourceLabels"
              :default-color="DEFAULT_LIGHT_PALETTE[LIGHT_CHANNELS.indexOf(row.channel)]"
              @select="selectLightBlock(row.channel, $event)"
              @change="changeLightBlocks(row.channel, $event)"
              @seek="lightGapClick"
            />
            <LanePresets
              v-else-if="row.kind === 'presets'"
              :blocks="row.blocks"
              :presets="row.presets"
              :start="viewStart"
              :end="viewEnd"
              :duration="duration"
              :beats="lightBeats"
              :sections="sectionStarts"
              :selected="selectedPresetIndices(row.index)"
              @select="selectPresetBlock(row.index, $event)"
              @change="changePresetBlocks(row.index, $event)"
              @seek="lightGapClick"
            />
          </div>
        </template>
      </template>

      <!-- The active audio track: the Peaks waveform with the part's notes on top, in its lane's row -->
      <div class="lane__waveform" :style="{ gridRow: activeAudioRow }" v-show="selectedAudio > -1">
        <div ref="waveformWrapper" class="waveform-wrapper" :class="{ 'is-loading': waveformInitializing }">
          <div
            ref="waveformMain"
            class="waveform-main"
            @pointerdown.capture="onFragmentPointerDown"
            @mousedown.capture="swallowFragmentClick"
            @mouseup.capture="swallowFragmentClick"
            @click.capture="swallowFragmentClick"
          >
            <div ref="zoomviewContainer" id="zoomview-container"></div>
            <canvas ref="notesCanvas" class="waveform-notes-canvas"></canvas>
            <!-- Shift + drag picks a fragment to move into another track (owner 2026-12-06) -->
            <div v-if="fragmentBox" class="waveform-fragment" :style="fragmentBox"></div>
            <div v-if="fragment && !fragmentDrag" class="waveform-fragment-bar" :style="fragmentBarStyle">
              <TabularText class="waveform-fragment-bar__time" :text="`${formatTime(fragment.start)} – ${formatTime(fragment.end)}`" />
              <v-menu location="bottom start">
                <template #activator="{ props }">
                  <v-btn
                    v-bind="props"
                    size="small"
                    variant="outlined"
                    prepend-icon="mdi-swap-vertical"
                    :loading="fragmentBusy"
                    :disabled="!fragmentTargets.length"
                  >{{ $t("lanes.fragment.moveTo") }}</v-btn>
                </template>
                <v-list density="compact">
                  <!-- Track names are song data: shown as they are. -->
                  <v-list-item v-for="target in fragmentTargets" :key="target.index" :title="target.title" @click="moveFragment(target)"></v-list-item>
                </v-list>
              </v-menu>
              <v-btn icon="mdi-close" size="x-small" variant="text" :title="$t('lanes.fragment.clear')" :disabled="fragmentBusy" @click="fragment = null"></v-btn>
            </div>
          </div>
          <div
            ref="waveformScrollbarContainer"
            id="waveform-scrollbar"
            class="waveform-scrollbar"
            aria-hidden="true"
          ></div>
        </div>
      </div>
      <div v-if="selectedAudio < 0 && audioLaneCount" class="lanes__pick" :style="{ gridRow: `${firstAudioRow} / span ${audioLaneCount}` }">
        {{ $t("lanes.pickAudio") }}
      </div>

      <!-- One playhead across all lanes -->
      <div class="lanes__playhead-layer" :style="{ gridRow: `1 / span ${laneRowCount}` }">
        <div v-show="playheadLeft !== null" class="lanes__playhead" :style="{ left: `${playheadLeft}%` }"></div>
      </div>
    </div>

    <!-- The picked preset blocks of a part (docs/flows/preset-lanes.md) -->
    <PresetBlockPanel
      v-if="pickedPresetBlocks.length"
      :part-name="presetPanelPartName"
      :presets="presetPanelPresets"
      :picked="pickedPresetBlocks"
      :format-time="formatTime"
      @set-preset="setPickedPreset"
      @split="splitPresetsAtPlayhead"
      @remove="removePickedPresetBlocks"
    />

    <!-- The picked light blocks and the song's colours, under the LIGHTS lanes (docs/flows/lighting-authoring.md) -->
    <LightBlockPanel
      ref="lightPanel"
      :colors="lightColors"
      :picked="pickedLights"
      :audio-names="audioNames"
      :has-cover="hasCover"
      :duration="duration"
      :format-time="formatTime"
      @patch="patchLightBlocks"
      @split="splitLightsAtPlayhead"
      @remove="removeLightBlocks"
      @pick-color="pickLightColor"
      @palette-from-cover="lightPaletteFromCover"
    />

    <!-- The part's sheet with the playback cursor -->
    <div v-if="selectedInstrument > -1 && sheetImageUrls.length" class="sheet lt-panel">
      <div :key="sheetRenderKey" class="sheet__pages">
        <img
          v-for="(imageUrl, index) in sheetImageUrls"
          :src="imageUrl"
          :key="`${sheetRenderKey}-${index}`"
          class="sheet__page"
          :style="sheetInverted ? null : { filter: 'invert(1)' }"
        />
        <div class="cursor" :style="{height:cursorHeight, top:cursorTop, left:cursorLeft}"></div>
      </div>
    </div>

    <v-dialog v-model="confirmClearSync" max-width="460px">
      <v-card>
        <v-card-title>{{ $t("content.clearSync.title") }}</v-card-title>
        <v-card-text>{{ $t("content.clearSync.text", { count: syncPointCount }, syncPointCount) }}</v-card-text>
        <v-card-actions>
          <v-spacer></v-spacer>
          <v-btn @click="confirmClearSync = false">{{ $t("content.clearSync.keep", syncPointCount) }}</v-btn>
          <v-btn color="primary" variant="flat" @click="clearAllSyncPoints">{{ $t("content.clearSync.confirm") }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
    <v-snackbar v-model="notice.open" :timeout="5000">{{ notice.text }}</v-snackbar>
  </div>
</template>

<script>
// @ts-nocheck
import { defineComponent } from "vue";
import { projectStore } from "@/store/project";
import { editorService } from "@/EditorService";
import { scoreService } from "@/services/ScoreService";
import {
  createWaveform,
  destroyWaveform,
  getWaveform,
  applyZoomSliderToView,
  sliderFromVisibleSeconds,
  visibleSecondsFromSlider,
  ZOOM_SLIDER_MAX,
  isPlaying,
  prefetchWaveforms,
} from "@/composables/useWaveform";
import { rescaleTime, scaleAllInstrumentNotes, scaleBeats } from "@/utils/timeScaling";
import { MIN_SYNC_POINT_GAP_SECONDS, earliestMovedTime, syncPointDrop } from "@/utils/syncPointLimits";
import { mapLightTimes, mapPresetTimes, songSections } from "@/utils/songSections";
import {
  presetBlocks,
  presetBlocksAtSections,
  presetsFromBlocks,
  removePresetBlocks,
  setPresetOfBlocks,
  splitPresetBlock,
} from "@/utils/presetBlocks";
import { LYRICS_TIMING_SCORE, isLineTimed, lineStartTime, moveSyllableStart, scaleLyrics, setLineTiming } from "@/services/LyricsService";
import { editLyrics, lyricsEditor, openLyrics } from "@/composables/useLyricsEditor";
import { songPlayer } from "@/playback/songPlayer";
import { createPianoService } from "@/composables/usePiano";
import { DRUM_PIECES } from "@/services/drums/drumHits";
import { INSTRUMENT_TYPE, extendedStringCount, instrumentColor } from "@/constants/instrumentTypes";
import { matchingTuningPreset } from "@/utils/partTuning";
import { decimalSeparator } from "@/i18n";
import { createMetronomeService } from "@/composables/useMetronome";
import { findBeatBefore } from "@/services/sheet/sheetLayout";
import LaneWaveform from "@/components/lanes/LaneWaveform.vue";
/** Sync point markers: the drag handle and line (a label read black on the dark waveform). */
const SYNC_POINT_COLOR = "#3ee08f";
/** The notes over the waveform: a 300 px pitch area (piano range) or one row per drum piece. */
const NOTE_AREA_HEIGHT = 300;
/** The window of the song on screen while its lyrics are timed: a few lines, wide enough to drag. */
const LYRICS_VIEW_SECONDS = 30;
/** By words: enough to tell the words apart. */
const LYRIC_WORDS_VIEW_SECONDS = 10;
const PIANO_MIN_MIDI = 21;
const PIANO_MAX_MIDI = 108;
/** Message keys of the instrument types (`lanes.instrumentTypes.*`), shown in the part lanes. */
const INSTRUMENT_TYPE_KEY = Object.freeze({
  [INSTRUMENT_TYPE.PIANO]: "piano",
  [INSTRUMENT_TYPE.GUITAR]: "guitar",
  [INSTRUMENT_TYPE.BASS]: "bass",
  [INSTRUMENT_TYPE.DRUMS]: "drums",
});
import LaneNotes from "@/components/lanes/LaneNotes.vue";
import LaneLyrics from "@/components/lanes/LaneLyrics.vue";
import LaneLights from "@/components/lanes/LaneLights.vue";
import LightBlockPanel from "@/components/lanes/LightBlockPanel.vue";
import LanePresets from "@/components/lanes/LanePresets.vue";
import PresetBlockPanel from "@/components/lanes/PresetBlockPanel.vue";
import {
  DEFAULT_LIGHT_PALETTE,
  LIGHT_CHANNELS,
  evalLightTrack,
  flattenBeats,
  lightsFromSections,
  linearToSrgb255,
  recolorLights,
  splitLightBlock,
  usedLightColors,
} from "@/utils/lights";
import { extractAndAssignColors } from "@/utils/colorExtractor";
import TabularText from "@/components/TabularText.vue";
import { isFullEdition } from "@/platform/edition";
import { isElectronStemSplitAvailable } from "@/platform/electronShell";
import { isFullFeatureLocked } from "@/platform/fullVersionGate";
import { moveAudioFragment, undoAudioEdit } from "@/services/AudioTrackEditService";
import { refreshLinkedLoudnessCurves } from "@/services/PresetLoudnessService";
import { MIN_FRAGMENT_SECONDS } from "@/utils/fragmentMove";
import { trackRole } from "@/utils/partTracks";

export default /** @type {any} */ (defineComponent({
  components: { LaneWaveform, LaneNotes, LaneLyrics, LaneLights, LightBlockPanel, LanePresets, PresetBlockPanel, TabularText },
  props: ["selectedAudio", "selectedInstrument"],
  emits: ["edit-audio", "import-audio", "import-instrument", "edit-instrument", "edit-lyrics", "split-audio", "merge-audio", "trim-end"],
  data() {
    return {
      // The time window on screen (seconds), shared by every lane
      viewStart: 0,
      viewEnd: 0,
      playTime: 0,
      duration: 0,
      playing: false,
      hasWaveform: false,
      /** Bumped when notes move in place (sync points, undo): the part lanes redraw. */
      notesRevision: 0,
      zoom: 1,
      volAudio: 1,
      volInstrument: 1,
      volMetronome: 0.6,
      confirmClearSync: false,
      notice: { open: false, text: "" },
      /** The fragment picked on the waveform with Shift + drag, in seconds: { start, end }, null when none. */
      fragment: null,
      /** Set while Shift + drag picks it: { anchor } (the time the drag started at). */
      fragmentDrag: null,
      /** The picked fragment is being moved into another track. */
      fragmentBusy: false,
      cursorHeight: "0px",
      cursorTop: "0px",
      cursorLeft: "0px",
      // Sheet v2: white ink on transparent (shown inverted), coordinates in page pixels
      sheetInverted: false,
      sheetCoordScale: 1,
      sheetLayoutBeats: null,
      maxNoteV : 9999999,
      minNoteV : -9999999,
      piano: createPianoService(),
      metronome: createMetronomeService(),
      notesCanvasContext: null,
      notesCanvasEl: null,
      waveformResizeObserver: null,
      waveformResizeFrame: null,
      waveformListeners: [],
      zoomDebounceTimer: null,
      notesHidden: false,
      waveformWheelCleanup: null,
      waveformInitializing: false,
      /** Where the song was when another track was picked, until its waveform is up (rerenderFull). */
      pendingPlace: null,
      zoomSliderMax: ZOOM_SLIDER_MAX,
      zoomApplyTimer: null,
      syncingZoomFromPeaks: false,
      sheetImageUrls: [],
      sheetRenderKey: 0,
      /** Picked light blocks: [{ channel, index }] */
      lightSelection: [],
      /** Picked preset blocks: one part's block indices (presetBlocks of its presets). */
      presetSelection: { part: -1, indices: [] },
      /** The lyrics panel: the picked track and line, the press being timed (useLyricsEditor.js). */
      lyricsEditor,
      /** The volumes, zoom and track from before the lyrics panel opened, and what it set (enterLyrics). */
      beforeLyrics: null,
    }
  },
  computed: {
    /** The single audio track can be split into stems (Full with the engine; Light shows it, a click asks). */
    stemSplitShown() {
      return (isFullEdition() && isElectronStemSplitAvailable()) || isFullFeatureLocked();
    },
    audioRevision() {
      return projectStore.audioRevision;
    },
    /** The picked fragment over the waveform: its place in the visible window, null when it is out of view. */
    fragmentBox() {
      const span = this.viewEnd - this.viewStart;
      if (!this.fragment || !(span > 0)) return null;
      const left = ((this.fragment.start - this.viewStart) / span) * 100;
      const right = ((this.fragment.end - this.viewStart) / span) * 100;
      if (right < 0 || left > 100) return null;
      const from = Math.max(0, left);
      return { left: `${from}%`, width: `${Math.max(0.1, Math.min(100, right) - from)}%` };
    },
    /** The bar sits at the fragment's start, inside the waveform. */
    fragmentBarStyle() {
      const span = this.viewEnd - this.viewStart;
      const left = this.fragment && span > 0 ? ((this.fragment.start - this.viewStart) / span) * 100 : 0;
      return { left: `clamp(6px, ${Math.max(0, Math.min(100, left))}%, calc(100% - 330px))` };
    },
    /** The tracks the picked fragment can move into: every other track with a file. */
    fragmentTargets() {
      return projectStore.getAudios()
        .map((audio, index) => ({ index, file: audio.file, title: audio.description || this.$t("editTrack.fallbackName", { n: index + 1 }) }))
        .filter((item) => item.index !== this.selectedAudio && item.file instanceof Blob);
    },
    syncPointCount() {
      return (projectStore.getMultiSyncPoints() || []).length;
    },
    partCount() {
      return projectStore.getInstruments().length;
    },
    /**
     * The lane grid, top to bottom: AUDIO and its tracks, PARTS and the parts, LYRICS and its tracks.
     * `row` is the CSS grid row; the waveform takes the active audio track's row.
     */
    laneRows() {
      const rows = [];
      const push = (row) => rows.push({ ...row, row: rows.length + 1 });
      const lyrics = projectStore.getLyricsTracks();
      const lyricsRow = (track, index) => {
        const active = this.lyricsEditor.open && index === this.lyricsEditor.trackIndex;
        return {
          kind: "lyrics",
          key: `l-${index}`,
          index,
          title: track.lang ? `${track.name} (${track.lang})` : track.name,
          subtitle: this.$t("lanes.lyricsSubtitle", { count: track.lines.length }, track.lines.length),
          track,
          active,
          editable: active && track.timing !== LYRICS_TIMING_SCORE,
          editEvent: "edit-lyrics",
          editTitle: this.$t("lanes.editLyrics"),
        };
      };
      const audios = projectStore.getAudios();
      push({ kind: "section", key: "s-audio", title: this.$t("lanes.sections.audio"), action: "import-audio", actionLabel: this.$t("lanes.addTrack"), icon: "mdi-plus", disabled: audios.length >= 8 });
      audios.forEach((audio, index) => {
        push({
          kind: "audio",
          key: `a-${index}`,
          index,
          // The description is the song's own data (saved, shown in the game): only the fallback is translated.
          title: audio.description || this.$t("lanes.trackFallback", { n: index + 1 }),
          file: audio.file,
          active: index === this.selectedAudio,
          // Split, into stems or by notes, of any track (owner 2026-12-06):
          // stem engine, Full; Light shows the Full-only dialog. Merge: both editions.
          splittable: index === this.selectedAudio && this.stemSplitShown && audio.file instanceof Blob,
          mergeable: index === this.selectedAudio && audios.length >= 2 && audios.every((item) => item.file instanceof Blob),
          editEvent: "edit-audio",
          editTitle: this.$t("lanes.editTrack"),
        });
        // The lyrics being timed stand right under the waveform they are timed by.
        const timed = this.lyricsEditor.open && index === this.selectedAudio && lyrics[this.lyricsEditor.trackIndex];
        if (timed) push(lyricsRow(timed, this.lyricsEditor.trackIndex));
      });
      const instruments = projectStore.getInstruments();
      push({ kind: "section", key: "s-parts", title: this.$t("lanes.sections.parts"), action: "import-instrument", actionLabel: this.$t("lanes.importPart"), icon: "mdi-plus" });
      instruments.forEach((instrument, index) => {
        const notes = (instrument.notes || []).reduce((sum, group) => sum + (group?.g?.length || 0), 0);
        // The part's name is song data (saved, shown in the game); the type is only a label here.
        const typeKey = INSTRUMENT_TYPE_KEY[instrument.type];
        const typeName = typeKey ? this.$t(`lanes.instrumentTypes.${typeKey}`) : "";
        const count = extendedStringCount(instrument.type, instrument.tuning);
        const details = [this.$t("lanes.partSubtitle", { type: typeName || this.$t("lanes.partType"), count: notes }, notes)];
        if (count) {
          const presets = instrument.type === INSTRUMENT_TYPE.BASS ? projectStore.allBassTunings : projectStore.allGuitarTunings;
          details.push(matchingTuningPreset(presets, instrument.tuning) || this.$t("tuning.custom"),
            this.$t("extendedRange.count", { count }, count));
        }
        push({
          kind: "part",
          key: `p-${index}`,
          index,
          title: instrument.name || typeName || this.$t("lanes.partFallback", { n: index + 1 }),
          subtitle: details.join(" · "),
          instrument,
          color: instrumentColor(instrument.type),
          active: index === this.selectedInstrument,
          editEvent: "edit-instrument",
          editTitle: this.$t("lanes.editPart"),
        });
        // Its sound presets as blocks, like the lights (owner, 2026-11-14): one block per switch
        if (instrument.presets?.length) {
          const blocks = presetBlocks(instrument.presets);
          push({
            kind: "presets",
            key: `pr-${index}`,
            index,
            title: this.$t("presetLane.title"),
            subtitle: this.$t("presetLane.blockCount", { count: blocks.length }, blocks.length),
            blocks,
            presets: instrument.presets,
            color: instrumentColor(instrument.type),
          });
        }
      });
      push({ kind: "section", key: "s-lyrics", title: this.$t("lanes.sections.lyrics"), action: "edit-lyrics", actionLabel: lyrics.length ? this.$t("lanes.edit") : this.$t("lanes.add"), icon: lyrics.length ? "mdi-pencil" : "mdi-plus" });
      lyrics.forEach((track, index) => {
        const shownAbove = this.lyricsEditor.open && index === this.lyricsEditor.trackIndex && this.selectedAudio > -1;
        if (!shownAbove) push(lyricsRow(track, index));
      });
      push({
        kind: "section",
        key: "s-lights",
        title: this.$t("lanes.sections.lights"),
        action: "lights-from-sections",
        actionLabel: this.$t("lights.fromSections"),
        actionTitle: this.$t("lights.fromSectionsHint"),
        icon: "mdi-view-column-outline",
        disabled: !this.songSectionList.length,
      });
      LIGHT_CHANNELS.forEach((channel) => {
        const count = this.lights[channel].blocks.length;
        push({
          kind: "light",
          key: `li-${channel}`,
          channel,
          title: this.$t(`lights.tracks.${channel}`),
          subtitle: this.$t("lights.blockCount", { count }, count),
        });
      });
      return rows;
    },
    laneRowCount() {
      return this.laneRows.length;
    },
    /** The song's sections from the parts' section markers (notes move in place: notesRevision). */
    songSectionList() {
      void this.notesRevision;
      return songSections(projectStore.getInstruments());
    },
    sectionStarts() {
      return this.songSectionList.map((section) => section.start);
    },
    presetPanelPart() {
      return projectStore.getInstruments()[this.presetSelection.part] || null;
    },
    presetPanelPartName() {
      return this.presetPanelPart?.name || this.$t("lanes.partFallback", { n: this.presetSelection.part + 1 });
    },
    presetPanelPresets() {
      return this.presetPanelPart?.presets || [];
    },
    /** The picked preset blocks that still exist: [{ index, block }] */
    pickedPresetBlocks() {
      const blocks = presetBlocks(this.presetPanelPresets);
      return this.presetSelection.indices.filter((index) => blocks[index]).map((index) => ({ index, block: blocks[index] }));
    },
    /** The song's lights (always normalized by the store). */
    lights() {
      return projectStore._manifestMeta.lights;
    },
    lightBeats() {
      return flattenBeats(projectStore.getBeats());
    },
    /** Each light lane's dot: the channel's light at the playhead. */
    lightDotColors() {
      const out = {};
      LIGHT_CHANNELS.forEach((channel) => {
        const [r, g, b] = linearToSrgb255(evalLightTrack(this.lights[channel].blocks, this.playTime, this.lightBeats));
        out[channel] = `rgb(${r}, ${g}, ${b})`;
      });
      return out;
    },
    LIGHT_CHANNELS() {
      return LIGHT_CHANNELS;
    },
    DEFAULT_LIGHT_PALETTE() {
      return DEFAULT_LIGHT_PALETTE;
    },
    /** The song's colours: the colours of all blocks of all lanes. */
    lightColors() {
      return usedLightColors(this.lights);
    },
    lightSourceLabels() {
      return {
        constant: this.$t("lights.sources.constant"),
        puls: this.$t("lights.sources.pulse"),
        puls_bpm: this.$t("lights.sources.beat"),
        audio_channel: this.$t("lights.sources.track"),
        disabled: this.$t("lights.sources.off"),
      };
    },
    /** The picked blocks that still exist: [{ channel, index, block }] */
    pickedLights() {
      return this.lightSelection
        .map(({ channel, index }) => ({ channel, index, block: this.lights[channel]?.blocks[index] }))
        .filter((item) => item.block);
    },
    audioNames() {
      return projectStore.getAudios().map((audio) => audio.description || "");
    },
    hasCover() {
      return Boolean(projectStore.getCoverImage());
    },
    audioLaneCount() {
      return this.laneRows.filter((row) => row.kind === "audio").length;
    },
    firstAudioRow() {
      return 2;
    },
    activeAudioRow() {
      const row = this.laneRows.find((r) => r.kind === "audio" && r.active);
      return row ? row.row : this.firstAudioRow;
    },
    /** The line being timed by the pressed key, up to now. */
    heldLyricLine() {
      const { taps, byWords } = this.lyricsEditor;
      if (!taps.length) return null;
      return { from: taps[0], to: Math.max(taps[taps.length - 1], this.playTime), starts: byWords ? taps : null };
    },
    /** The audio track the lyrics are sung on: the linked one, else one that is called vocals. */
    lyricsVocalTrack() {
      if (!this.lyricsEditor.open) return -1;
      const track = projectStore.getLyricsTracks()[this.lyricsEditor.trackIndex]?.audioIds?.[0];
      if (Number.isInteger(track) && track < projectStore.getAudioCount()) return track;
      return projectStore.getAudios().findIndex((audio) => trackRole(audio.description) === "vocals");
    },
    playheadLeft() {
      const span = this.viewEnd - this.viewStart;
      if (!this.hasWaveform || !(span > 0) || this.playTime < this.viewStart || this.playTime > this.viewEnd) return null;
      return ((this.playTime - this.viewStart) / span) * 100;
    },
  },
  watch: {
    // Sync points cleared outside this view (lyrics from the score, Import Instrument): drop the stale
    // markers, or the next Add Sync reuses `sync-0` and Peaks throws "duplicate id".
    syncPointCount(count, previous) {
      if (count < previous) this.rerenderInstrument();
    },
    "lyricsEditor.open"(open) {
      if (open) this.enterLyrics();
      else this.leaveLyrics();
    },
    "lyricsEditor.byWords"() {
      this.zoomToLyrics();
      const line = projectStore.getLyricsTracks()[this.lyricsEditor.trackIndex]?.lines[this.lyricsEditor.lineIndex];
      this.$nextTick(() => this.revealTime(isLineTimed(line) && !this.playing ? lineStartTime(line) : songPlayer.currentTime()));
    },
    lyricsVocalTrack(track) {
      if (track > -1 && this.beforeLyrics) this.showVocalTrack(track);
    },
    // A part is gone (deleted, another song opened): the picked preset blocks are known by the part's number, which is
    // another part's now.
    partCount(count, previous) {
      if (count < previous) this.presetSelection = { part: -1, indices: [] };
    },
    // Audio files replaced under the same index (stems for the mix): reload the waveform.
    audioRevision() {
      this.fragment = null;
      this.rerenderFull();
    },

    selectedAudio(val){
      this.fragment = null;
      this.rerenderFull();
    },
    selectedInstrument(){
      this.rerenderInstrument();
    },
    volAudio(value) {
      songPlayer.setVolume(value);
    },
    volInstrument(value) {
      this.piano.setVolume(value);
    },
    volMetronome(value) {
      this.metronome.setVolume(value);
    },
    zoom() {
      if (this.syncingZoomFromPeaks) {
        return;
      }
      this.queuePeaksZoomApply();
    },
  },
  methods:{
    queuePeaksZoomApply() {
      if (this.zoomApplyTimer) {
        clearTimeout(this.zoomApplyTimer);
      }
      this.zoomApplyTimer = setTimeout(() => {
        this.zoomApplyTimer = null;
        this.applyPeaksZoomFromSlider();
      }, 100);
    },
    applyPeaksZoomFromSlider() {
      const peaks = getWaveform();
      const container = this.$refs.zoomviewContainer;
      if (!peaks || !container) {
        return;
      }
      applyZoomSliderToView(peaks, this.zoom, container);
      this.scheduleZoomRedraw();
    },
    playPause() {
      if (isPlaying()) {
        this.stop();
      } else {
        this.play();
      }
    },
    play() {
      const peaks = getWaveform();
      if (!peaks) {
        return;
      }
      this.piano.updateNotes();
      this.metronome.refreshBeats();
      this.piano.prepare(peaks.player.getCurrentTime());
      peaks.player.play();
      this.playing = true;
      this.initWatchLoop();
    },
    stop() {
      this.removeWatchLoop();
      songPlayer.pause();
      // Another track's waveform is on its way: it comes up paused here
      if (this.pendingPlace) Object.assign(this.pendingPlace, { playing: false, time: songPlayer.currentTime() });
      this.playing = false;
    },
    initWatchLoop: function () {
      this.removeWatchLoop();
      if (!getWaveform()) {
        return;
      }
      // Notes and clicks are scheduled ahead: a pause or a seek from anywhere (waveform click, the lyrics panel)
      // silences what is already scheduled.
      const silenceScheduled = () => this.silenceScheduled();
      const removals = [songPlayer.on("pause", silenceScheduled), songPlayer.on("seeking", silenceScheduled)];
      this.detachAudioListeners = () => removals.forEach((remove) => remove());
      const step = () => {
        // Between two tracks' waveforms the song sounds on, and so do its clicks and notes
        if (!getWaveform() && !isPlaying()) {
          this.removeWatchLoop();
          return;
        }
        this.metronome.tick();
        this.piano.tick();
        this.playTime = songPlayer.currentTime();
        this.playing = isPlaying();
        this.updateCursorPosition();
      };
      projectStore.setWatchLoopComponent(setInterval(step, 30));
      // The first notes at once: the song starts in a moment
      step();
    },
    removeWatchLoop: function () {
      if (this.detachAudioListeners) {
        this.detachAudioListeners();
        this.detachAudioListeners = null;
      }
      this.silenceScheduled();
      const loop = projectStore.getWatchLoopComponent();
      if (!loop) {
        return;
      }
      clearInterval(loop);
      projectStore.setWatchLoopComponent(null);
    },
    silenceScheduled() {
      this.piano.silence();
      this.metronome.silence();
    },
    /** @returns {void} */
    updateCursorPosition: function () {
      let position = this.piano.getCursorPosition(songPlayer.currentTime());
      if(position) {
        // Sheet v2: the cursor comes from sheet{i}.json by score time (docs/architecture/sheet-render.md)
        const beat = this.sheetLayoutBeats
          ? findBeatBefore(this.sheetLayoutBeats, Number(position.originalTime ?? position.time))
          : null;
        const scale = this.sheetCoordScale;
        const box = beat ? { left: beat.x, top: beat.top, height: beat.height } : position;
        this.cursorHeight = box.height * scale + "px";
        this.cursorTop = box.top * scale + "px";
        this.cursorLeft = box.left * scale + "px";

      } else {
        this.cursorHeight = "0px";
      }
    },
    placeSyncPoint() {
      const peaks = getWaveform();
      if (!peaks) {
        return;
      }
      // Sync is done by ear against a part's notes (its preview plays with the audio): without a part
      // there is nothing to line up (owner, 2026-10-29).
      if (!(this.selectedInstrument > -1)) {
        this.showNotice(this.$t("content.notices.pickPartFirst", { section: this.$t("lanes.sections.parts").toLocaleUpperCase() }));
        return;
      }
      const currentTime = peaks.player.getCurrentTime();
      const syncPoints = projectStore.getMultiSyncPoints() || [];
      // Two points stay apart (T-355): one on top of another squeezes everything between them onto one time.
      if (syncPoints.some((value) => Math.abs(value.start - currentTime) < MIN_SYNC_POINT_GAP_SECONDS)) {
        this.showNotice(this.$t("content.notices.syncPointGap", { ms: Math.round(MIN_SYNC_POINT_GAP_SECONDS * 1000) }));
        return;
      }
      const nextIndex = syncPoints.length;
      peaks.points.add({
        id: `sync-${nextIndex}`,
        time: currentTime,
        labelText: "",
        color: SYNC_POINT_COLOR,
        editable: true,
      });
      const updatedSyncPoints = [...syncPoints, { start: currentTime }];
      projectStore.setMultiSyncPoints(updatedSyncPoints);
    },
    /** Trim end: paused, at the cursor's time. */
    openTrimEnd() {
      const peaks = getWaveform();
      if (!peaks) {
        return;
      }
      if (this.playing) {
        this.playPause();
      }
      this.$emit("trim-end", peaks.player.getCurrentTime() || 0);
    },
    clearAllSyncPoints() {
      this.confirmClearSync = false;
      projectStore.clearAllSyncPoints();
      this.rerenderInstrument();
    },

    pointMoved: function (event) {
      const point = event.point;
      const pointId = point.id;

      if (!pointId || !String(pointId).startsWith("sync-")) {
        return;
      }

      const syncIndex = parseInt(String(pointId).replace("sync-", ""), 10);
      const syncPoints = projectStore.getMultiSyncPoints() || [];

      if (syncIndex < 0 || syncIndex >= syncPoints.length) {
        return;
      }

      const oldStart = syncPoints[syncIndex].start;

      // The neighbour points; none before it = the first point, none after it = the last.
      let left = null;
      let right = null;
      syncPoints.forEach((borderPoint, borderIndex) => {
        if (borderIndex === syncIndex) {
          return;
        }
        const currentBorderStart = borderPoint.start;
        if (currentBorderStart < oldStart && (left === null || currentBorderStart > left)) {
          left = currentBorderStart;
        }
        if (currentBorderStart > oldStart && (right === null || currentBorderStart < right)) {
          right = currentBorderStart;
        }
      });

      // Limits (T-355, docs/flows/sync-points.md § Limits): a gap to each neighbour; the first point shifts everything
      // before it, so dragged left it stops where the earliest note or lyric reaches 0:00 (the beat grid does not
      // hold it: empty lead-in bars may go before 0:00).
      const earliest =
        left === null
          ? earliestMovedTime({ instruments: projectStore.getInstruments(), lyrics: projectStore.getLyrics() })
          : null;
      const drop = syncPointDrop(point.time, { oldStart, left, right, earliest });
      if (drop.refused) {
        this.showNotice(this.$t("content.notices.syncPointBlocked"));
        this.rerenderInstrument();
        return;
      }
      if (drop.stop === "gap") {
        this.showNotice(this.$t("content.notices.syncPointGap", { ms: Math.round(MIN_SYNC_POINT_GAP_SECONDS * 1000) }));
      } else if (drop.stop === "zero") {
        this.showNotice(this.$t("content.notices.syncPointZero"));
      }
      const newStart = drop.time;
      if (Math.abs(newStart - oldStart) <= 1e-9) {
        this.rerenderInstrument();
        return;
      }

      const LeftBorder = left ?? this.minNoteV;
      const RightBorder = right ?? this.maxNoteV;
      this.moveNotes(LeftBorder, RightBorder, oldStart, newStart);
      this.moveBeats(LeftBorder, RightBorder, oldStart, newStart);

      syncPoints[syncIndex].start = newStart;
      projectStore.setMultiSyncPoints([...syncPoints]);
      this.rerenderInstrument();
    },
    moveNotes: function (LeftBorder, RightBorder, oldStart, newStart) {
      const instruments = projectStore.getInstruments();
      const borders = { leftBorder: LeftBorder, rightBorder: RightBorder, oldStart, newStart };
      scaleAllInstrumentNotes(instruments, borders, this.minNoteV, this.maxNoteV);
      scaleLyrics(projectStore.getLyrics(), borders, this.minNoteV, this.maxNoteV);
      // The light blocks and the preset switches follow the notes (owner, 2026-11-14); what starts at 0 stays there
      const move = (time) => (time <= 0.001 ? time : rescaleTime(time, borders, this.minNoteV, this.maxNoteV));
      projectStore.updateMeta({ lights: mapLightTimes(this.lights, LIGHT_CHANNELS, move) });
      instruments.forEach((instrument, index) => {
        if (instrument.presets?.length) projectStore.setInstrumentPresets(index, mapPresetTimes(instrument.presets, move));
      });
    },
    moveBeats(LeftBorder, RightBorder, oldStart, newStart) {
      const beats = projectStore.getBeats();
      scaleBeats(
        beats,
        { leftBorder: LeftBorder, rightBorder: RightBorder, oldStart, newStart },
        this.minNoteV,
        this.maxNoteV
      );
      projectStore.setBeats(beats);
    },
    revokeSheetImageUrls() {
      this.sheetImageUrls.forEach((url) => {
        if (url) {
          URL.revokeObjectURL(url);
        }
      });
      this.sheetImageUrls = [];
    },
    refreshSheetDisplay() {
      this.revokeSheetImageUrls();

      const instruments = projectStore.getInstruments();
      const instrument = instruments[this.selectedInstrument];
      const isSheetV2 = Number(instrument?.sheetLayout?.sheetVersion) >= 2;
      const pageWidth = Number(instrument?.sheets?.[0]?.width) || 0;
      this.sheetInverted = isSheetV2;
      this.sheetCoordScale = isSheetV2 && pageWidth > 0 ? 1024 / pageWidth : 1;
      this.sheetLayoutBeats = isSheetV2 && Array.isArray(instrument.sheetLayout.beats) ? instrument.sheetLayout.beats : null;
      if (instrument && instrument.sheets) {
        instrument.sheets.forEach((sheet) => {
          if (sheet?.image instanceof Blob) {
            this.sheetImageUrls.push(URL.createObjectURL(sheet.image));
          }
        });
      }

      this.sheetRenderKey++;
      this.piano.updateNotes();
      this.updateCursorPosition();
    },
    rerenderFull(){
      const activeAudioId = projectStore.getActiveAudioId();
      const audios = projectStore.getAudios();
      const audioEntry = activeAudioId > -1 ? audios[activeAudioId] : null;
      const audioFile = audioEntry ? audioEntry.file : null;
      // Another track of the same song (lane click, stems): carry on from the same place (owner 2026-10-29).
      // Opening a project picks no track first, so the old waveform is gone by then. A track picked while the
      // previous one still loads takes that one's place.
      const place = audioFile instanceof Blob ? this.currentPlace() || this.pendingPlace : null;
      this.pendingPlace = place;
      // Several switches before the next frame: only the last one is built, from its own place
      const turn = this.waveformTurn = (this.waveformTurn || 0) + 1;

      this.hasWaveform = false;
      if (!(audioFile instanceof Blob)) {
        this.playing = false;
        destroyWaveform();
        this.waveformInitializing = false;
        this.clearCanvasOverlay();
        this.refreshSheetDisplay();
        return;
      }

      this.waveformInitializing = true;
      this.$nextTick(() => {
        // One frame so scrollbar container has layout width (Peaks requires non-zero width)
        requestAnimationFrame(() => {
          if (turn !== this.waveformTurn) return;
          createWaveform({
            containerEl: this.$refs.zoomviewContainer,
            scrollbarEl: this.$refs.waveformScrollbarContainer,
            audioFile,
            volume: this.volAudio,
            zoomValue: this.zoom,
            onPointDragEnd: (event) => {
              this.pointMoved(event);
            },
            onReady: () => {
              this.waveformInitializing = false;
              this.hasWaveform = true;
              this.restorePlace(place);
              this.pendingPlace = null;
              this.duration = getWaveform()?.player.getDuration() || 0;
              this.playTime = getWaveform()?.player.getCurrentTime() || 0;
              this.zoomToLyrics();
              this.setupCanvasOverlay();
              this.updateLaneWindow();
              this.rerenderInstrument();
              this.initWatchLoop();
              // The other tracks' waveforms, so switching to them shows at once.
              prefetchWaveforms(projectStore.getAudios().map((audio) => audio?.file));
              // Else it has sounded on under the loading waveform, or was paused meanwhile
              if (place?.playing && !isPlaying()) {
                this.play();
              }
            },
            onError: () => {
              this.waveformInitializing = false;
              this.pendingPlace = null;
            },
          });
        });
      });
    },
    /** The play position, the view's left edge and whether it plays; null with no waveform. */
    currentPlace() {
      const peaks = getWaveform();
      if (!peaks) {
        return null;
      }
      const view = peaks.views.getView("zoomview");
      return {
        time: peaks.player.getCurrentTime() || 0,
        viewStart: view ? view.getStartTime() : 0,
        playing: isPlaying(),
      };
    },
    /** Puts a new waveform where the previous one was (currentPlace); the zoom is already kept by createWaveform. */
    restorePlace(place) {
      const peaks = getWaveform();
      if (!place || !peaks) {
        return;
      }
      const duration = peaks.player.getDuration() || 0;
      const time = Math.min(place.time, duration);
      // While it plays, the song has gone on under the new waveform
      if (time > 0 && !isPlaying()) {
        peaks.player.seek(time);
      }
      const view = peaks.views.getView("zoomview");
      if (view && place.viewStart > 0) {
        view.setStartTime(Math.min(place.viewStart, duration));
      }
    },

    rerenderInstrument(){
      this.refreshSheetDisplay();
      this.notesRevision++;

      const peaks = getWaveform();
      if (!peaks) {
        return;
      }

      peaks.points.removeAll();

      const syncPoints = projectStore.getMultiSyncPoints() || [];
      const syncPointsToAdd = syncPoints.map((value, index) => ({
        id: `sync-${index}`,
        time: value.start,
        labelText: "",
        color: SYNC_POINT_COLOR,
        editable: true,
      }));
      if (syncPointsToAdd.length) {
        peaks.points.add(syncPointsToAdd);
      }

      // Beats are drawn on the notes canvas (drawBeatsOnCanvas): hundreds of Peaks point markers made
      // every track switch slow.
      this.drawNotesOnCanvas();
      this.metronome.refreshBeats();
    },
    /** Drum hit row in the 300 px note area: one lane per kit piece, the kick at the bottom (drums/drumHits.js DRUM_PIECES). */
    drumNoteRow(piece) {
      const laneHeight = Math.floor(NOTE_AREA_HEIGHT / DRUM_PIECES.length);
      const lane = Math.max(0, DRUM_PIECES.indexOf(piece));
      return { top: NOTE_AREA_HEIGHT - (lane + 1) * laneHeight + 1, height: laneHeight - 2 };
    },
    /** Pitch row in the 300 px note area, the piano's range A0..C8. */
    pitchNoteRow(midi) {
      const height = Math.floor(NOTE_AREA_HEIGHT / (PIANO_MAX_MIDI - PIANO_MIN_MIDI + 1));
      return { top: Math.trunc(NOTE_AREA_HEIGHT - (midi - PIANO_MIN_MIDI + 1) * height), height };
    },
    setupCanvasOverlay() {
      const peaks = getWaveform();
      const canvasEl = this.$refs.notesCanvas;
      if (!peaks || !canvasEl) {
        return;
      }
      canvasEl.style.pointerEvents = "none";
      this.notesCanvasEl = canvasEl;
      this.notesCanvasContext = canvasEl.getContext("2d");

      this.attachWaveformResizeObserver();

      this.attachWaveformListeners(peaks);
      this.attachWaveformWheelListener();
      this.drawNotesOnCanvas();
    },
    drawNotesOnCanvas() {
      const peaks = getWaveform();
      if (!peaks || !this.notesCanvasContext) {
        return;
      }
      const ctx = this.notesCanvasContext;
      const canvasEl = this.notesCanvasEl;
      if (!canvasEl) {
        return;
      }

      const view = peaks.views.getView("zoomview");
      if (!view) {
        ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
        this.setNotesHidden(false);
        return;
      }

      const duration = peaks.player.getDuration();
      if (!duration) {
        ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
        this.setNotesHidden(false);
        return;
      }

      const startTime = view.getStartTime();
      const endTime = view.getEndTime();
      const timeSpan = endTime - startTime;
      if (timeSpan <= 0) {
        ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
        this.setNotesHidden(false);
        return;
      }

      const container = this.$refs.zoomviewContainer;
      if (!container) {
        return;
      }
      const width = container.clientWidth;
      const height = container.clientHeight;

      if (!width || !height) {
        return;
      }

      const devicePixelRatio = window.devicePixelRatio || 1;
      canvasEl.width = width * devicePixelRatio;
      canvasEl.height = height * devicePixelRatio;
      canvasEl.style.width = `${width}px`;
      canvasEl.style.height = `${height}px`;
      canvasEl.style.transform = "";
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.scale(devicePixelRatio, devicePixelRatio);

      ctx.clearRect(0, 0, width, height);

      const pixelsPerSecond = width / timeSpan;
      this.drawBeatsOnCanvas(ctx, startTime, endTime, pixelsPerSecond, height);

      const instruments = projectStore.getInstruments();
      const instrument = instruments[this.selectedInstrument];
      if (!instrument || !instrument.notes) {
        this.setNotesHidden(false);
        return;
      }

      // The part's colour at 65 % (a6): the waveform stays readable under the notes.
      ctx.fillStyle = `${instrumentColor(instrument.type)}a6`;
      const isDrums = instrument.type === INSTRUMENT_TYPE.DRUMS;

      instrument.notes.forEach((value) => {
        value.g.forEach((noteValue) => {
          const noteEnd = noteValue.time + noteValue.duration;
          if (noteEnd < startTime || noteValue.time > endTime) {
            return;
          }
          const x = (noteValue.time - startTime) * pixelsPerSecond;
          // A drum hit has no length: a short mark, not its notated duration.
          const widthPx = isDrums
            ? Math.max(Math.min(0.04 * pixelsPerSecond, 8), 2)
            : Math.max(noteValue.duration * pixelsPerSecond, 1);
          const row = isDrums ? this.drumNoteRow(noteValue.piece) : this.pitchNoteRow(noteValue.midi);
          ctx.fillRect(x, row.top, widthPx, row.height);
        });
      });
      this.setNotesHidden(false);
    },
    /** Beat lines in the visible window, the first beat of each group darker (were Peaks points before). */
    drawBeatsOnCanvas(ctx, startTime, endTime, pixelsPerSecond, height) {
      const groups = projectStore.getBeats() || [];
      const strong = new Path2D();
      const weak = new Path2D();
      groups.forEach((beatsGroup) => {
        (beatsGroup?.data || []).forEach((beatTime, index) => {
          if (beatTime < startTime || beatTime > endTime) {
            return;
          }
          const x = Math.round((beatTime - startTime) * pixelsPerSecond) + 0.5;
          const path = index ? weak : strong;
          path.moveTo(x, 0);
          path.lineTo(x, height);
        });
      });
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(211,211,211,0.3)";
      ctx.stroke(weak);
      ctx.strokeStyle = "rgba(100,100,100,0.3)";
      ctx.stroke(strong);
    },
    // Peaks.js sizes its Konva stages once at init; refit them whenever the wrapper resizes
    // (window resize, drawer toggle, column reflow), then redraw the notes canvas.
    attachWaveformResizeObserver() {
      const wrapper = this.$refs.waveformWrapper;
      if (this.waveformResizeObserver || !wrapper || typeof ResizeObserver === "undefined") {
        return;
      }
      this.waveformResizeObserver = new ResizeObserver(() => {
        if (this.waveformResizeFrame) {
          return;
        }
        this.waveformResizeFrame = requestAnimationFrame(() => {
          this.waveformResizeFrame = null;
          this.fitWaveformToContainer();
        });
      });
      this.waveformResizeObserver.observe(wrapper);
    },
    removeWaveformResizeObserver() {
      if (this.waveformResizeFrame) {
        cancelAnimationFrame(this.waveformResizeFrame);
        this.waveformResizeFrame = null;
      }
      if (this.waveformResizeObserver) {
        this.waveformResizeObserver.disconnect();
        this.waveformResizeObserver = null;
      }
    },
    fitWaveformToContainer() {
      const peaks = getWaveform();
      if (!peaks) {
        return;
      }
      const view = peaks.views.getView("zoomview");
      if (view) {
        view.fitToContainer();
      }
      const scrollbar = peaks.views.getScrollbar();
      if (scrollbar) {
        scrollbar.fitToContainer();
      }
      this.scheduleZoomRedraw();
      this.updateLaneWindow();
    },
    clearCanvasOverlay() {
      if (this.notesCanvasContext && this.notesCanvasEl) {
        const canvas = this.notesCanvasEl;
        this.notesCanvasContext.clearRect(0, 0, canvas.width, canvas.height);
      }
      this.removeWaveformWheelListener();
      this.removeWaveformListeners();
    },
    attachWaveformListeners(peaks) {
      if (!peaks) {
        return;
      }
      this.removeWaveformListeners();

      const handleViewUpdate = () => {
        this.scheduleZoomRedraw();
        this.updateLaneWindow();
      };
      const handleZoomUpdate = () => {
        this.syncZoomFromPeaks();
        this.scheduleZoomRedraw();
        this.updateLaneWindow();
      };

      peaks.on("zoomview.update", handleViewUpdate);
      peaks.on("zoom.update", handleZoomUpdate);

      this._peaksListenerRef = peaks;
      this.waveformListeners = [
        { event: "zoomview.update", handler: handleViewUpdate },
        { event: "zoom.update", handler: handleZoomUpdate },
      ];
    },
    removeWaveformListeners() {
      const peaks = this._peaksListenerRef || getWaveform();
      if (peaks && this.waveformListeners && this.waveformListeners.length) {
        this.waveformListeners.forEach((entry) => {
          try {
            peaks.off(entry.event, entry.handler);
          } catch (err) {
            console.warn(err);
          }
        });
      }
      this.waveformListeners = [];
      this._peaksListenerRef = null;
    },
    attachWaveformWheelListener() {
      this.removeWaveformWheelListener();
      const container = this.$refs.zoomviewContainer;
      if (!container) {
        return;
      }
      const handleWheel = (event) => {
        if (!event.ctrlKey && !event.metaKey) {
          return;
        }
        const delta = -event.deltaY || 0;
        const fallbackDelta = delta !== 0 ? delta : (-event.deltaX || 0);
        if (!fallbackDelta) {
          return;
        }
        event.preventDefault();
        const nextZoom = Math.min(ZOOM_SLIDER_MAX, Math.max(1, this.zoom + fallbackDelta * 0.5));
        if (Math.abs(nextZoom - this.zoom) < 0.01) {
          return;
        }
        this.zoom = nextZoom;
      };
      container.addEventListener("wheel", handleWheel, { passive: false });
      this.waveformWheelCleanup = () => {
        container.removeEventListener("wheel", handleWheel);
        this.waveformWheelCleanup = null;
      };
    },
    removeWaveformWheelListener() {
      if (this.waveformWheelCleanup) {
        this.waveformWheelCleanup();
        this.waveformWheelCleanup = null;
      }
    },
    syncZoomFromPeaks() {
      const peaks = getWaveform();
      const view = peaks && peaks.views.getView("zoomview");
      const duration = peaks && peaks.player.getDuration();
      if (!view || !Number.isFinite(duration) || duration <= 0) {
        return;
      }
      const visibleSec = view.getEndTime() - view.getStartTime();
      const sliderValue = sliderFromVisibleSeconds(visibleSec, duration);
      if (Math.abs(sliderValue - this.zoom) < 0.35) {
        return;
      }
      this.syncingZoomFromPeaks = true;
      this.zoom = sliderValue;
      this.$nextTick(() => {
        this.syncingZoomFromPeaks = false;
      });
    },
    setNotesHidden(isHidden) {
      this.notesHidden = isHidden;
      if (this.notesCanvasEl) {
        this.notesCanvasEl.style.opacity = isHidden ? "0" : "1";
      }
    },
    /** The lanes follow the waveform's visible window (once per frame at most). */
    updateLaneWindow() {
      if (this.laneWindowFrame) return;
      this.laneWindowFrame = requestAnimationFrame(() => {
        this.laneWindowFrame = 0;
        const view = getWaveform()?.views.getView("zoomview");
        if (!view) return;
        this.viewStart = view.getStartTime();
        this.viewEnd = view.getEndTime();
      });
    },
    /** A click on a lane makes its track or part the active one. */
    /**
     * A click only picks: a picked part stays picked (sync needs one). A click on lyrics opens
     * their panel.
     */
    selectLane(row) {
      if (row.active) return;
      if (row.kind === "audio") {
        projectStore.setActiveAudioId(row.index);
      } else if (row.kind === "part") {
        projectStore.setActiveInstrumentId(row.index);
      } else if (row.kind === "lyrics") {
        this.$emit("edit-lyrics", row.index);
      }
    },
    playheadTime() {
      return this.playTime;
    },
    /**
     * The lyrics panel opened: the click and the part fall silent, the singing's own track is heard and shown, close
     * enough to see single lines. leaveLyrics puts back what the user did not change meanwhile.
     */
    enterLyrics() {
      const { volInstrument, volMetronome, zoom } = this;
      this.clearPicks();
      this.volInstrument = 0;
      this.volMetronome = 0;
      this.beforeLyrics = { volInstrument, volMetronome, zoom, zoomSet: null, audio: this.selectedAudio, audioSet: -1 };
      this.zoomToLyrics();
      // Without a vocal track any will do: with none picked there is nothing to hear.
      const track = this.lyricsVocalTrack > -1 ? this.lyricsVocalTrack : Math.max(0, this.selectedAudio);
      if (track < projectStore.getAudioCount()) this.showVocalTrack(track);
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    /** Once the song's length is known, and again between lines and words; a zoom of the user's own stays. */
    zoomToLyrics() {
      const before = this.beforeLyrics;
      // Peaks rounds the window a little, so the slider may stand a touch off.
      if (!before || !(this.duration > 0) || (before.zoomSet !== null && Math.abs(this.zoom - before.zoomSet) >= 1)) return;
      const most = this.lyricsEditor.byWords ? LYRIC_WORDS_VIEW_SECONDS : LYRICS_VIEW_SECONDS;
      const seconds = Math.min(most, visibleSecondsFromSlider(before.zoom, this.duration));
      const zoom = sliderFromVisibleSeconds(seconds, this.duration);
      if (Math.abs(zoom - this.zoom) >= 1) {
        this.zoom = zoom;
        // At once: another track's waveform takes the place of this one with its view.
        this.applyPeaksZoomFromSlider();
      }
      before.zoomSet = this.zoom;
    },
    leaveLyrics() {
      const before = this.beforeLyrics;
      this.beforeLyrics = null;
      if (!before) return;
      if (this.volInstrument === 0) this.volInstrument = before.volInstrument;
      if (this.volMetronome === 0) this.volMetronome = before.volMetronome;
      // Peaks rounds the window a little, so the slider may stand a touch off.
      if (before.zoomSet !== null && Math.abs(this.zoom - before.zoomSet) < 1) this.zoom = before.zoom;
      if (before.audioSet > -1 && this.selectedAudio === before.audioSet && before.audio > -1 && before.audio < projectStore.getAudioCount()) {
        projectStore.setActiveAudioId(before.audio);
      }
    },
    showVocalTrack(track) {
      if (track === this.selectedAudio) return;
      this.beforeLyrics.audioSet = track;
      projectStore.setActiveAudioId(track);
    },
    /** A click on a line in the lane: the panel opens with it, or picks it. */
    pickLyricLine(track, line) {
      openLyrics(track, line);
    },
    changeLyricLine({ index, start, end }) {
      editLyrics((track) => setLineTiming(track, index, start, end));
      Object.assign(this.lyricsEditor, { lineIndex: index, lastTimed: -1 });
    },
    /** The border between two words of the picked line was dragged. */
    moveLyricWord({ index, syllable, time }) {
      editLyrics((track) => moveSyllableStart(track, index, syllable, time));
      this.lyricsEditor.lastTimed = -1;
    },
    /** A click beside the lines: the playhead goes there; with the panel closed (or on another track) it opens. */
    lyricsGapClick(track, time) {
      if (this.lyricsEditor.open && this.lyricsEditor.trackIndex === track) this.seekTo(time);
      else openLyrics(track);
    },
    /** Double click: the lane's settings, like its pencil (lyrics already open on a click). */
    openLane(row) {
      if (row.kind === "audio" || row.kind === "part") this.$emit(row.editEvent, row.index);
      else if (row.kind === "presets") this.$emit("edit-instrument", row.index);
    },
    showNotice(text) {
      this.notice = { open: true, text };
    },
    /** The time under a point of the waveform (clamped to the view and the song), null without a waveform. */
    waveformTimeAt(clientX) {
      const container = this.$refs.zoomviewContainer;
      const span = this.viewEnd - this.viewStart;
      if (!container || !(span > 0)) return null;
      const rect = container.getBoundingClientRect();
      if (!(rect.width > 0)) return null;
      const x = Math.min(Math.max(clientX - rect.left, 0), rect.width);
      const time = this.viewStart + (x / rect.width) * span;
      return Math.min(Math.max(time, 0), this.duration || time);
    },
    /**
     * Shift + drag on the waveform picks a fragment (owner 2026-12-06). The press never reaches Peaks, so it neither
     * seeks nor scrolls; a plain drag still scrolls and a click still seeks.
     */
    onFragmentPointerDown(event) {
      if (!event.shiftKey || event.button !== 0 || !this.hasWaveform || this.fragmentBusy) return;
      if (event.target?.closest?.(".waveform-fragment-bar")) return;
      const anchor = this.waveformTimeAt(event.clientX);
      if (anchor === null) return;
      event.preventDefault();
      event.stopPropagation();
      this.fragmentDrag = { anchor };
      this.fragment = { start: anchor, end: anchor };
      const move = (e) => {
        const time = this.waveformTimeAt(e.clientX);
        if (time !== null) this.fragment = { start: Math.min(anchor, time), end: Math.max(anchor, time) };
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        this.fragmentDrag = null;
        if (this.fragment && this.fragment.end - this.fragment.start < MIN_FRAGMENT_SECONDS) this.fragment = null;
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    },
    /** The mouse events of a Shift + drag (or Shift + click) stay away from Peaks: no seek. */
    swallowFragmentClick(event) {
      if (event.target?.closest?.(".waveform-fragment-bar")) return;
      if (event.shiftKey || this.fragmentDrag) event.stopPropagation();
    },
    /** "Move to": the picked fragment's sound leaves the active track for `target` (AudioTrackEditService). */
    async moveFragment(target) {
      if (!this.fragment || this.fragmentBusy) return;
      const { start, end } = this.fragment;
      this.fragmentBusy = true;
      try {
        const moved = await moveAudioFragment({ from: this.selectedAudio, to: target.index, start, end });
        if (!moved) {
          this.showNotice(this.$t("lanes.fragment.changed"));
          return;
        }
        this.fragment = null;
        // Parts over either track measured their loudness on the old sound.
        refreshLinkedLoudnessCurves();
        this.showNotice(this.$t("lanes.fragment.moved", { track: target.title }));
      } catch (error) {
        console.error("Moving the fragment failed:", error);
        this.showNotice(this.$t("lanes.fragment.failed", { error: error?.message || String(error) }));
      } finally {
        this.fragmentBusy = false;
      }
    },
    /** Ctrl+Z: the last fragment move goes back. */
    undoFragmentMove() {
      const result = undoAudioEdit();
      if (result === "undone") {
        refreshLinkedLoudnessCurves();
        this.showNotice(this.$t("lanes.fragment.undone"));
      } else if (result === "changed") {
        this.showNotice(this.$t("lanes.fragment.undoChanged"));
      }
    },
    formatTime(seconds) {
      const value = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
      const minutes = Math.floor(value / 60);
      const rest = value - minutes * 60;
      // m:ss.s with the language's decimal separator (a comma in uk / de / es / fr / ru).
      return `${minutes}:${rest.toFixed(1).padStart(4, "0").replace(".", decimalSeparator())}`;
    },
    /**
     * Space plays / pauses; with light blocks picked Delete removes them and Esc un-picks them; S splits the lights at
     * the playhead.
     * Not while typing or with a dialog open.
     */
    onKeyDown(event) {
      const target = event.target;
      const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      // Ctrl+Z (Cmd+Z): the last fragment move; typing undo stays with the text fields.
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === "KeyZ" && !typing) {
        if (projectStore.canUndoAudio() && !document.querySelector(".v-overlay--active:not(.v-snackbar)")) {
          event.preventDefault();
          this.undoFragmentMove();
        }
        return;
      }
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName))) return;
      // A dialog or menu is open (a notice at the bottom is not: it would block S right after a button that says what it did)
      if (document.querySelector(".v-overlay--active:not(.v-snackbar)")) return;
      if (event.code === "Escape" && this.fragment && !this.fragmentBusy) {
        this.fragment = null;
        return;
      }
      if (event.code === "Space") {
        if (!this.hasWaveform && !this.playing) return;
        event.preventDefault();
        this.playPause();
      } else if ((event.code === "Delete" || event.code === "Backspace") && this.pickedPresetBlocks.length) {
        event.preventDefault();
        this.removePickedPresetBlocks();
      } else if ((event.code === "Delete" || event.code === "Backspace") && this.pickedLights.length) {
        event.preventDefault();
        this.removeLightBlocks();
      } else if (event.code === "KeyS") {
        event.preventDefault();
        if (this.pickedPresetBlocks.length) this.splitPresetsAtPlayhead();
        else this.splitLightsAtPlayhead();
      } else if (event.code === "Escape" && (this.lightSelection.length || this.presetSelection.indices.length)) {
        this.clearPicks();
      }
    },
    /** A click in a light or preset lane's gap: nothing picked any more, and the playhead goes there. */
    lightGapClick(time) {
      this.clearPicks();
      this.seekTo(time);
    },
    clearPicks() {
      this.lightSelection = [];
      this.presetSelection = { part: -1, indices: [] };
    },
    selectedLightIndices(channel) {
      return this.lightSelection.filter((item) => item.channel === channel).map((item) => item.index);
    },
    /** A click on a light block: pick it alone, or with Shift add / take it away. */
    selectLightBlock(channel, { index, add }) {
      const picked = this.lightSelection.some((item) => item.channel === channel && item.index === index);
      this.presetSelection = { part: -1, indices: [] };
      if (!add) this.lightSelection = [{ channel, index }];
      else if (picked) this.lightSelection = this.lightSelection.filter((item) => !(item.channel === channel && item.index === index));
      else this.lightSelection = [...this.lightSelection, { channel, index }];
    },
    /** Writes `channel`'s blocks (the store normalizes them) and picks block `select`. */
    changeLightBlocks(channel, { blocks, select }) {
      projectStore.updateMeta({ lights: { ...this.lights, [channel]: { blocks } } });
      this.lightSelection = Number.isInteger(select) ? [{ channel, index: select }] : [];
    },
    /** A change from the panel, for every picked block. */
    patchLightBlocks(patch) {
      const lights = JSON.parse(JSON.stringify(this.lights));
      this.pickedLights.forEach(({ channel, index }) => Object.assign(lights[channel].blocks[index], patch));
      projectStore.updateMeta({ lights });
    },
    /** S / Split: the blocks under the playhead split there, on the picked blocks' lanes, or on all three. */
    splitLightsAtPlayhead() {
      const channels = this.pickedLights.length ? [...new Set(this.pickedLights.map((item) => item.channel))] : LIGHT_CHANNELS;
      const lights = { ...this.lights };
      const selection = [];
      channels.forEach((channel) => {
        const split = splitLightBlock(lights[channel].blocks, this.playTime);
        if (!split) return;
        lights[channel] = { blocks: split.blocks };
        selection.push({ channel, index: split.index });
      });
      if (!selection.length) {
        this.showNotice(this.$t("lights.nothingToSplit"));
        return;
      }
      projectStore.updateMeta({ lights });
      this.lightSelection = selection;
    },
    /** The picked blocks go: their time is dark. */
    removeLightBlocks() {
      const gone = new Set(this.pickedLights.map(({ channel, index }) => `${channel}:${index}`));
      const lights = { ...this.lights };
      LIGHT_CHANNELS.forEach((channel) => {
        lights[channel] = { blocks: lights[channel].blocks.filter((_, index) => !gone.has(`${channel}:${index}`)) };
      });
      projectStore.updateMeta({ lights });
      this.lightSelection = [];
    },
    /** A song colour clicked with nothing picked: every block in it is picked, to change them together. */
    pickLightColor(hex) {
      this.presetSelection = { part: -1, indices: [] };
      const selection = [];
      LIGHT_CHANNELS.forEach((channel) => {
        this.lights[channel].blocks.forEach((block, index) => {
          if (block.color === hex) selection.push({ channel, index });
        });
      });
      this.lightSelection = selection;
    },
    /** The cover's colours become the song's: its first colour takes the cover's first, and so on. */
    async lightPaletteFromCover() {
      const cover = projectStore.getCoverImage();
      if (!cover) return;
      const colors = await extractAndAssignColors(cover);
      if (colors.palette?.length) projectStore.updateMeta({ lights: recolorLights(this.lights, colors.palette) });
    },
    /** LIGHTS -> From song sections: a block per section on every channel, primary and secondary swap in a chorus. */
    applyLightsFromSections() {
      const sections = this.songSectionList;
      if (!sections.length) return;
      projectStore.updateMeta({ lights: lightsFromSections(this.lights, sections) });
      this.lightSelection = [];
      this.showNotice(this.$t("lights.fromSectionsDone", { count: sections.length }, sections.length));
    },
    onSectionAction(row) {
      if (row.action === "lights-from-sections") this.applyLightsFromSections();
      else this.$emit(row.action);
    },
    selectedPresetIndices(part) {
      return this.presetSelection.part === part ? this.presetSelection.indices : [];
    },
    /** A click on a preset block: pick it alone, or with Shift add / take it away (one part at a time). */
    selectPresetBlock(part, { index, add }) {
      this.lightSelection = [];
      const indices = this.presetSelection.part === part ? this.presetSelection.indices : [];
      if (!add) this.presetSelection = { part, indices: [index] };
      else if (indices.includes(index)) this.presetSelection = { part, indices: indices.filter((item) => item !== index) };
      else this.presetSelection = { part, indices: [...indices, index] };
    },
    /** Writes part `part`'s switches from `blocks` and picks `select` (block indices). */
    writePresetBlocks(part, blocks, select = []) {
      const instrument = projectStore.getInstruments()[part];
      if (!instrument) return;
      projectStore.setInstrumentPresets(part, presetsFromBlocks(instrument.presets, blocks));
      this.presetSelection = select.length ? { part, indices: select } : { part: -1, indices: [] };
    },
    changePresetBlocks(part, { blocks, select }) {
      this.writePresetBlocks(part, blocks, Number.isInteger(select) ? [select] : []);
    },
    setPickedPreset(preset) {
      const { part, indices } = this.presetSelection;
      this.writePresetBlocks(part, setPresetOfBlocks(presetBlocks(this.presetPanelPresets), indices, preset), indices);
    },
    splitPresetsAtPlayhead() {
      const { part } = this.presetSelection;
      const split = splitPresetBlock(presetBlocks(this.presetPanelPresets), this.playTime, this.duration || Infinity);
      if (!split) {
        this.showNotice(this.$t("presetLane.nothingToSplit"));
        return;
      }
      this.writePresetBlocks(part, split.blocks, [split.index]);
    },
    /** The picked blocks go: the block before each plays on. */
    removePickedPresetBlocks() {
      const { part, indices } = this.presetSelection;
      this.writePresetBlocks(part, removePresetBlocks(presetBlocks(this.presetPanelPresets), indices));
    },
    /** A switch at every song section start, each keeping the preset that plays there. */
    presetsAtSections(part) {
      const instrument = projectStore.getInstruments()[part];
      if (!instrument || !this.songSectionList.length) return;
      const before = presetBlocks(instrument.presets);
      const after = presetBlocksAtSections(before, this.songSectionList);
      this.writePresetBlocks(part, after);
      const added = after.length - before.length;
      this.showNotice(added ? this.$t("presetLane.atSectionsDone", { count: added }, added) : this.$t("presetLane.atSectionsNone"));
    },
    /** The playhead goes there (a click in a lane's gap, the lyrics panel). */
    seekTo(time) {
      const peaks = getWaveform();
      if (!peaks) return;
      const to = Math.min(time, peaks.player.getDuration() || time);
      peaks.player.seek(to);
      this.revealTime(to);
    },
    /** Scrolls the waveform and the lanes to a time that is out of the window on screen. */
    revealTime(time) {
      const view = getWaveform()?.views.getView("zoomview");
      if (!view) return;
      const [from, to] = [view.getStartTime(), view.getEndTime()];
      if (time < from || time > to) view.setStartTime(Math.max(0, time - (to - from) * 0.15));
    },
    /** Header -> Lights, checklist -> Lights: the LIGHTS lanes come into view. */
    revealLights() {
      this.$refs.lightPanel?.$el?.scrollIntoView({ behavior: "smooth", block: "center" });
    },
    scheduleZoomRedraw() {
      if (this.zoomDebounceTimer) {
        clearTimeout(this.zoomDebounceTimer);
      }
      this.setNotesHidden(true);
      this.zoomDebounceTimer = setTimeout(() => {
        this.zoomDebounceTimer = null;
        this.drawNotesOnCanvas();
      }, 100);
    }
  },
  mounted() {
    if (this.selectedInstrument > -1) {
      this.refreshSheetDisplay();
    }
    window.addEventListener("keydown", this.onKeyDown);
    // The time and the play button follow the player itself: a seek while paused, a pause from the lyrics panel.
    const syncTime = () => {
      this.playTime = songPlayer.currentTime();
    };
    const syncState = () => {
      this.playing = songPlayer.isPlaying();
    };
    const removals = [
      ...["timeupdate", "seeked", "canplay"].map((name) => songPlayer.on(name, syncTime)),
      ...["play", "pause", "ended"].map((name) => songPlayer.on(name, syncState)),
    ];
    this.detachMediaListeners = () => removals.forEach((remove) => remove());
  },
  beforeUnmount() {
    window.removeEventListener("keydown", this.onKeyDown);
    this.detachMediaListeners?.();
    if (this.laneWindowFrame) cancelAnimationFrame(this.laneWindowFrame);
    this.revokeSheetImageUrls();
    if (this.zoomApplyTimer) {
      clearTimeout(this.zoomApplyTimer);
      this.zoomApplyTimer = null;
    }
    destroyWaveform();
    this.removeWaveformResizeObserver();
    this.removeWaveformWheelListener();
    this.removeWaveformListeners();
    if (this.zoomDebounceTimer) {
      clearTimeout(this.zoomDebounceTimer);
      this.zoomDebounceTimer = null;
    }
    this.piano.dispose();
    this.metronome.dispose();
  }

}));
</script>

<style>
.editor-main {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

/* ---- Transport ---- */
/* Stays under the header while the sheet scrolls: play and sync are always at hand. */
.transport {
  position: sticky;
  top: 72px;
  z-index: 5;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
  padding: 10px 14px;
  background: rgba(30, 26, 25, 0.88);
  backdrop-filter: blur(16px);
}
.transport__play {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: var(--lt-paint);
  color: #fff;
  box-shadow: 0 6px 22px rgba(207, 0, 49, 0.3);
  transition: filter var(--lt-fast) var(--lt-ease), transform var(--lt-fast) var(--lt-ease), box-shadow var(--lt-fast) var(--lt-ease);
}
.transport__play:hover:not(:disabled) {
  filter: brightness(1.15);
  transform: scale(1.04);
  box-shadow: 0 6px 28px rgba(207, 0, 49, 0.45);
}
.transport__play:disabled {
  opacity: 0.35;
  cursor: default;
}
.transport__time {
  min-width: 118px;
  font-variant-numeric: tabular-nums;
}
.transport__now {
  font-size: 26px;
  font-weight: 700;
  letter-spacing: 0.02em;
}
.transport__total {
  margin-left: 4px;
  font-size: 15px;
  color: var(--lt-text-faint);
}
.transport__group {
  display: flex;
  align-items: center;
  gap: 6px;
}
.transport__zoom {
  width: 170px;
}
.transport__zoom .v-slider {
  flex: 1;
}
.transport__icon {
  color: var(--lt-text-faint);
}
.transport__clear {
  color: var(--lt-text-faint) !important;
}
.transport__spacer {
  flex: 1;
}
.transport__volumes {
  display: flex;
  gap: 10px;
}
.transport__volume {
  display: flex;
  flex-direction: column;
  width: 76px;
}
.transport__volume .lt-caption {
  font-size: 10px;
  margin-bottom: -6px;
}

/* ---- Lanes ---- */
.lanes {
  position: relative;
  display: grid;
  grid-template-columns: 210px minmax(0, 1fr);
  grid-auto-rows: auto;
  overflow: hidden;
  padding-bottom: 6px;
}
.lanes__section {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px 4px;
}
.lane__head,
.lane__body {
  cursor: pointer;
  transition: background-color var(--lt-fast) var(--lt-ease);
}
.lane__head {
  grid-column: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 0 4px 0 14px;
  border-right: 1px solid var(--lt-line);
}
.lane__body {
  grid-column: 2;
  position: relative;
  min-width: 0;
}
.lane__head.lane--audio,
.lane__body.lane--audio {
  height: 52px;
}
.lane__head.lane--audio.is-active {
  height: 262px;
}
.lane__head.lane--part,
.lane__body.lane--part {
  height: 44px;
}
.lane__head.lane--lyrics,
.lane__body.lane--lyrics {
  height: 36px;
}
/* Being timed: taller, room to drag the lines */
.lane__head.lane--lyrics.is-active,
.lane__body.lane--lyrics.is-active {
  height: 48px;
}
.lane__body.lane--lyrics.is-active {
  cursor: default;
}
/* A part's preset lane sits under it, indented, in its colour (docs/flows/preset-lanes.md) */
.lane__head.lane--presets,
.lane__body.lane--presets {
  height: 30px;
}
.lane__head.lane--presets {
  padding-left: 32px;
}
.lane__head.lane--presets .lane__dot {
  width: 6px;
  height: 6px;
  background: color-mix(in srgb, var(--lane-color) 60%, transparent);
}
.lane__head.lane--presets .lane__names {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.lane__head.lane--presets .lane__name {
  font-size: 13px;
}
.lane__head.lane--presets .lane__edit {
  opacity: 0.8;
}
.lane__body.lane--presets {
  cursor: default;
}
.lane__head.lane--light,
.lane__body.lane--light {
  height: 40px;
}
/* A light lane's dot is the channel's light at the playhead */
.lane__head.lane--light .lane__dot {
  background: var(--lane-color);
  box-shadow: 0 0 8px var(--lane-color);
}
.lane__body.lane--light {
  cursor: default;
}
.lane__head:hover,
.lane__head:hover + .lane__body,
.lane__body:hover {
  background: rgba(255, 255, 255, 0.04);
}
.lane__head.is-active,
.lane__body.is-active {
  background: rgba(207, 0, 49, 0.08);
}
.lane__dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.2);
  transition: background var(--lt-fast) var(--lt-ease), box-shadow var(--lt-fast) var(--lt-ease);
}
.lane__head.is-active .lane__dot {
  background: var(--lt-paint);
  box-shadow: 0 0 10px rgba(207, 0, 49, 0.7);
}
/* A part wears its instrument's colour (`--lane-color`), picked or not; only the audio lanes keep the paint. */
.lane__head.lane--part .lane__dot {
  background: var(--lane-color);
}
.lane__head.lane--part.is-active .lane__dot {
  box-shadow: 0 0 10px var(--lane-color);
}
.lane__head.lane--part.is-active,
.lane__body.lane--part.is-active {
  background: color-mix(in srgb, var(--lane-color) 12%, transparent);
}
.lane__names {
  flex: 1;
  min-width: 0;
}
.lane__hint {
  max-width: 180px;
  font-size: 11px;
  line-height: 1.3;
  color: var(--lt-text-faint);
}
.waveform-fragment {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 3;
  pointer-events: none;
  background: rgba(207, 0, 49, 0.18);
  border-left: 1px solid var(--lt-paint-right);
  border-right: 1px solid var(--lt-paint-right);
}
.waveform-fragment-bar {
  position: absolute;
  top: 6px;
  z-index: 4;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 4px 4px 10px;
  background: var(--lt-card-solid);
  border: 1px solid var(--lt-line-strong);
  border-radius: var(--lt-radius);
}
.waveform-fragment-bar__time {
  font-size: 13px;
  color: var(--lt-text);
  white-space: nowrap;
}
.lane__tools {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  margin-top: 10px;
}
/* "Merge tracks" is wider than the lane head in half of the languages: it wraps instead of leaving its frame */
.lane__tools .v-btn {
  max-width: 100%;
  height: auto;
  min-height: 28px;
  padding: 4px 8px;
}
.lane__tools .v-btn .v-btn__content {
  white-space: normal;
  text-align: start;
  line-height: 1.2;
}
.lane__name {
  font-size: 15px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--lt-text-dim);
}
.lane__head.is-active .lane__name {
  color: #fff;
  font-weight: 700;
}
.lane__sub {
  font-size: 12px;
  color: var(--lt-text-faint);
  white-space: nowrap;
}
.lane__edit {
  opacity: 0;
  transition: opacity var(--lt-fast) var(--lt-ease);
}
.lane__head:hover .lane__edit,
.lane__head.is-active .lane__edit {
  opacity: 0.8;
}
.lane__waveform {
  grid-column: 2;
  min-width: 0;
  height: 262px;
  background: rgba(207, 0, 49, 0.08);
}
.lanes__pick {
  grid-column: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  color: var(--lt-text-faint);
  font-size: 15px;
  letter-spacing: 0.04em;
  background: linear-gradient(90deg, transparent, rgba(0, 0, 0, 0.35), transparent);
}
.lanes__playhead-layer {
  grid-column: 2;
  position: relative;
  pointer-events: none;
  z-index: 3;
}
.lanes__playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: rgba(255, 255, 255, 0.55);
  box-shadow: 0 0 6px rgba(255, 255, 255, 0.4);
}

/* ---- The active waveform (Peaks) ---- */
.waveform-wrapper {
  position: relative;
  overflow: hidden;
  height: 100%;
  transition: opacity 0.2s var(--lt-ease);
}
.waveform-wrapper.is-loading {
  opacity: 0.35;
}
.waveform-main {
  position: relative;
  height: 240px;
}
#zoomview-container {
  height: 100%;
}
.waveform-scrollbar {
  width: 100%;
  height: 22px;
  box-sizing: border-box;
}
.waveform-notes-canvas {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  opacity: 1;
  transition: opacity 0.15s ease;
  z-index: 2;
}

/* ---- Sheet ---- */
.sheet {
  display: flex;
  justify-content: center;
  padding: 18px 0;
  overflow-x: auto;
}
.sheet__pages {
  position: relative;
  width: 1024px;
  line-height: 0;
}
.sheet__page {
  display: block;
  width: 1024px;
}
.cursor {
  position: absolute;
  width: 30px;
  border-radius: 4px;
  background: linear-gradient(90deg, rgba(130, 0, 130, 0.45), rgba(207, 0, 49, 0.45));
  transition: left 0.03s linear;
}
</style>
