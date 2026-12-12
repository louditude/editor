<template>
  <v-row v-if="type === 1 || type === 2">
    <v-col cols="12" sm="4">
      <v-text-field
          :label="$t('extendedRange.strings')"
          :model-value="customTuning.length"
          readonly
      />
    </v-col>
    <v-col cols="12" sm="8">
      <v-select
          :label="$t('tuning.preset')"
          :items="tuningPresets"
          v-model="selectedPreset"
          @update:model-value="handlePresetChange($event)"
      >
        <template #selection="{ item }">
          {{ item.title }}<span v-if="extendedCount">&nbsp;· {{ $t("extendedRange.count", { count: extendedCount }, extendedCount) }}</span>
        </template>
      </v-select>
    </v-col>

    <v-col
        v-for="(_, index) in customTuning"
        :key="index"
        :cols="customTuning.length > 6 ? 3 : 2"
    >
      <v-select
          :label="$t('tuning.string', { n: customTuning.length - index })"
          :items="readableNoteOptions"
          v-model="customTuning[customTuning.length - index - 1]"
          item-title="text"
          item-value="value"
          :disabled="selectedPreset !== 'Custom'"
          @update:model-value="updateSettings"
      />
    </v-col>

  </v-row>

  <!-- A4 (Hz) is the song's, set once in Song info (game ADR 0088); the part keeps it unchanged here -->
  <v-text-field
      :label="$t('tuning.capo')"
      v-model="capo"
      type="number"
      min="0"
      max="30"
      @input="updateSettings"
  />

</template>

<script>
import {projectStore} from "@/store/project";
import { extendedStringCount, INSTRUMENT_TYPE } from "@/constants/instrumentTypes";
import { matchingTuningPreset } from "@/utils/partTuning";

export default {
  name: "GuitarTuningSelector",
  props: {
    type: {
      type: Number,
      default: 1, // 1 for guitar, 2 for bass
    },
    tuning: {
      type: Array,
      default: () => [],
    },
    currentBaseFrequency: {
      type: Number,
      default: 440,
    },
    currentCapo: {
      type: Number,
      default: 0,
    },
  },
  emits: ["update"],
  data() {
    return {
      baseFrequency: this.currentBaseFrequency,
      capo: this.currentCapo,
      selectedPreset: "Custom",
      customTuning: [],
      noteOptions: Array.from({ length: 128 }, (_, i) => i),
    };
  },
  computed: {
    extendedCount() {
      return extendedStringCount(this.type, this.customTuning);
    },
    allPresets() {
      return this.type === INSTRUMENT_TYPE.BASS ? projectStore.allBassTunings : projectStore.allGuitarTunings;
    },
    /** The preset names are data (they stay as they are); "Custom" is the code's value, shown translated. */
    tuningPresets() {
      return [
        ...Object.keys(this.allPresets)
          .filter((name) => this.allPresets[name].length === this.customTuning.length)
          .map((name) => ({ title: name, value: name })),
        { title: this.$t("tuning.custom"), value: "Custom" },
      ];
    },
    readableNoteOptions() {
      let out = this.noteOptions.map(midi => {
        const noteNames = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
        const octave = Math.floor(midi / 12) - 1;
        const note = noteNames[midi % 12];
        return { text: `${note}${octave} (MIDI ${midi})`, value: midi };
      });
      return out;
    },
  },
  methods: {
    handlePresetChange(preset) {
      if (this.allPresets[preset]?.length === this.customTuning.length) {
        this.customTuning = [...this.allPresets[preset]];
        this.updateSettings();
      }
    },
    updateSettings() {
      let data = {
        tuning: [...this.customTuning],
        hz: this.baseFrequency,
        capo: this.capo,
      };
      this.$emit("update", data);
    },
  },
  watch: {
    tuning: {
      immediate: true,
      handler(newTuning) {
        const fallback = this.type === INSTRUMENT_TYPE.BASS ? this.allPresets.EADG : this.allPresets.EADGBE;
        this.customTuning = newTuning?.length ? [...newTuning] : [...fallback];
        this.selectedPreset = matchingTuningPreset(this.allPresets, this.customTuning, this.selectedPreset) || "Custom";
      },
    },
    currentBaseFrequency: {
      immediate: true,
      handler(newFrequency) {
        this.baseFrequency = newFrequency;
      },
    },
    currentCapo(value) {
      this.capo = value;
    },
  },
};
</script>
