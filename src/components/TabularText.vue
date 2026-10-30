<template>
  <!-- Oswald has no tabular figures (no "tnum"; "1" is 0.38 em, "0" 0.53 em): each digit gets a fixed cell,
       so a running time or percentage does not shift the text around it. -->
  <span class="tabular-text"><span
      v-for="(char, i) in chars"
      :key="i"
      :class="{ 'tabular-text__digit': char >= '0' && char <= '9' }"
    >{{ char }}</span></span>
</template>

<script>
export default {
  props: {
    text: { type: [String, Number], default: "" },
  },
  computed: {
    chars() {
      return Array.from(String(this.text));
    },
  },
};
</script>

<style scoped>
.tabular-text__digit {
  display: inline-block;
  width: 0.54em;
  text-align: center;
}
</style>
