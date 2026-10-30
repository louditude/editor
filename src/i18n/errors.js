/**
 * Coded errors → the editor's language (docs/architecture/localization.md).
 *
 * Code that also runs in Node (Electron main, the CLIs: src/songsterr, src/stemEngine, src/psarc, src/sng) has no
 * translator. Where its error can reach the screen it carries a code and named values instead:
 * `Object.assign(new Error("English for logs"), { code: "songsterr.badLink", params: { link } })`, and over IPC the
 * main process returns `{ ok: false, code, params, error }` (electron/songsterr-ipc.cjs, stem-engine-ipc.cjs).
 * The renderer turns that into a sentence here: the message `errors.<code>` (src/locales/<lang>/errors.json) with
 * the params, or, for an error without a code (Node's own, a tool's output, a code we have no message for, such as
 * `ENOENT`), its English message as it is.
 */
import { t } from "./t";

function translated(code, params) {
  if (typeof code !== "string" || !code) return null;
  const key = `errors.${code}`;
  const text = t(key, params && typeof params === "object" ? params : {});
  // vue-i18n answers a missing key with the key itself (and t.js does before it is wired up).
  return text && text !== key ? text : null;
}

/**
 * @param {unknown} source  an Error, an IPC result `{ code?, params?, error? }`, or a plain message
 * @param {string} [fallback]  shown when the source has neither a known code nor a message
 * @returns {string}
 */
export function errorText(source, fallback = "") {
  if (source === null || source === undefined) return fallback;
  if (typeof source === "string") return source || fallback;
  const text = translated(source.code, source.params);
  if (text) return text;
  const message = source instanceof Error ? source.message : source.error ?? source.message;
  return (typeof message === "string" && message) || fallback;
}

/**
 * An Error from a failed IPC result, keeping its code and params for errorText.
 * @param {{ code?: string, params?: object, error?: string } | null | undefined} result
 * @param {string} fallback  message when the result says nothing (already translated)
 */
export function resultError(result, fallback) {
  return Object.assign(new Error(result?.error || fallback), { code: result?.code, params: result?.params });
}

/**
 * The same Error with its message in the editor's language, for code that shows `error.message` (App.vue's alerts).
 * @template {unknown} E
 * @param {E} error
 * @returns {E}
 */
export function localizeError(error) {
  if (error instanceof Error) {
    const text = translated(error.code, error.params);
    if (text) error.message = text;
  }
  return error;
}
