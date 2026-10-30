<template>
  <!-- Technical settings most songs never need, folded away (owner, 2026-10-29). v-show keeps the
       content mounted, so canvases inside stay drawable while it is closed. -->
  <div class="advanced">
    <button type="button" class="advanced__toggle" :aria-expanded="open" @click="open = !open">
      <v-icon :icon="open ? 'mdi-chevron-down' : 'mdi-chevron-right'" size="18"></v-icon>
      {{ label || $t("advanced.label") }}
    </button>
    <v-expand-transition>
      <div v-show="open" class="advanced__body">
        <slot></slot>
      </div>
    </v-expand-transition>
  </div>
</template>

<script>
export default {
  props: {
    /** The toggle's text; defaults to "Advanced" in the current language. */
    label: { type: String, default: "" },
  },
  data() {
    return {
      open: false,
    };
  },
};
</script>

<style scoped>
.advanced {
  margin-top: 12px;
}
.advanced__toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px 4px 0;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--lt-text-faint);
  cursor: pointer;
  transition: color var(--lt-fast) var(--lt-ease);
}
.advanced__toggle:hover {
  color: var(--lt-text);
}
.advanced__body {
  padding-top: 8px;
}
</style>
