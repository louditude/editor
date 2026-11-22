/**
 * The editor's translations (docs/architecture/localization.md): vue-i18n with one JSON file per namespace and
 * language, `src/locales/<lang>/<namespace>.json`, each holding `{ "<namespace>": { ... } }`. English is the
 * source; a key missing in a language falls back to English.
 */
import { createI18n } from "vue-i18n";
import { LANGUAGES, DEFAULT_LANGUAGE, LANGUAGE_STORAGE_KEY, initialLanguage, pluralRule, supportedLanguage } from "./languages";
import { setTranslator } from "./t";

function deepMerge(target, source) {
  Object.entries(source).forEach(([key, value]) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      target[key] = deepMerge(target[key] && typeof target[key] === "object" ? target[key] : {}, value);
    } else {
      target[key] = value;
    }
  });
  return target;
}

/** Every `src/locales/<lang>/*.json`, merged per language. */
function loadMessages() {
  const messages = Object.fromEntries(LANGUAGES.map(({ code }) => [code, {}]));
  // The package is an ES module: webpack's `require.context` is not defined there. The Light build
  // leaves the Full-only namespaces out (FULL_ONLY_NAMESPACES in scripts/light-locales.cjs, game ADR 0115);
  // webpack folds the edition test, so the other context is never built.
  const context = process.env.VUE_APP_EDITION === "full"
    ? import.meta.webpackContext("../locales", { recursive: true, regExp: /^\.\/[a-z]{2}(?:-[A-Za-z]+)?\/[\w-]+\.json$/ })
    : import.meta.webpackContext("../locales", {
      recursive: true,
      regExp: /^\.\/[a-z]{2}(?:-[A-Za-z]+)?\/(?!(?:importPsarc|psarc|importSongsterr|songsterr|shell)\.json$)[\w-]+\.json$/,
    });
  context.keys().forEach((path) => {
    const code = path.split("/")[1];
    if (messages[code]) deepMerge(messages[code], context(path));
  });
  return messages;
}

const startLanguage = initialLanguage();

export const i18n = createI18n({
  legacy: false,
  globalInjection: true,
  locale: startLanguage,
  fallbackLocale: DEFAULT_LANGUAGE,
  messages: loadMessages(),
  pluralRules: Object.fromEntries(LANGUAGES.map(({ code }) => [code, pluralRule(code)])),
  // A key missing in a translation shows the English text: no console noise for it.
  missingWarn: false,
  fallbackWarn: false,
});

setTranslator((key, ...args) => i18n.global.t(key, ...args));

/** Languages changed elsewhere follow (Vuetify's own texts, the desktop shell); see setLanguage. */
const listeners = new Set();

/** @param {(code: string) => void} listener  called now and on every change; returns an unsubscribe. */
export function onLanguageChange(listener) {
  listeners.add(listener);
  listener(i18n.global.locale.value);
  return () => listeners.delete(listener);
}

function applyLanguage(code) {
  i18n.global.locale.value = code;
  if (typeof document !== "undefined") document.documentElement.lang = code;
  listeners.forEach((listener) => listener(code));
}

/** Switches the editor's language and keeps the pick for the next start. */
export function setLanguage(code) {
  const language = supportedLanguage(code) || DEFAULT_LANGUAGE;
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Blocked storage: the pick lasts until the page closes.
  }
  applyLanguage(language);
}

/** The raw `shell` messages of a language over the English ones (electron/shell-texts.cjs formats them). */
export function shellTexts(code) {
  const english = i18n.global.getLocaleMessage(DEFAULT_LANGUAGE).shell || {};
  const translated = i18n.global.getLocaleMessage(code).shell || {};
  return { ...english, ...translated };
}

export function currentLanguage() {
  return i18n.global.locale.value;
}

/** A number in the current language (decimal comma in uk / de / es / fr / ru): `formatNumber(1.5, 1)`. */
export function formatNumber(value, fractionDigits = 0) {
  return new Intl.NumberFormat(currentLanguage(), {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value);
}

/** The decimal separator of the current language ("." or ","). */
export function decimalSeparator() {
  return new Intl.NumberFormat(currentLanguage()).formatToParts(1.5).find((part) => part.type === "decimal")?.value || ".";
}

applyLanguage(startLanguage);

export { LANGUAGES };
export default i18n;
