<template>
  <v-dialog v-model="prompt.visible" max-width="480px">
    <v-card>
      <v-card-title class="d-flex align-center">
        <v-icon class="mr-2" icon="mdi-lock"></v-icon>
        {{ $t("fullVersion.title") }}
      </v-card-title>
      <v-card-text>
        <i18n-t keypath="fullVersion.notInLight" tag="p" class="mb-2" scope="global">
          <template #feature><strong>{{ featureName }}</strong></template>
        </i18n-t>
        <p class="mb-2">{{ $t("fullVersion.free") }}</p>
        <i18n-t keypath="fullVersion.download" tag="p" scope="global">
          <!-- eslint-disable-next-line @intlify/vue-i18n/no-raw-text -- an address -->
          <template #site><a :href="fullEditorUrl" target="_blank" rel="noopener">louditude.com/full-editor</a></template>
        </i18n-t>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="close">{{ $t("common.close") }}</v-btn>
        <v-btn color="primary" :href="fullEditorUrl" target="_blank" rel="noopener" @click="close">
          {{ $t("fullVersion.openSite") }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { fullVersionPrompt, FULL_EDITOR_URL } from "@/platform/fullVersionGate";

export default {
  data() {
    return {
      prompt: fullVersionPrompt,
      fullEditorUrl: FULL_EDITOR_URL,
    };
  },
  computed: {
    /** The locked feature's name in the current language (FULL_FEATURES holds message keys). */
    featureName() {
      const key = `fullVersion.features.${this.prompt.feature}`;
      return this.prompt.feature && this.$te(key) ? this.$t(key) : this.$t("fullVersion.thisFeature");
    },
  },
  methods: {
    close() {
      this.prompt.visible = false;
    },
  },
};
</script>
