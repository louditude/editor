<template>
  <v-dialog v-model="isVisible" max-width="640px" :persistent="busy">
    <v-card>
      <v-card-title>{{ $t("pianoPart.title") }}</v-card-title>
      <v-card-text>
        <p class="text-body-2 mb-4">{{ $t("pianoPart.intro") }}</p>

        <div v-if="checking" class="d-flex align-center mb-4">
          <v-progress-circular indeterminate size="20" class="mr-3"></v-progress-circular>
          <span class="text-body-2">{{ $t("pianoPart.checking") }}</span>
        </div>

        <template v-else-if="!error || generateFailed">
          <div class="text-subtitle-2 mb-1">{{ $t("pianoPart.octave") }}</div>
          <v-radio-group v-model="octaveShift" density="compact" hide-details class="mb-4">
            <v-radio :label="$t('pianoPart.octaveUp')" :value="12"></v-radio>
            <v-radio :label="$t('pianoPart.octaveSounding')" :value="0"></v-radio>
          </v-radio-group>

          <template v-if="foundTechniques.length">
            <div class="text-subtitle-2 mb-1">{{ $t("pianoPart.techniquesFound") }}</div>
            <div class="d-flex flex-wrap mb-2">
              <v-chip v-for="item in foundTechniques" :key="item.key" size="small" class="mr-2 mb-2">
                {{ $t("pianoPart.count", { name: $t(`pianoPart.techniques.${item.key}`), n: item.count }) }}
              </v-chip>
            </div>
            <template v-if="hasChoice">
              <div class="text-subtitle-2 mb-1">{{ $t("pianoPart.techniquesQuestion") }}</div>
              <v-radio-group v-model="techniques" density="compact" hide-details>
                <v-radio :label="$t('pianoPart.map')" value="map"></v-radio>
                <div class="text-caption ml-10 mb-2">{{ $t("pianoPart.mapHint") }}</div>
                <v-radio :label="$t('pianoPart.remove')" value="remove"></v-radio>
                <div class="text-caption ml-10 mb-2">{{ $t("pianoPart.removeHint") }}</div>
              </v-radio-group>
            </template>
            <div v-if="techniqueCounts.deadNote" class="text-caption">{{ $t("pianoPart.deadNotes") }}</div>
          </template>
          <div v-else class="text-body-2">{{ $t("pianoPart.noTechniques") }}</div>
        </template>

        <div v-if="error" class="text-body-2 text-error mt-4">{{ error }}</div>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn :disabled="busy" @click="isVisible = false">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" :loading="busy" :disabled="checking || (!!error && !generateFailed)" @click="generate">
          {{ $t("pianoPart.generate") }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { GUITAR_TECHNIQUES } from "@/services/pianoPart/guitarToPiano";
import { generatePianoPart, inspectGuitarPart } from "@/services/pianoPart/PianoPartService";
import { askAboutFoundChords } from "@/services/chords/chordQuestion";

export default {
  props: {
    instrumentIndex: Number,
    visible: Boolean,
  },
  emits: ["close", "generated"],
  data() {
    return {
      isVisible: this.visible,
      checking: false,
      busy: false,
      error: "",
      generateFailed: false,
      techniqueCounts: {},
      octaveShift: 12,
      techniques: "map",
    };
  },
  computed: {
    foundTechniques() {
      return GUITAR_TECHNIQUES
        .filter(({ key }) => this.techniqueCounts[key] > 0)
        .map(({ key, choice }) => ({ key, choice, count: this.techniqueCounts[key] }));
    },
    /** Only some techniques sound different between Map and Remove; the question is asked for those. */
    hasChoice() {
      return this.foundTechniques.some((item) => item.choice);
    },
  },
  watch: {
    visible(value) {
      this.isVisible = value;
      if (value) this.inspect();
    },
    isVisible(value) {
      if (!value) this.$emit("close");
    },
  },
  methods: {
    async inspect() {
      this.error = "";
      this.generateFailed = false;
      this.techniqueCounts = {};
      this.octaveShift = 12;
      this.techniques = "map";
      this.checking = true;
      try {
        const { techniques } = await inspectGuitarPart(this.instrumentIndex);
        this.techniqueCounts = techniques;
      } catch (error) {
        console.error("Piano part: reading the guitar part failed", error);
        this.error = error?.message || String(error);
      } finally {
        this.checking = false;
      }
    },
    async generate() {
      this.busy = true;
      this.error = "";
      try {
        const { instrumentIndex, chords } = await generatePianoPart(this.instrumentIndex, {
          octaveShift: this.octaveShift,
          techniques: this.techniques,
        });
        this.busy = false;
        this.$emit("generated", instrumentIndex);
        askAboutFoundChords(chords);
      } catch (error) {
        console.error("Piano part generation failed", error);
        this.generateFailed = true;
        this.error = this.$t("pianoPart.errors.failed", { error: error?.message || String(error) });
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>
