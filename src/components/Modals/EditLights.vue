<template>
  <v-dialog v-model="dialogVisible" max-width="960px">
    <v-card>
      <v-card-title>{{ $t("lights.title") }}</v-card-title>
      <v-card-text>
        <!-- Short helper text for beginners -->
        <p class="text-body-2 mb-4">
          {{ $t("lights.intro") }}
        </p>

        <v-container fluid>
          <v-row>
            <v-col
                v-for="track in lightTracks"
                :key="track.key"
                cols="12"
                md="4"
            >
              <v-card outlined class="pa-4 h-100">
                <div class="text-h6 mb-2">{{ $t(track.labelKey) }}</div>

                <div class="mb-4">
                  <div class="text-subtitle-2 mb-2">{{ $t("lights.color") }}</div>
                  <div class="d-flex align-center">
                    <v-menu
                        v-model="trackColorMenus[track.key]"
                        :close-on-content-click="false"
                        max-width="290"
                    >
                      <template #activator="{ props }">
                        <v-btn
                            v-bind="props"
                            variant="outlined"
                            class="mr-3"
                            :style="{ backgroundColor: localLights[track.key].color }"
                        >
                          {{ localLights[track.key].color }}
                        </v-btn>
                      </template>
                      <v-card>
                        <v-color-picker
                            v-model="localLights[track.key].color"
                            mode="hex"
                            dot-size="12"
                            show-swatches
                            @update:modelValue="sanitizeTrackColor(track.key)"
                        ></v-color-picker>
                      </v-card>
                    </v-menu>
                    <span class="text-caption">{{ localLights[track.key].color }}</span>
                  </div>
                  <div class="text-caption text-medium-emphasis mt-1">
                    {{ $t("lights.colorHint") }}
                  </div>
                </div>

                <v-divider class="my-4"></v-divider>

                <div class="text-subtitle-2 mb-2">{{ $t("lights.timeline") }}</div>
                <p class="text-caption mb-3">
                  {{ $t("lights.timelineHint") }}
                </p>

                <div v-if="localLights[track.key].color_timeline.length">
                  <div
                      v-for="(entry, index) in localLights[track.key].color_timeline"
                      :key="`${track.key}-${index}`"
                      class="mb-3"
                  >
                    <v-card outlined class="pa-3">
                      <div class="d-flex flex-column gap-2">
                        <v-text-field
                            :label="$t('lights.timeSeconds')"
                            type="number"
                            step="0.01"
                            v-model.number="entry.time"
                            outlined
                            @blur="sanitizeEntryTime(track.key, index)"
                        ></v-text-field>

                        <v-select
                            :label="$t('lights.source')"
                            :items="sourceItems"
                            item-title="label"
                            item-value="value"
                            v-model="entry.source"
                            outlined
                            @update:modelValue="onEntrySourceChanged(track.key, index)"
                        ></v-select>

                        <v-select
                            :label="$t('lights.sourceOption')"
                            :items="getSourceParamItems(entry.source)"
                            item-title="label"
                            item-value="value"
                            v-model="entry.source_param"
                            outlined
                            clearable
                            :disabled="!hasParamOptions(entry.source)"
                            :hint="$t('lights.sourceOptionHint')"
                            persistent-hint
                        ></v-select>

                        <v-slider
                            v-model="entry.brightness"
                            min="0"
                            max="1"
                            step="0.01"
                            class="mt-2"
                            :label="$t('lights.brightness')"
                            @update:modelValue="sanitizeEntryBrightness(track.key, index)"
                        ></v-slider>
                        <div class="text-caption">
                          {{ $t("lights.percent", { value: Math.round(entry.brightness * 100) }) }}
                        </div>

                        <v-btn
                            icon
                            color="red"
                            :title="$t('lights.removeCue')"
                            @click="removeTimelineEntry(track.key, index)"
                            class="mt-2"
                        >
                          <v-icon icon="mdi-delete"></v-icon>
                        </v-btn>
                      </div>
                    </v-card>
                  </div>
                </div>
                <div v-else class="text-caption mb-3">{{ $t("lights.noCues") }}</div>

                <div class="mt-auto">
                  <v-text-field
                      :label="$t('lights.newTimeSeconds')"
                      type="number"
                      step="0.01"
                      v-model="newEntry[track.key].time"
                      outlined
                      class="mb-3"
                  ></v-text-field>

                  <v-select
                      :label="$t('lights.source')"
                      :items="sourceItems"
                      item-title="label"
                      item-value="value"
                      v-model="newEntry[track.key].source"
                      outlined
                      class="mb-3"
                      @update:modelValue="onNewEntrySourceChanged(track.key)"
                  ></v-select>

                  <v-select
                      :label="$t('lights.sourceOption')"
                      :items="getSourceParamItems(newEntry[track.key].source)"
                      item-title="label"
                      item-value="value"
                      v-model="newEntry[track.key].source_param"
                      outlined
                      clearable
                      :disabled="!hasParamOptions(newEntry[track.key].source)"
                      :hint="$t('lights.sourceOptionHint')"
                      persistent-hint
                      class="mb-3"
                  ></v-select>

                  <v-slider
                      v-model="newEntry[track.key].brightness"
                      min="0"
                      max="1"
                      step="0.01"
                      class="mb-2"
                      :label="$t('lights.brightness')"
                      @update:modelValue="sanitizeNewEntryBrightness(track.key)"
                  ></v-slider>
                  <div class="text-caption mb-2">
                    {{ $t("lights.percent", { value: Math.round(newEntry[track.key].brightness * 100) }) }}
                  </div>

                  <div v-if="errors[track.key]" class="text-caption text-error mb-2">
                    {{ errors[track.key] }}
                  </div>

                  <v-btn
                      variant="outlined"
                      color="primary"
                      @click="addTimelineEntry(track.key)"
                  >
                    {{ $t("lights.addCue") }}
                  </v-btn>
                  <v-btn
                      variant="text"
                      class="ml-2"
                      :disabled="!audioPreviewUrl"
                      @click="captureNewEntryFromPlayer(track.key)"
                  >
                    {{ $t("lights.usePlaybackTime") }}
                  </v-btn>
                </div>
              </v-card>
            </v-col>
          </v-row>
        </v-container>

        <v-card outlined class="pa-4 mt-6">
          <div class="text-subtitle-1 mb-2">{{ $t("lights.preview.title") }}</div>
          <p class="text-caption mb-3">
            {{ $t("lights.preview.hint") }}
          </p>
          <v-select
              :label="$t('lights.preview.track')"
              :items="audioPreviewItems"
              item-title="label"
              item-value="value"
              v-model="audioPreviewSelection"
              outlined
          ></v-select>
          <audio
              v-if="audioPreviewUrl"
              ref="audioPreviewPlayer"
              class="mt-3 w-100"
              :src="audioPreviewUrl"
              controls
          ></audio>
          <div v-else class="text-caption mt-3">
            {{ $t("lights.preview.noTracksHint") }}
          </div>
        </v-card>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn variant="text" @click="closeDialog">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" @click="saveLights">{{ $t("common.save") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { refreshSongLength } from "@/services/SongLengthService";
import { formatNumber } from "@/i18n";

const LIGHT_TRACKS = [
  { key: "primary", labelKey: "lights.tracks.primary" },
  { key: "secondary", labelKey: "lights.tracks.secondary" },
  { key: "accent", labelKey: "lights.tracks.accent" },
];

// The values are saved into the song (the game reads them); only the labels are translated, in sourceItems below.
const SOURCE_ITEMS = [
  { labelKey: "lights.sources.disabled", value: "disabled" },
  { labelKey: "lights.sources.constant", value: "constant" },
  { labelKey: "lights.sources.pulsating", value: "puls" },
  { labelKey: "lights.sources.pulsatingBpm", value: "puls_bpm" },
  { labelKey: "lights.sources.audioChannel", value: "audio_channel" },
  { labelKey: "lights.sources.outputVolume", value: "output_volume" },
];

const STATIC_PARAM_OPTIONS = {
  disabled: [{ labelKey: "lights.sources.disabled", value: "0" }],
  puls: [
    { labelKey: "lights.speeds.verySlow", value: "0" },
    { labelKey: "lights.speeds.slower", value: "1" },
    { labelKey: "lights.speeds.slow", value: "2" },
    { labelKey: "lights.speeds.medium", value: "3" },
    { labelKey: "lights.speeds.fast", value: "4" },
    { labelKey: "lights.speeds.faster", value: "5" },
    { labelKey: "lights.speeds.veryFast", value: "6" },
  ],
  puls_bpm: [
    { labelKey: "lights.beats.every", value: "0" },
    { labelKey: "lights.beats.odd", value: "1" },
    { labelKey: "lights.beats.even", value: "2" },
  ],
  output_volume: [{ labelKey: "lights.sources.outputVolume", value: "0" }],
  constant: [{ labelKey: "lights.sources.constant", value: "0" }],
};

const DEFAULT_BRIGHTNESS = 0.75;

function clampBrightness(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_BRIGHTNESS;
  }
  if (parsed < 0) {
    return 0;
  }
  if (parsed > 1) {
    return 1;
  }
  return parsed;
}

function createEmptyTrack() {
  return {
    color: "#FFFFFF",
    color_timeline: [],
  };
}

function cloneLights(lights) {
  const clone = {
    primary: createEmptyTrack(),
    secondary: createEmptyTrack(),
    accent: createEmptyTrack(),
  };
  if (!lights || typeof lights !== "object") {
    return clone;
  }
  LIGHT_TRACKS.forEach(({ key }) => {
    if (lights[key] && typeof lights[key] === "object") {
      const track = lights[key];
      clone[key] = {
        color: typeof track.color === "string" ? track.color.trim() : "#FFFFFF",
        color_timeline: Array.isArray(track.color_timeline)
          ? track.color_timeline
            .filter((item) => item && typeof item === "object")
            .map((item) => ({
              time: Number.isFinite(item.time) ? item.time : 0,
              source: typeof item.source === "string" ? item.source.trim() : "disabled",
              source_param: typeof item.source_param === "string" ? item.source_param.trim() : "",
              brightness: clampBrightness(item.brightness),
            }))
            .sort((a, b) => a.time - b.time)
          : [],
      };
      return;
    }
    clone[key] = createEmptyTrack();
  });
  return clone;
}

function isValidHexColor(value) {
  return typeof value === "string" && /^#[0-9A-Fa-f]{6}$/.test(value);
}

export default {
  name: "EditLights",
  props: {
    visible: {
      type: Boolean,
      default: false,
    },
  },
  emits: ["update:visible"],
  data() {
    return {
      dialogVisible: false,
      lightTracks: LIGHT_TRACKS,
      localLights: cloneLights(projectStore.getMetaSnapshot().lights),
      newEntry: {
        primary: { time: "", source: "puls", source_param: "0", brightness: DEFAULT_BRIGHTNESS },
        secondary: { time: "", source: "puls", source_param: "3", brightness: DEFAULT_BRIGHTNESS },
        accent: { time: "", source: "audio_channel", source_param: "0", brightness: DEFAULT_BRIGHTNESS },
      },
      errors: {
        primary: "",
        secondary: "",
        accent: "",
      },
      trackColorMenus: {
        primary: false,
        secondary: false,
        accent: false,
      },
      audioPreviewSelection: -1,
      audioPreviewUrl: null,
    };
  },
  watch: {
    visible(value) {
      if (value) {
        this.dialogVisible = true;
        this.loadFromStore();
        this.pickInitialAudioPreview();
        // The cue time limit below is the song length: measured again in case the audio changed (game T-259)
        refreshSongLength();
        return;
      }
      this.dialogVisible = false;
    },
    dialogVisible(value) {
      if (value) {
        this.$emit("update:visible", true);
        return;
      }
      this.$emit("update:visible", false);
      if (!value) {
        this.revokeAudioPreviewUrl();
      }
    },
    audioPreviewSelection() {
      this.updateAudioPreviewUrl();
    },
  },
  computed: {
    sourceItems() {
      return SOURCE_ITEMS.map(({ labelKey, value }) => ({ label: this.$t(labelKey), value }));
    },
    audioTrackItems() {
      return projectStore.getAudios().map((audio, index) => {
        const description = typeof audio.description === "string" && audio.description.trim()
          ? audio.description.trim()
          : this.$t("lights.audioFallback", { n: index + 1 });
        return {
          label: `${description}`,
          value: String(index),
        };
      });
    },
    audioPreviewItems() {
      const items = projectStore.getAudios()
        .map((audio, index) => ({
          label: audio.description && audio.description.trim() ? audio.description.trim() : this.$t("lights.audioFallback", { n: index + 1 }),
          value: index,
          hasFile: audio?.file instanceof Blob,
        }))
        .filter((item) => item.hasFile);
      if (!items.length) {
        return [{ label: this.$t("lights.preview.noTracks"), value: -1, disabled: true }];
      }
      return items;
    },
  },
  methods: {
    loadFromStore() {
      const snapshot = projectStore.getMetaSnapshot();
      this.localLights = cloneLights(snapshot.lights);
      LIGHT_TRACKS.forEach(({ key }) => {
        this.errors[key] = "";
        this.newEntry[key] = {
          time: "",
          source: this.newEntry[key]?.source || "disabled",
          source_param: this.newEntry[key]?.source_param || "",
          brightness: clampBrightness(this.newEntry[key]?.brightness),
        };
        this.trackColorMenus[key] = false;
      });
    },
    closeDialog() {
      this.dialogVisible = false;
    },
    saveLights() {
      projectStore.updateMeta({
        lights: JSON.parse(JSON.stringify(this.localLights)),
      });
      this.dialogVisible = false;
    },
    pickInitialAudioPreview() {
      const available = this.audioPreviewItems.filter((item) => item.value !== -1);
      if (!available.length) {
        this.audioPreviewSelection = -1;
        return;
      }
      if (available.some((item) => item.value === this.audioPreviewSelection)) {
        this.updateAudioPreviewUrl();
        return;
      }
      this.audioPreviewSelection = available[0].value;
    },
    updateAudioPreviewUrl() {
      this.revokeAudioPreviewUrl();
      const index = Number(this.audioPreviewSelection);
      if (!Number.isInteger(index) || index < 0) {
        this.audioPreviewUrl = null;
        return;
      }
      const audios = projectStore.getAudios();
      const audio = audios[index];
      if (!audio || !(audio.file instanceof Blob)) {
        this.audioPreviewUrl = null;
        return;
      }
      this.audioPreviewUrl = URL.createObjectURL(audio.file);
    },
    revokeAudioPreviewUrl() {
      if (this.audioPreviewUrl) {
        URL.revokeObjectURL(this.audioPreviewUrl);
        this.audioPreviewUrl = null;
      }
    },
    onEntrySourceChanged(trackKey, index) {
      const entry = this.localLights[trackKey].color_timeline[index];
      if (!entry) return;
      const options = this.getSourceParamItems(entry.source);
      if (!options.length) {
        entry.source_param = "";
        return;
      }
      const hasMatch = options.some((option) => option.value === entry.source_param);
      if (!hasMatch) {
        entry.source_param = options[0].value;
      }
    },
    onNewEntrySourceChanged(trackKey) {
      const options = this.getSourceParamItems(this.newEntry[trackKey].source);
      if (!options.length) {
        this.newEntry[trackKey].source_param = "";
        return;
      }
      const hasMatch = options.some((option) => option.value === this.newEntry[trackKey].source_param);
      if (!hasMatch) {
        this.newEntry[trackKey].source_param = options[0].value;
      }
    },
    sanitizeTrackColor(trackKey) {
      const colorValue = this.localLights[trackKey].color;
      if (!isValidHexColor(colorValue)) {
        this.localLights[trackKey].color = "#FFFFFF";
      } else {
        this.localLights[trackKey].color = colorValue.toUpperCase();
      }
    },
    getSourceParamItems(sourceValue) {
      if (sourceValue === "audio_channel") {
        return this.audioTrackItems;
      }
      return (STATIC_PARAM_OPTIONS[sourceValue] || []).map(({ labelKey, value }) => ({ label: this.$t(labelKey), value }));
    },
    hasParamOptions(sourceValue) {
      const items = this.getSourceParamItems(sourceValue);
      return items.length > 0;
    },
    addTimelineEntry(trackKey) {
      this.errors[trackKey] = "";
      const rawTime = this.newEntry[trackKey].time;
      const parsedTime = Number(rawTime);
      if (!Number.isFinite(parsedTime) || parsedTime < 0) {
        this.errors[trackKey] = this.$t("lights.errors.negativeTime");
        return;
      }
      // A cue past the end never plays (99999 s was accepted).
      const songSeconds = Number(projectStore.getMetaSnapshot?.().seconds);
      if (Number.isFinite(songSeconds) && songSeconds > 0 && parsedTime > songSeconds) {
        this.errors[trackKey] = this.$t("lights.errors.pastSongEnd", { seconds: formatNumber(songSeconds, 1) });
        return;
      }
      const source = typeof this.newEntry[trackKey].source === "string" 
        ? this.newEntry[trackKey].source.trim() 
        : "disabled";
      const sourceParam = typeof this.newEntry[trackKey].source_param === "string"
        ? this.newEntry[trackKey].source_param.trim()
        : "";
      const nextEntries = [
        ...this.localLights[trackKey].color_timeline,
        {
          time: parsedTime,
          source: source || "disabled",
          source_param: sourceParam,
          brightness: clampBrightness(this.newEntry[trackKey].brightness),
        },
      ];
      nextEntries.sort((a, b) => a.time - b.time);
      this.localLights[trackKey].color_timeline = nextEntries;
      this.newEntry[trackKey].time = "";
    },
    removeTimelineEntry(trackKey, index) {
      this.localLights[trackKey].color_timeline.splice(index, 1);
    },
    captureNewEntryFromPlayer(trackKey) {
      if (!this.audioPreviewUrl) {
        this.errors[trackKey] = this.$t("lights.errors.noTrackForCapture");
        return;
      }
      const player = this.$refs.audioPreviewPlayer;
      if (!player || !Number.isFinite(player.currentTime)) {
        this.errors[trackKey] = this.$t("lights.errors.playerNotReady");
        return;
      }
      this.errors[trackKey] = "";
      this.newEntry[trackKey].time = player.currentTime.toFixed(2);
    },
    sanitizeEntryTime(trackKey, index) {
      const entry = this.localLights[trackKey].color_timeline[index];
      if (!entry) {
        return;
      }
      const parsed = Number(entry.time);
      if (!Number.isFinite(parsed) || parsed < 0) {
        entry.time = 0;
      } else {
        entry.time = parsed;
      }
      this.localLights[trackKey].color_timeline.sort((a, b) => a.time - b.time);
    },
    sanitizeEntryBrightness(trackKey, index) {
      const entry = this.localLights[trackKey].color_timeline[index];
      if (!entry) {
        return;
      }
      entry.brightness = clampBrightness(entry.brightness);
    },
    sanitizeNewEntryBrightness(trackKey) {
      const target = this.newEntry[trackKey];
      if (!target) {
        return;
      }
      target.brightness = clampBrightness(target.brightness);
    },
  },
  beforeUnmount() {
    this.revokeAudioPreviewUrl();
  },
};
</script>

<style scoped>
.h-100 {
  height: 100%;
}
.gap-2 > * + * {
  margin-top: 8px;
}
</style>

