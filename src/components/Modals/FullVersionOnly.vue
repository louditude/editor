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
        <i18n-t keypath="fullVersion.download" tag="p" scope="global">
          <!-- eslint-disable-next-line @intlify/vue-i18n/no-raw-text -- a brand name -->
          <template #discord><a :href="discordUrl" target="_blank" rel="noopener">Discord</a></template>
        </i18n-t>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="close">{{ $t("common.close") }}</v-btn>
        <v-btn color="primary" :href="discordUrl" target="_blank" rel="noopener" @click="close">
          {{ $t("fullVersion.openDiscord") }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { fullVersionPrompt, DISCORD_URL } from "@/platform/fullVersionGate";

export default {
  data() {
    return {
      prompt: fullVersionPrompt,
      discordUrl: DISCORD_URL,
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
