<template>
  <!-- The window an importer describes (src/importers/importerWindow.js), drawn with the editor's own controls. -->
  <div class="importer-window">
    <h3 v-if="shown.window.title" class="importer-window__title">{{ shown.window.title }}</h3>
    <ImporterElement v-for="element in shown.window.content" :key="`${element.key}-${element.type}`" :element="element" />
    <v-alert v-if="shown.error" type="error" density="compact">{{ shown.error }}</v-alert>
    <template v-if="shown.busy">
      <v-progress-linear indeterminate></v-progress-linear>
      <p v-if="status" class="importer-window__status">{{ status }}</p>
    </template>
  </div>
</template>

<script>
import ImporterElement from "./ImporterElement.vue";

export default {
  components: { ImporterElement },
  provide() {
    return { importerWindow: this };
  },
  props: {
    /** What runImporter's onWindow gave: { window, seq, busy, error, use }. */
    shown: { type: Object, required: true },
    /** What the importer says it is doing, under the bar while it works. */
    status: { type: String, default: "" },
  },
  methods: {
    use(call, value) {
      return call === null ? 0 : this.shown.use(call, value);
    },
    /** Enter in a text field: the window's main button. */
    confirm() {
      const button = this.shown.window.buttons.find((entry) => entry.primary);
      if (button && !button.disabled && !this.shown.busy) this.use(button.click);
    },
  },
};
</script>

<style scoped>
.importer-window { display: flex; flex-direction: column; gap: 12px; }
.importer-window__title { font-size: 20px; font-weight: 700; overflow-wrap: anywhere; }
.importer-window__status { font-size: 14px; color: var(--lt-text-dim); }
</style>
