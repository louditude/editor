import { reactive } from "vue";

/**
 * The editor's yes / no question (QuestionDialog.vue, mounted once in App.vue), in place of the
 * browser's confirm(): its OK / Cancel did not say what each button does (owner 2026-11-09), so
 * every question names both answers.
 */
export const question = reactive({
  visible: false,
  title: "",
  message: "",
  confirmText: "",
  cancelText: "",
  resolve: null,
});

/**
 * Shows the question and resolves true for the action button, false for the other one, Esc or a
 * click outside. A question asked while one is open answers the open one with false.
 *
 * @param {{ title?: string, message: string, confirm: string, cancel: string }} options
 *   confirm: the action ("Delete part"), cancel: what keeps things as they are ("Keep part").
 * @returns {Promise<boolean>}
 */
export function askQuestion({ title = "", message, confirm, cancel }) {
  if (question.resolve) answerQuestion(false);
  return new Promise((resolve) => {
    Object.assign(question, { visible: true, title, message, confirmText: confirm, cancelText: cancel, resolve });
  });
}

/** The dialog's answer. */
export function answerQuestion(value) {
  const resolve = question.resolve;
  question.resolve = null;
  question.visible = false;
  if (resolve) resolve(Boolean(value));
}
