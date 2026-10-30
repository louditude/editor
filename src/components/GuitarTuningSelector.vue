<template>
  <v-row v-if="type === 1 || type === 2">
    <v-col cols="12">
      <v-select
          :label="$t('tuning.preset')"
          :items="tuningPresets"
          v-model="selectedPreset"
          @update:model-value="handlePresetChange"
      />
    </v-col>

    <v-col
        v-for="(note, index) in displayedStrings.slice().reverse()"
        :key="index"
        cols="2"
    >
      <v-select
          :label="$t('tuning.string', { n: displayedStrings.length - index })"
          :items="readableNoteOptions"
          v-model="customTuning[displayedStrings.length - index - 1]"
          item-title="text"
          item-value="value"
          :disabled="selectedPreset !== 'Custom'"
          @update:model-value="updateSettings"
      />
    </v-col>

  </v-row>

  <v-text-field
      :label="$t('tuning.baseFrequency')"
      v-model="baseFrequency"
      type="number"
      min="400"
      max="480"
      @input="updateSettings"
  />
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
  emits: ["update:tuning", "update:baseFrequency"],
  data() {
    return {
      baseFrequency: this.currentBaseFrequency,
      capo: this.currentCapo,
      selectedPreset: "EADGBE",
      customTuning: Array(this.type === 1 ? 6 : 4).fill(null),
      noteOptions: Array.from({ length: 128 }, (_, i) => i),
      allPresets: this.type === 1 ? projectStore.allGuitarTunings: projectStore.allBassTunings
    };
  },
  computed: {
    /** The preset names are data (they stay as they are); "Custom" is the code's value, shown translated. */
    tuningPresets() {
      const presets = this.type === 1 ? projectStore.allGuitarTunings : this.type === 2 ? projectStore.allBassTunings : null;
      if (!presets) return [];
      return [
        ...Object.keys(presets).map((name) => ({ title: name, value: name })),
        { title: this.$t("tuning.custom"), value: "Custom" },
      ];
    },
    displayedStrings() {
      return this.type === 1 ? Array(6).fill(null) : this.type === 2 ? Array(4).fill(null) : [];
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
    handlePresetChange() {
      if (this.selectedPreset === "Custom") {
        //this.customTuning = Array(this.displayedStrings.length).fill(null);
      } else {
        this.customTuning = this.getPresetTuning(this.selectedPreset);
        this.updateSettings();
      }
    },
    /** A copy: the string selects write into customTuning, which must never be the shared preset. */
    getPresetTuning(preset) {
      const presets = this.allPresets;
      return [...(presets[preset] || [])];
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
        this.customTuning = Array.isArray(newTuning) ? [...newTuning] : [];
        let found = false;
        for (const [key, tun] of Object.entries(this.allPresets)) {
          if(JSON.stringify(newTuning) === JSON.stringify(tun)) {
            this.selectedPreset = key;
            found = true;
          }
        }
        if(!found) {
          this.selectedPreset = "Custom";
        }
        /// selectedPreset
      },
    },
    currentBaseFrequency: {
      immediate: true,
      handler(newFrequency) {
        this.baseFrequency = newFrequency;
      },
    },
  },
};
</script>
