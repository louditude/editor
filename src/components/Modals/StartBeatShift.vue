<template>
  <v-dialog persistent v-model="isVisible" max-width="520px">
    <v-card>
      <v-card-title>{{ $t("startBeatShift.title") }}</v-card-title>
      <v-card-text>
        <p class="mb-2">{{ $t("startBeatShift.explanation", { ratio: ratioText }) }}</p>
        <p class="mb-3">{{ $t("startBeatShift.question") }}</p>
        <v-text-field
          v-model.number="beats"
          type="number"
          :label="$t('startBeatShift.beats')"
          density="compact"
          hide-details
          autofocus
        />
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn text @click="cancel">{{ $t("startBeatShift.leave") }}</v-btn>
        <v-btn color="primary" @click="confirm">{{ $t("startBeatShift.shift") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { formatNumber } from "@/i18n";

export default {
  props: {
    visible: { type: Boolean, default: false },
    ratio: { type: Number, default: 1 },
    guessBeats: { type: Number, default: 0 },
  },
  data() {
    return {
      isVisible: this.visible,
      beats: this.guessBeats,
    };
  },
  computed: {
    ratioText() {
      return Number.isFinite(this.ratio) ? formatNumber(this.ratio, 2) : "—";
    },
  },
  watch: {
    visible(val) {
      this.isVisible = val;
      if (val) this.beats = this.guessBeats; // re-prime the pre-fill each time it opens
    },
  },
  methods: {
    confirm() {
      this.$emit("confirm", Math.trunc(Number(this.beats) || 0));
    },
    cancel() {
      this.$emit("cancel");
    },
  },
};
</script>
