/**
 * Translation for code outside components (services, stores, utils): `t("importers.version", { version, author })`.
 * The app wires it to vue-i18n at start (src/i18n/index.js); until then, and in Node tests, it returns the key.
 * Dependency-free on purpose: the main process and the Node tests import modules that may use it.
 * Never use it for text that is saved into a song (docs/architecture/localization.md).
 */
let translate = (key) => key;

/** @param {(key: string, ...args: any[]) => string} fn */
export function setTranslator(fn) {
  translate = fn;
}

/**
 * @param {string} key
 * @param {...any} args  named values, and / or a count for plural messages (vue-i18n `t` arguments)
 * @returns {string}
 */
export function t(key, ...args) {
  return translate(key, ...args);
}
