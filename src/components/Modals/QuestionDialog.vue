<template>
  <v-dialog :model-value="state.visible" max-width="520px" :z-index="3100" @update:model-value="onToggle">
    <v-card>
      <v-card-title v-if="state.title" class="question-dialog__title">{{ state.title }}</v-card-title>
      <v-card-text class="question-dialog__message">{{ state.message }}</v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn variant="text" @click="answer(false)">{{ state.cancelText }}</v-btn>
        <v-btn color="primary" variant="flat" @click="answer(true)">{{ state.confirmText }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { answerQuestion, question } from "@/services/askQuestion";

/** The yes / no question of askQuestion() (src/services/askQuestion.js): both buttons say what they do. */
export default {
  data() {
    return { state: question };
  },
  methods: {
    answer(value) {
      answerQuestion(value);
    },
    /** Esc or a click outside: the "keep" answer. */
    onToggle(open) {
      if (!open) answerQuestion(false);
    },
  },
};
</script>

<style scoped>
.question-dialog__title {
  white-space: normal;
}
.question-dialog__message {
  white-space: pre-line;
}
</style>
