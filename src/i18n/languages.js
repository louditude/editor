/**
 * The editor's languages: the game's (Docs/Systems/Localization.md in the game repo), English first,
 * each named in its own language.
 */
export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "uk", name: "Українська" },
  { code: "de", name: "Deutsch" },
  { code: "es", name: "Español" },
  { code: "fr", name: "Français" },
  { code: "ru", name: "Русский" },
];

export const DEFAULT_LANGUAGE = "en";

/** localStorage key of the language picked in the editor. */
export const LANGUAGE_STORAGE_KEY = "louditude-editor.language";

/** The supported code for a BCP 47 tag ("uk-UA" → "uk"); null when the editor does not have it. */
export function supportedLanguage(tag) {
  if (typeof tag !== "string" || !tag) return null;
  const primary = tag.toLowerCase().split(/[-_]/)[0];
  return LANGUAGES.some((language) => language.code === primary) ? primary : null;
}

/** The saved pick, else the first system / browser language the editor has, else English. */
export function initialLanguage() {
  let saved = null;
  try {
    saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
  } catch {
    // Blocked storage: follow the system.
  }
  if (supportedLanguage(saved)) return supportedLanguage(saved);
  const tags = typeof navigator !== "undefined" ? navigator.languages || [navigator.language] : [];
  for (const tag of tags) {
    const code = supportedLanguage(tag);
    if (code) return code;
  }
  return DEFAULT_LANGUAGE;
}

/**
 * vue-i18n plural rule: the forms of a message are the language's CLDR categories in order, `one | other`
 * for en / de / es / fr (es / fr "many", for millions, uses "other"), `one | few | many` for uk / ru.
 */
export function pluralRule(code) {
  const rules = new Intl.PluralRules(code);
  const slavic = code === "uk" || code === "ru";
  return (choice, choicesLength) => {
    const category = rules.select(Math.abs(choice));
    let index;
    if (slavic) {
      index = category === "one" ? 0 : category === "few" ? 1 : 2;
    } else {
      index = category === "one" ? 0 : 1;
    }
    return Math.min(index, choicesLength - 1);
  };
}
