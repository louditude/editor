<template>
  <!-- The editor's language (docs/architecture/localization.md): each language named in its own language. -->
  <v-menu location="bottom end">
    <template #activator="{ props }">
      <v-btn v-bind="props" variant="text" class="language-menu" prepend-icon="mdi-translate" :title="$t('common.language')">
        {{ current.toUpperCase() }}
      </v-btn>
    </template>
    <v-list density="compact" class="language-menu__list">
      <v-list-item
        v-for="language in languages"
        :key="language.code"
        :active="language.code === current"
        :lang="language.code"
        :title="language.name"
        @click="pick(language.code)"
      ></v-list-item>
    </v-list>
  </v-menu>
</template>

<script>
import { LANGUAGES, setLanguage } from "@/i18n";

export default {
  computed: {
    languages() {
      return LANGUAGES;
    },
    current() {
      return this.$i18n.locale;
    },
  },
  methods: {
    pick(code) {
      setLanguage(code);
    },
  },
};
</script>

<style scoped>
.language-menu {
  color: var(--lt-text-dim);
  min-width: 0;
}
</style>
