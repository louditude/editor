<template>
  <v-dialog v-model="isVisible" max-width="800px" :persistent="saving">
    <v-card>
      <v-card-title>{{ $t("editPart.title") }}</v-card-title>
      <v-card-text>
        <v-select
            :label="$t('editPart.type')"
            :items="instrumentTypes"
            v-model="type"
            item-title="text"
            item-value="value"
            outlined
            disabled
        ></v-select>
        <v-text-field
            :label="$t('editPart.name')"
            v-model="name"
            outlined
        ></v-text-field>

        <v-select
            :label="$t('editPart.difficulty')"
            :items="difficultyLevels"
            v-model="difficulty"
            item-title="text"
            item-value="value"
            outlined
        ></v-select>
        <!-- The part's note speed on the game's 3D highway (utils/noteSpeed.js, game ADR 0121); drums have no highway -->
        <div v-if="type !== INSTRUMENT_TYPE.DRUMS" class="mb-4">
          <label class="text-caption d-block">{{ $t("editPart.noteSpeed") }}</label>
          <v-slider
              v-model="noteSpeedPercent"
              :min="NOTE_SPEED.min * 100"
              :max="NOTE_SPEED.max * 100"
              :step="NOTE_SPEED.step * 100"
              color="primary"
              hide-details
              density="compact"
          >
            <template #append>
              <span class="text-caption" style="min-width:76px;text-align:right;display:inline-block">{{ $t("editPart.levelPercent", { value: noteSpeedPercent }) }}</span>
              <v-btn
                  size="small"
                  variant="text"
                  :disabled="noteSpeedPercent === 100"
                  @click="noteSpeedPercent = 100"
              >{{ $t("editPart.levelPercent", { value: 100 }) }}</v-btn>
            </template>
          </v-slider>
          <div class="text-caption">{{ $t("editPart.noteSpeedHelp") }}</div>
        </div>
        <GuitarTuningSelector v-if="type === 2 || type === 1"
                              :type="type"
                              :tuning="tuning"
                              :currentCapo="capo"
                              :currentBaseFrequency="hz"
                              @update="tuningUpdate"
        ></GuitarTuningSelector>
        <v-btn
            v-if="type === INSTRUMENT_TYPE.GUITAR"
            variant="outlined"
            class="mb-4"
            :disabled="saving"
            @click="showGeneratePiano = true"
        >
          <v-icon start icon="mdi-piano"></v-icon>
          {{ $t("pianoPart.button") }}
        </v-btn>
        <GeneratePianoPart
            :visible="showGeneratePiano"
            :instrument-index="instrumentIndex"
            @close="showGeneratePiano = false"
            @generated="onPianoGenerated"
        />
        <!-- Hands of a keys part (notes' `hand`, game ADR 0080) -->
        <div v-if="type === INSTRUMENT_TYPE.PIANO" class="mb-4">
          <div class="text-body-2 font-weight-medium mb-1">{{ $t("editPart.hands.title") }}</div>
          <div class="text-caption mb-2">
            {{ handCounts.right && handCounts.left
              ? $t("editPart.hands.summary", { right: handCounts.right, left: handCounts.left })
              : $t("editPart.hands.none") }}
          </div>
          <div class="text-caption mb-2">{{ $t("editPart.hands.help") }}</div>
          <v-btn
              variant="outlined"
              class="mr-2 mb-2"
              :disabled="saving || !handCounts.right || !handCounts.left"
              @click="queueHandsAction('swap')"
          >
            <v-icon start icon="mdi-swap-horizontal"></v-icon>
            {{ $t("editPart.hands.swap") }}
          </v-btn>
          <v-btn
              variant="outlined"
              class="mb-2"
              :disabled="saving"
              :title="$t('editPart.hands.splitHelp')"
              @click="queueHandsAction('splitByPitch')"
          >
            <v-icon start icon="mdi-arrow-split-vertical"></v-icon>
            {{ $t("editPart.hands.splitByPitch") }}
          </v-btn>
          <div class="text-caption">{{ $t("editPart.hands.splitHelp") }}</div>
          <div v-if="handsActions.length" class="text-caption text-warning">{{ $t("editPart.hands.pending") }}</div>
        </div>

        <!-- Presets Section (drum parts have no tone presets) -->
        <!-- Presets, folded by default (owner, 2026-11-18): the summary names them -->
        <template v-if="hasPresets">
        <v-divider class="my-4"></v-divider>
        <AdvancedSection :key="`presets-${openCount}`" :label="$t('editPart.presets')" :summary="presetsSummary">
        <h3 class="text-h6">{{ $t("editPart.presetTiming") }}</h3>
        <p class="text-body-2 mb-3">
          {{ $t("editPart.presetTimingHelp") }}
        </p>
        <v-select
            v-model="audioPreviewSelection"
            :items="previewAudioItems"
            item-title="text"
            item-value="value"
            :label="$t('editPart.previewTrack')"
            outlined
            :disabled="previewAudioItems.length === 1 && previewAudioItems[0].value === -1"
        ></v-select>
        <audio
            v-if="audioPreviewUrl"
            ref="audioPreviewPlayer"
            class="mt-2 w-100"
            :src="audioPreviewUrl"
            controls
        ></audio>
        <div v-else class="text-caption mt-2">
          {{ $t("editPart.loadTrackForCapture") }}
        </div>

        <v-divider class="my-4"></v-divider>
        <div
            v-for="(preset, index) in presets"
            :key="index"
            class="mb-4"
        >
          <v-card outlined class="pa-4">
            <div class="d-flex justify-space-between align-center mb-2">
              <span class="text-subtitle-1">{{ $t("editPart.presetHeading", { n: index + 1 }) }}</span>
              <v-btn
                  icon
                  size="small"
                  color="red"
                  @click="removePreset(index)"
              >
                <v-icon icon="mdi-delete"></v-icon>
              </v-btn>
            </div>
            <v-text-field
                :label="$t('editPart.presetName')"
                v-model="preset.name"
                outlined
                class="mb-3"
            ></v-text-field>
            <PresetChainEditor
                v-model="preset.code"
                :instrument-type="type"
                class="mb-3"
                @template-preset="onTemplatePreset(preset, $event)"
            />
            <div class="mb-3">
              <div class="text-body-2 font-weight-medium mb-2">{{ $t("editPart.timestamps") }}</div>
              <div v-if="preset.timestamps.length" class="d-flex flex-wrap">
                <v-chip
                    v-for="(timestamp, tsIndex) in preset.timestamps"
                    :key="`${index}-${tsIndex}`"
                    class="mr-2 mb-2"
                    closable
                    @close="removeTimestamp(index, timestamp)"
                >
                  {{ formatTimestamp(timestamp) }}
                </v-chip>
              </div>
              <div v-else class="text-caption">{{ $t("editPart.noTimestamps") }}</div>
            </div>
            <div class="d-flex flex-wrap align-center">
              <v-text-field
                  v-model="preset.newTimestamp"
                  :label="$t('editPart.addTimestampManually')"
                  outlined
                  type="number"
                  step="0.01"
                  class="mr-2 mb-2 flex-grow-1"
              ></v-text-field>
              <v-btn
                  color="primary"
                  variant="outlined"
                  class="mb-2 mr-2"
                  @click="addTimestampFromInput(index)"
              >
                {{ $t("editPart.addTimestamp") }}
              </v-btn>
              <v-btn
                  class="mb-2"
                  variant="text"
                  :disabled="!audioPreviewUrl"
                  @click="captureTimestamp(index)"
              >
                {{ $t("editPart.captureFromPlayer") }}
              </v-btn>
            </div>
            <div v-if="preset.newTimestampError" class="text-caption text-error">
              {{ preset.newTimestampError }}
            </div>
          </v-card>
        </div>
        <v-btn
            color="primary"
            variant="outlined"
            @click="addPreset"
            class="mt-2"
        >
          <v-icon left icon="mdi-plus"></v-icon>
          {{ $t("editPart.addPreset") }}
        </v-btn>
        </AdvancedSection>
        </template>
        <!-- Open by default (owner, 2026-11-18) -->
        <AdvancedSection :key="`advanced-${openCount}`" default-open>
          <v-select
              :label="$t('editPart.audioReferences')"
              :items="audioOptions"
              item-title="text"
              item-value="value"
              v-model="audioIds"
              multiple
              chips
              closable-chips
              clearable
              :hint="$t('editPart.audioReferencesHint')"
              persistent-hint
              outlined
          ></v-select>

          <!-- Loudness curve (instrument target for the game's auto-leveling): guitar and bass only, the game never
               levels keys or drums (isLeveledInstrumentType) -->
          <div v-if="isLeveled" class="mt-2 mb-2">
            <div class="d-flex align-center mb-1">
              <span class="text-body-2 font-weight-medium">{{ $t("editPart.loudnessCurve") }}</span>
              <v-spacer></v-spacer>
              <span v-if="loudnessCurveInfo" class="text-caption mr-3">{{ loudnessCurveInfo }}</span>
              <v-btn
                  size="small"
                  variant="outlined"
                  :loading="loudnessBusy"
                  :disabled="loudnessBusy || !hasAnalyzableAudio"
                  @click="generateLoudnessCurve"
              >
                <v-icon start icon="mdi-chart-bell-curve-cumulative"></v-icon>
                {{ loudnessCurve ? $t("editPart.regenerateCurve") : $t("editPart.generateCurve") }}
              </v-btn>
            </div>
            <canvas
                ref="loudnessCanvas"
                width="752"
                height="140"
                style="width:100%;height:140px;background:#1e1e1e;border-radius:4px;display:block;"
            ></canvas>
            <div v-if="loudnessError" class="text-caption text-error mt-1">{{ loudnessError }}</div>
            <div v-else-if="isFallbackAnalysis" class="text-caption mt-1">
              {{ $t("editPart.curveFallback", { lufs: FALLBACK_TARGET_LUFS }) }}
            </div>
            <div v-else-if="!hasAnalyzableAudio" class="text-caption mt-1">
              {{ $t("editPart.curveNeedsAudio") }}
            </div>
            <div v-else class="text-caption mt-1">
              {{ $t("editPart.curveExplained") }}
            </div>
            <div v-if="loudnessCurve" class="text-caption mt-1" style="opacity:0.7">
              {{ $t("editPart.curveDashed") }}
            </div>

            <!-- The part's hand adjustment of the game's leveling target (utils/loudnessAdjust.js) -->
            <div class="mt-3">
              <label class="text-caption d-block">{{ $t("editPart.levelOffset") }}</label>
              <v-slider
                  v-model="levelOffsetDb"
                  :min="LOUDNESS_ADJUST_OFFSET.min"
                  :max="LOUDNESS_ADJUST_OFFSET.max"
                  :step="LOUDNESS_ADJUST_OFFSET.step"
                  color="primary"
                  hide-details
                  density="compact"
                  @update:model-value="drawLoudnessCurveSoon"
              >
                <template #append>
                  <span class="text-caption" style="min-width:76px;text-align:right;display:inline-block">{{ $t("editPart.levelDb", { value: formatSigned(levelOffsetDb) }) }}</span>
                </template>
              </v-slider>
              <div class="d-flex align-center mt-1">
                <v-switch
                    :model-value="manualLevel"
                    color="orange"
                    hide-details
                    density="compact"
                    class="flex-grow-0 mr-4"
                    :label="$t('editPart.manualLevel')"
                    @update:model-value="setManualLevel"
                ></v-switch>
                <v-slider
                    v-model="manualLufs"
                    :min="LOUDNESS_ADJUST_MANUAL.min"
                    :max="LOUDNESS_ADJUST_MANUAL.max"
                    :step="LOUDNESS_ADJUST_MANUAL.step"
                    :disabled="!manualLevel"
                    color="orange"
                    hide-details
                    density="compact"
                    @update:model-value="drawLoudnessCurveSoon"
                >
                  <template #append>
                    <span class="text-caption" style="min-width:76px;text-align:right;display:inline-block">{{ $t("editPart.levelLufs", { value: formatNumber(manualLufs, 1) }) }}</span>
                  </template>
                </v-slider>
              </div>
              <label class="text-caption d-block mt-1" :class="{ 'text-disabled': !manualLevel }">{{ $t("editPart.manualMix") }}</label>
              <v-slider
                  v-model="manualMixPercent"
                  :min="0"
                  :max="100"
                  :step="5"
                  :disabled="!manualLevel"
                  color="orange"
                  hide-details
                  density="compact"
                  @update:model-value="drawLoudnessCurveSoon"
              >
                <template #append>
                  <span class="text-caption" style="min-width:76px;text-align:right;display:inline-block">{{ $t("editPart.levelPercent", { value: manualMixPercent }) }}</span>
                </template>
              </v-slider>
              <div class="text-caption mt-1">{{ $t("editPart.levelExplained") }}</div>
            </div>
          </div>
        </AdvancedSection>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn :disabled="saving" @click="cancel">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="red" :disabled="saving" @click="deleteInstrument">{{ $t("common.delete") }}</v-btn>
        <v-btn color="primary" :loading="saving" @click="saveInstrument">{{ $t("common.save") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore, normalizeInstrumentAudioIds } from "@/store/project";
import { INSTRUMENT_TYPE, isLeveledInstrumentType } from "@/constants/instrumentTypes";
import { decimalSeparator, formatNumber } from "@/i18n";
import GuitarTuningSelector from "@/components/GuitarTuningSelector.vue";
import PresetChainEditor from "@/components/PresetChainEditor.vue";
import AdvancedSection from "@/components/AdvancedSection.vue";
import { TEMPLATES_VERSION, isTemplatePresetName, templateCodeHash } from "@/songsterr/tones";
import GeneratePianoPart from "@/components/Modals/GeneratePianoPart.vue";
import { countHands, HAND_SPLIT_MIDI } from "@/services/pianoPart/hands";
import { askQuestion } from "@/services/askQuestion";
import {
  FALLBACK_TARGET_LUFS,
  generateInstrumentLoudnessCurve,
  resolveAnalysisAudioIds,
} from "@/utils/loudnessAnalysis";
import {
  DEFAULT_MANUAL_LUFS,
  LOUDNESS_ADJUST_MANUAL,
  LOUDNESS_ADJUST_OFFSET,
  adjustedLufs,
  normalizeLoudnessAdjust,
} from "@/utils/loudnessAdjust";
import { NOTE_SPEED, normalizeNoteSpeed } from "@/utils/noteSpeed";

function slugifyPresetCode(value, fallback) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) {
      const slug = trimmed
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      if (slug) {
        return slug;
      }
    }
  }
  return fallback;
}

export default {
  components: { GuitarTuningSelector, PresetChainEditor, AdvancedSection, GeneratePianoPart },
  emits: ["close", "open-part"],
  props: {
    instrumentIndex: Number,
    visible: Boolean,
  },
  data() {
    return {
      isVisible: this.visible,
      type: null,
      audioIds: [],
      difficulty: 0,
      name: "",
      hz: [],
      tuning: [],
      capo: 0,
      presets: [],
      audioPreviewSelection: -1,
      audioPreviewUrl: null,
      loudnessCurve: null,
      loudnessCurveSource: [],
      loudnessBusy: false,
      saving: false,
      loudnessError: "",
      // The part's loudnessAdjust (utils/loudnessAdjust.js), edited here and stored on Save.
      levelOffsetDb: 0,
      manualLevel: false,
      manualLufs: DEFAULT_MANUAL_LUFS,
      manualMixPercent: 100,
      // The part had no loudnessAdjust when the window opened: the manual level starts from the curve's average.
      manualLufsUnset: true,
      // The part's note speed in percent (utils/noteSpeed.js), stored on Save.
      noteSpeedPercent: 100,
      showGeneratePiano: false,
      // Hand edits made on Save, in order ("swap" / "splitByPitch"): Cancel leaves the notes alone.
      handsActions: [],
      // Counts the window's openings: the Presets and Advanced sections start folded / open again each time.
      openCount: 0,
      FALLBACK_TARGET_LUFS,
      INSTRUMENT_TYPE,
      LOUDNESS_ADJUST_OFFSET,
      LOUDNESS_ADJUST_MANUAL,
      NOTE_SPEED,
    };
  },
  computed: {
    /** Guitar and bass: the game levels them, so the loudness curve and the level adjustment are shown and saved. */
    isLeveled() {
      return isLeveledInstrumentType(this.type);
    },
    instrumentTypes() {
      return [
        { text: this.$t("editPart.types.piano"), value: INSTRUMENT_TYPE.PIANO },
        { text: this.$t("editPart.types.guitar"), value: INSTRUMENT_TYPE.GUITAR },
        { text: this.$t("editPart.types.bass"), value: INSTRUMENT_TYPE.BASS },
        { text: this.$t("editPart.types.drums"), value: INSTRUMENT_TYPE.DRUMS },
      ];
    },
    /** The manifest's `difficulty` 0-4 (editPart.difficulty names them). */
    difficultyLevels() {
      return [
        { text: this.$t("editPart.difficultyLevels.veryEasy"), value: 0 },
        { text: this.$t("editPart.difficultyLevels.easy"), value: 1 },
        { text: this.$t("editPart.difficultyLevels.medium"), value: 2 },
        { text: this.$t("editPart.difficultyLevels.hard"), value: 3 },
        { text: this.$t("editPart.difficultyLevels.expert"), value: 4 },
      ];
    },
    /** Notes per hand after the queued hand edits. */
    handCounts() {
      const notes = projectStore._instruments[this.instrumentIndex]?.notes;
      let counts = countHands(notes);
      this.handsActions.forEach((action) => {
        if (action === "swap") {
          counts = { right: counts.left, left: counts.right };
        } else if (action === "splitByPitch") {
          counts = { right: 0, left: 0 };
          (notes || []).forEach((group) => (group?.g || []).forEach((note) => {
            if (Number(note?.midi) >= HAND_SPLIT_MIDI) counts.right += 1;
            else counts.left += 1;
          }));
          if (!counts.right || !counts.left) counts = { right: 0, left: 0 };
        }
      });
      return counts;
    },
    /** The folded Presets section's summary: the presets' names. */
    presetsSummary() {
      return this.presets.map((preset, index) => (preset.name || "").trim() || `Preset ${index + 1}`).join(", ");
    },
    /** Drum parts play no tone preset chain. */
    hasPresets() {
      return this.type !== INSTRUMENT_TYPE.DRUMS;
    },
    audioOptions() {
      const out = [];
      projectStore._audios.forEach((audio, index) => {
        out.push({
          text: audio.description || this.$t("editTrack.fallbackName", { n: index + 1 }),
          value: index,
        });
      });
      return out;
    },
    previewAudioItems() {
      const items = [];
      projectStore._audios.forEach((audio, index) => {
        if (audio?.file instanceof Blob) {
          items.push({ text: audio.description || this.$t("editTrack.fallbackName", { n: index + 1 }), value: index });
        }
      });
      if (!items.length) {
        return [{ text: this.$t("editPart.noPreviewTracks"), value: -1 }];
      }
      return items;
    },
    isFallbackAnalysis() {
      return this.audioIds.length === 0 && projectStore._audios.some((a) => a?.file instanceof Blob);
    },
    hasAnalyzableAudio() {
      return this.analysisAudioIds().some((id) => projectStore._audios[id]?.file instanceof Blob);
    },
    /** The values as the store keeps them. */
    loudnessAdjust() {
      return normalizeLoudnessAdjust({
        offsetDb: this.levelOffsetDb,
        manual: this.manualLevel,
        manualLufs: this.manualLufs,
        manualMix: this.manualMixPercent / 100,
      });
    },
    /** Average of the curve's values, LUFS; null without a curve. */
    curveAverageLufs() {
      const valid = (this.loudnessCurve?.lufs || []).filter((v) => v != null);
      return valid.length ? valid.reduce((sum, v) => sum + v, 0) / valid.length : null;
    },
    loudnessCurveInfo() {
      const c = this.loudnessCurve;
      if (!c || !Array.isArray(c.lufs) || !c.lufs.length) {
        return "";
      }
      const valid = c.lufs.filter((v) => v != null);
      if (!valid.length) {
        return this.$t("editPart.curveNoSignal");
      }
      const avg = valid.reduce((sum, v) => sum + v, 0) / valid.length;
      const dur = c.durationSec || c.lufs.length * (c.step || 0.5);
      const mm = Math.floor(dur / 60);
      const ss = String(Math.round(dur % 60)).padStart(2, "0");
      return `${this.$t("editPart.curveAverage", { value: formatNumber(avg, 1) })} · ${mm}:${ss}`;
    },
  },
  watch: {
    visible(val) {
      this.isVisible = val;
      if (val) {
        const instrument = projectStore._instruments[this.instrumentIndex];
        if (!instrument) {
          return;
        }
        this.audioIds = [...normalizeInstrumentAudioIds(instrument)];
        this.name = instrument.name;
        this.difficulty = instrument.difficulty;
        this.type = instrument.type;
        this.hz = instrument.hz;
        // A copy: the tuning selector edits it in place, and Cancel must leave the project alone.
        this.tuning = Array.isArray(instrument.tuning) ? [...instrument.tuning] : instrument.tuning;
        this.capo = instrument.capo;
        this.preparePresetsForEditing(instrument.presets);
        this.pickInitialAudioPreview();
        this.loudnessCurve = instrument.loudnessCurve || null;
        this.loudnessCurveSource = Array.isArray(instrument.loudnessCurveSource)
          ? [...instrument.loudnessCurveSource]
          : [];
        this.loudnessError = "";
        const adjust = normalizeLoudnessAdjust(instrument.loudnessAdjust);
        this.levelOffsetDb = adjust.offsetDb;
        this.manualLevel = adjust.manual;
        this.manualLufs = adjust.manualLufs;
        this.manualMixPercent = Math.round(adjust.manualMix * 100);
        this.manualLufsUnset = !instrument.loudnessAdjust;
        this.noteSpeedPercent = Math.round(normalizeNoteSpeed(instrument.noteSpeed) * 100);
        this.handsActions = [];
        this.openCount += 1;
        this.$nextTick(() => this.drawLoudnessCurve());
      } else {
        this.revokeAudioPreviewUrl();
      }
    },
    isVisible(val) {
      if (!val) {
        this.revokeAudioPreviewUrl();
        this.$emit("close");
      }
    },
    audioPreviewSelection() {
      this.updateAudioPreviewUrl();
    },
  },
  methods: {
    cancel() {
      this.$emit("close");
    },
    /** The new piano part opens in this window (this part's unsaved edits are dropped, the dialog says so). */
    onPianoGenerated(index) {
      this.showGeneratePiano = false;
      this.revokeAudioPreviewUrl();
      this.$emit("open-part", index);
    },
    /** Turning the manual level on the first time starts it where the part is (the curve's average + offset). */
    setManualLevel(on) {
      this.manualLevel = Boolean(on);
      if (this.manualLevel && this.manualLufsUnset && this.curveAverageLufs != null) {
        const step = LOUDNESS_ADJUST_MANUAL.step;
        const value = Math.round((this.curveAverageLufs + this.levelOffsetDb) / step) * step;
        this.manualLufs = Math.min(LOUDNESS_ADJUST_MANUAL.max, Math.max(LOUDNESS_ADJUST_MANUAL.min, value));
      }
      this.manualLufsUnset = false;
      this.drawLoudnessCurveSoon();
    },
    formatSigned(value) {
      return (value > 0 ? "+" : value < 0 ? "\u2212" : "") + formatNumber(Math.abs(value), 1);
    },
    formatNumber,
    drawLoudnessCurveSoon() {
      this.$nextTick(() => this.drawLoudnessCurve());
    },
    queueHandsAction(action) {
      this.handsActions = [...this.handsActions, action];
    },
    analysisAudioIds() {
      return resolveAnalysisAudioIds(this.audioIds, projectStore._audios);
    },
    gatherAnalysisBlobs() {
      return this.analysisAudioIds()
        .map((id) => projectStore._audios[id]?.file)
        .filter((file) => file instanceof Blob);
    },
    curveSourceStale() {
      const cur = this.analysisAudioIds();
      const src = Array.isArray(this.loudnessCurveSource) ? this.loudnessCurveSource : [];
      if (!this.loudnessCurve) {
        return cur.length > 0;
      }
      if (cur.length !== src.length) {
        return true;
      }
      return cur.some((id, i) => id !== src[i]);
    },
    async generateLoudnessCurve() {
      this.loudnessError = "";
      if (!this.gatherAnalysisBlobs().length) {
        this.loudnessError = this.$t("editPart.errors.noAudioToAnalyze");
        return;
      }
      this.loudnessBusy = true;
      try {
        const { loudnessCurve, loudnessCurveSource } = await generateInstrumentLoudnessCurve(
          this.audioIds,
          projectStore._audios
        );
        this.loudnessCurve = loudnessCurve;
        this.loudnessCurveSource = loudnessCurveSource;
        this.$nextTick(() => this.drawLoudnessCurve());
      } catch (error) {
        this.loudnessError = error?.message || this.$t("editPart.errors.analysisFailed");
        console.error("Loudness analysis failed:", error);
      } finally {
        this.loudnessBusy = false;
      }
    },
    drawLoudnessCurve() {
      const canvas = this.$refs.loudnessCanvas;
      if (!canvas) {
        return;
      }
      const ctx = canvas.getContext("2d");
      const W = canvas.width;
      const H = canvas.height;
      const PAD_L = 28;
      ctx.clearRect(0, 0, W, H);

      const TOP = -6;
      const BOT = -40;
      const yFor = (l) => H - ((l - BOT) / (TOP - BOT)) * H;

      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.fillStyle = "rgba(255,255,255,0.5)";
      ctx.lineWidth = 1;
      ctx.font = "10px sans-serif";
      for (let l = TOP; l >= BOT; l -= 6) {
        const y = yFor(l);
        ctx.beginPath();
        ctx.moveTo(PAD_L, y);
        ctx.lineTo(W, y);
        ctx.stroke();
        ctx.fillText(String(l), 2, y + 3);
      }

      const adjust = this.loudnessAdjust;
      const manualMix = adjust.manual ? adjust.manualMix : 0;
      // The manual level: a constant line (orange) across the graph, also without a curve.
      if (adjust.manual) {
        const y = yFor(Math.max(BOT, Math.min(TOP, adjust.manualLufs)));
        ctx.strokeStyle = `rgba(255,152,0,${0.45 + 0.55 * manualMix})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(PAD_L, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }

      const c = this.loudnessCurve;
      if (!c || !Array.isArray(c.lufs) || !c.lufs.length) {
        return;
      }
      const n = c.lufs.length;
      const held = Array.isArray(c.held) ? c.held : null;
      const xFor = (i) => PAD_L + (W - PAD_L) * (n > 1 ? i / (n - 1) : 0);
      const clampL = (v) => Math.max(BOT, Math.min(TOP, v));

      const strokeCurve = (valueAt, color, heldColor, width) => {
        ctx.lineWidth = width;
        for (let i = 1; i < n; i++) {
          const v0 = c.lufs[i - 1];
          const v1 = c.lufs[i];
          if (v0 == null || v1 == null) {
            continue;
          }
          // Held (filled-over-silence) segments are drawn dimmer/dashed.
          const isHeld = held ? held[i - 1] && held[i] : false;
          ctx.strokeStyle = isHeld ? heldColor : color;
          ctx.setLineDash(isHeld ? [4, 4] : []);
          ctx.beginPath();
          ctx.moveTo(xFor(i - 1), yFor(clampL(valueAt(v0))));
          ctx.lineTo(xFor(i), yFor(clampL(valueAt(v1))));
          ctx.stroke();
        }
        ctx.setLineDash([]);
      };
      // Moved by the offset: the measured curve stays as a faint line under it.
      if (adjust.offsetDb !== 0) {
        strokeCurve((v) => v, "rgba(79,195,247,0.3)", "rgba(79,195,247,0.15)", 1);
      }
      strokeCurve((v) => v + adjust.offsetDb, "#4fc3f7", "rgba(79,195,247,0.35)", 2);
      // Between the curve and the manual level: what the game aims at (white).
      if (manualMix > 0 && manualMix < 1) {
        strokeCurve((v) => adjustedLufs(v, adjust), "rgba(255,255,255,0.9)", "rgba(255,255,255,0.4)", 2);
      }
    },
    tuningUpdate(value) {
      this.tuning = value.tuning;
      // An emptied field gave NaN (saved as null). A4 (hz) is the song's, set in Song info (game ADR 0088): kept as is.
      const capo = parseInt(value.capo, 10);
      this.capo = Number.isFinite(capo) && capo >= 0 && capo <= 24 ? capo : 0;
    },
    async deleteInstrument() {
      const sure = await askQuestion({
        message: this.$t("editPart.confirmDelete"),
        confirm: this.$t("editPart.deletePartButton"),
        cancel: this.$t("editPart.keepPartButton"),
      });
      if (!sure) {
        return;
      }

      const isLastInstrument = projectStore.getInstruments().length === 1;
      const hasScoreFile = Boolean(projectStore.getScoreFile());

      // Ask about the score file before anything is deleted: this window would render a part that
      // is gone while the question is open. Only asked when the last part goes.
      const shouldRemoveFile = isLastInstrument && hasScoreFile && await askQuestion({
        message: this.$t("editPart.confirmRemoveScore"),
        confirm: this.$t("editPart.removeScoreButton"),
        cancel: this.$t("editPart.keepScoreButton"),
      });

      projectStore.deleteInstrument(this.instrumentIndex);
      projectStore.activeInstrument = -1;
      if (shouldRemoveFile) {
        projectStore.setScoreFile(null);
      }

      this.revokeAudioPreviewUrl();
      this.$emit("close");
    },
    /**
     * A keys preset or a guitar / bass template picked in the preset editor: the preset takes its name when it had a
     * default or a template's name, and the template link the Songsterr import writes (tools/preset-refresh); keys
     * Custom drops the link.
     */
    onTemplatePreset(preset, picked) {
      const kept = { ...(preset.kept || {}) };
      delete kept.template;
      delete kept.templateVersion;
      delete kept.templatePedals;
      delete kept.templateHash;
      if (picked) {
        const name = (preset.name || "").trim();
        if (!name || /^Preset \d+$/.test(name) || isTemplatePresetName(name)) preset.name = picked.name;
        Object.assign(kept, {
          template: picked.key,
          templateVersion: TEMPLATES_VERSION,
          templatePedals: [],
          templateHash: templateCodeHash(preset.code),
        });
      }
      preset.kept = kept;
    },
    addPreset() {
      this.presets.push(this.buildDefaultPreset(this.presets.length));
    },
    removePreset(index) {
      this.presets.splice(index, 1);
      if (!this.presets.length && this.hasPresets) {
        this.addPreset();
      }
    },
    addTimestampFromInput(index) {
      const preset = this.presets[index];
      if (!preset) {
        return;
      }

      preset.newTimestampError = "";
      const parsed = Number(preset.newTimestamp);
      if (!Number.isFinite(parsed)) {
        preset.newTimestampError = this.$t("editPart.errors.invalidSeconds");
        return;
      }

      const changed = this.appendTimestamp(preset, parsed);
      if (!changed) {
        preset.newTimestampError = this.$t("editPart.errors.timestampExists");
        return;
      }

      preset.newTimestamp = "";
    },
    captureTimestamp(index) {
      const preset = this.presets[index];
      if (!preset) {
        return;
      }
      preset.newTimestampError = "";

      if (!this.audioPreviewUrl) {
        preset.newTimestampError = this.$t("editPart.errors.selectTrackToCapture");
        return;
      }

      const player = this.$refs.audioPreviewPlayer;
      if (!player || !Number.isFinite(player.currentTime)) {
        preset.newTimestampError = this.$t("editPart.errors.playerNotReady");
        return;
      }

      const changed = this.appendTimestamp(preset, player.currentTime);
      if (!changed) {
        preset.newTimestampError = this.$t("editPart.errors.timestampExists");
      }
    },
    removeTimestamp(presetIndex, timestampValue) {
      const preset = this.presets[presetIndex];
      if (!preset) {
        return;
      }
      const targetIndex = preset.timestamps.findIndex((value) => value === timestampValue);
      if (targetIndex === -1) {
        return;
      }
      preset.timestamps.splice(targetIndex, 1);
    },
    formatTimestamp(value) {
      if (!Number.isFinite(value)) {
        return String(value);
      }
      const rounded = Math.round(value * 1000) / 1000;
      return rounded.toFixed(3).replace(/\.0+$/, "").replace(/\.([1-9]+)0+$/, ".$1").replace(".", decimalSeparator());
    },
    async saveInstrument() {
      if (this.saving) return;
      // The part being edited: the dialog may be closed (Esc) while the curve below is measured.
      const instrumentIndex = this.instrumentIndex;
      this.saving = true;
      try {
        // Refresh the loudness curve if the audio selection changed since it was generated.
        if (this.isLeveled && this.curveSourceStale() && this.gatherAnalysisBlobs().length) {
          await this.generateLoudnessCurve();
        }
      } finally {
        this.saving = false;
      }
      if (!this.isVisible || instrumentIndex !== this.instrumentIndex) return;
      const sanitizedPresets = this.preparePresetsForSaving();
      projectStore.updateInstrument(
        instrumentIndex,
        this.name,
        this.difficulty,
        this.audioIds,
        this.tuning,
        this.hz,
        this.capo,
        sanitizedPresets,
        // Keys and drums keep no curve and no adjustment (the game never levels them)
        this.isLeveled ? this.loudnessCurve : null,
        this.isLeveled ? this.loudnessCurveSource : [],
        this.isLeveled ? this.loudnessAdjust : null,
        this.noteSpeedPercent / 100
      );
      this.handsActions.forEach((action) => projectStore.editInstrumentHands(instrumentIndex, action));
      this.handsActions = [];
      this.$emit("close");
    },
    preparePresetsForEditing(rawPresets) {
      const list = Array.isArray(rawPresets) ? rawPresets : [];
      const mapped = list.map((preset, index) => {
        const name = typeof preset?.name === "string" && preset.name.trim() ? preset.name.trim() : `Preset ${index + 1}`;
        const code = typeof preset?.code === "string" ? preset.code : "";
        // Fields this dialog does not edit (the template link `template*`, `loudness`) go back unchanged
        // on Save: dropped, tools/preset-refresh could no longer update the preset from its template.
        // eslint-disable-next-line no-unused-vars
        const { name: _name, timestamps: _timestamps, code: _code, ...kept } = preset && typeof preset === "object" ? preset : {};
        return {
          name,
          timestamps: this.sanitizeTimestamps(preset?.timestamps),
          code,
          kept,
          newTimestamp: "",
          newTimestampError: "",
        };
      });

      if (!mapped.length && this.hasPresets) {
        mapped.push(this.buildDefaultPreset(0));
      }

      this.presets = mapped;
    },
    preparePresetsForSaving() {
      if (!this.hasPresets) {
        return [];
      }
      return this.presets.map((preset, index) => {
        const name = preset.name && preset.name.trim() ? preset.name.trim() : `Preset ${index + 1}`;
        const code = typeof preset.code === "string" && preset.code.trim() ? preset.code.trim() : "";
        return {
          ...(preset.kept || {}),
          name,
          timestamps: this.sanitizeTimestamps(preset.timestamps),
          code,
        };
      });
    },
    buildDefaultPreset(index) {
      const baseName = `Preset ${index + 1}`;
      return {
        name: baseName,
        timestamps: [],
        code: "",
        newTimestamp: "",
        newTimestampError: "",
      };
    },
    sanitizeTimestamps(list) {
      if (!Array.isArray(list)) {
        return [];
      }
      const numbers = list
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value) && value >= 0)
        .map((value) => Math.round(value * 1000) / 1000)
        .sort((a, b) => a - b);
      const unique = [];
      numbers.forEach((value) => {
        if (!unique.length || unique[unique.length - 1] !== value) {
          unique.push(value);
        }
      });
      return unique;
    },
    appendTimestamp(preset, value) {
      const next = this.sanitizeTimestamps([...preset.timestamps, value]);
      const changed = next.length !== preset.timestamps.length;
      preset.timestamps = next;
      return changed;
    },
    pickInitialAudioPreview() {
      const selectable = this.previewAudioItems.filter((item) => item.value !== -1);
      if (!selectable.length) {
        this.audioPreviewSelection = -1;
        this.updateAudioPreviewUrl();
        return;
      }
      let preferred = null;
      for (const id of this.audioIds) {
        const found = selectable.find((item) => item.value === id);
        if (found) {
          preferred = found;
          break;
        }
      }
      this.audioPreviewSelection = preferred ? preferred.value : selectable[0].value;
      this.updateAudioPreviewUrl();
    },
    updateAudioPreviewUrl() {
      this.revokeAudioPreviewUrl();
      if (this.audioPreviewSelection < 0) {
        this.audioPreviewUrl = null;
        return;
      }
      const audio = projectStore._audios[this.audioPreviewSelection];
      if (!audio || !(audio.file instanceof Blob)) {
        this.audioPreviewUrl = null;
        return;
      }
      this.audioPreviewUrl = URL.createObjectURL(audio.file);
      this.$nextTick(() => {
        const player = this.$refs.audioPreviewPlayer;
        if (player) {
          player.currentTime = 0;
        }
      });
    },
    revokeAudioPreviewUrl() {
      if (this.audioPreviewUrl) {
        URL.revokeObjectURL(this.audioPreviewUrl);
        this.audioPreviewUrl = null;
      }
    },
  },
  beforeUnmount() {
    this.revokeAudioPreviewUrl();
  },
};
</script>
