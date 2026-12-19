/**
 * Checks the editor's translations (docs/architecture/localization.md): `node tools/i18n/check-locales.mjs`.
 *
 * - every language has English's keys (missing ones are listed: the editor shows English for them) and no others;
 * - a message keeps English's `{placeholders}`, and a plural message has the language's number of forms
 *   (one | other; uk / ru / pl one | few | many; ja / ko / zh one form: src/i18n/languages.js);
 * - every message compiles (vue-i18n syntax: a literal `@ { } | $` must be written `{'@'}`);
 * - every character is in Oswald Medium and Bold (the UI font; src/assets/fonts), except CJK and Hangul, which the
 *   system's fallback font draws (Oswald has none; the font stack ends in sans-serif);
 * - the main process's English (electron/shell-texts.cjs) equals src/locales/en/shell.json;
 * - the updater's texts (shell/locales/<lang>.json) have English's keys and placeholders;
 * - translator notes (src/locales/context) point at existing keys;
 * - the importers' own texts (importers/<folder>/locales/<lang>.json) pass the same checks, and every key an importer
 *   asks for exists there or in src/locales (eslint checks the editor's own keys only).
 * Exit code 1 on a problem; missing translations alone are reported but do not fail (`--strict` makes them fail).
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { baseCompile } from "@intlify/message-compiler";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LANGUAGES = ["en", "es", "de", "fr", "it", "uk", "pl", "tr", "pt", "ja", "ko", "zh-Hans", "zh-Hant", "ru"];
const PLURAL_FORMS = { en: 2, de: 2, es: 2, fr: 2, it: 2, uk: 3, ru: 3, pl: 3, tr: 2, pt: 2, ja: 1, ko: 1, "zh-Hans": 1, "zh-Hant": 1 };
const strict = process.argv.includes("--strict");

const problems = [];
const missing = {};
const problem = (text) => problems.push(text);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    problem(`${path.relative(root, file)}: ${error.message}`);
    return {};
  }
}

/** { "ns.key.sub": "text" } of a nested message object. */
function flatten(object, prefix = "", out = {}) {
  Object.entries(object || {}).forEach(([key, value]) => {
    const name = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) flatten(value, name, out);
    else out[name] = value;
  });
  return out;
}

/** Every `src/locales/<lang>/*.json` of a language, flattened; a file's top key must be its own name. */
function loadLanguage(code) {
  const dir = path.join(root, "src", "locales", code);
  const messages = {};
  if (!fs.existsSync(dir)) return messages;
  fs.readdirSync(dir).filter((name) => name.endsWith(".json")).forEach((name) => {
    const file = path.join(dir, name);
    const json = readJson(file);
    const namespace = name.replace(/\.json$/, "");
    const keys = Object.keys(json);
    if (keys.length !== 1 || keys[0] !== namespace) {
      problem(`src/locales/${code}/${name}: the only top key must be "${namespace}" (found ${keys.join(", ") || "none"})`);
    }
    Object.assign(messages, flatten(json));
  });
  return messages;
}

/** Placeholder names of a message, literal `{'x'}` excluded. */
function placeholders(text) {
  return [...String(text).matchAll(/\{\s*([A-Za-z_][\w]*)\s*\}/g)].map((match) => match[1]).sort();
}

/** Forms of a plural message ("a | b"), a literal `{'|'}` not splitting it. */
function pluralForms(text) {
  return String(text).replace(/\{'\|'\}/g, "\u0000").split("|");
}

function compileProblems(text) {
  const errors = [];
  baseCompile(String(text), { onError: (error) => errors.push(error.message), jit: true, location: false });
  return errors;
}

// ---- Font coverage: the cmap of a TrueType font (formats 4 and 12) ----
function fontCodepoints(file) {
  const data = fs.readFileSync(file);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tables = view.getUint16(4);
  let cmap = -1;
  for (let i = 0; i < tables; i += 1) {
    const record = 12 + i * 16;
    if (data.toString("latin1", record, record + 4) === "cmap") cmap = view.getUint32(record + 8);
  }
  const codepoints = new Set();
  if (cmap < 0) return codepoints;
  const subtables = view.getUint16(cmap + 2);
  for (let i = 0; i < subtables; i += 1) {
    const offset = cmap + view.getUint32(cmap + 4 + i * 8 + 4);
    const format = view.getUint16(offset);
    if (format === 4) {
      const segments = view.getUint16(offset + 6) / 2;
      const ends = offset + 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const rangeOffsets = deltas + segments * 2;
      for (let s = 0; s < segments; s += 1) {
        const start = view.getUint16(starts + s * 2);
        const end = view.getUint16(ends + s * 2);
        const delta = view.getInt16(deltas + s * 2);
        const rangeOffset = view.getUint16(rangeOffsets + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c += 1) {
          let glyph;
          if (rangeOffset === 0) glyph = (c + delta) & 0xffff;
          else {
            const at = rangeOffsets + s * 2 + rangeOffset + (c - start) * 2;
            glyph = view.getUint16(at);
            if (glyph) glyph = (glyph + delta) & 0xffff;
          }
          if (glyph) codepoints.add(c);
        }
      }
    } else if (format === 12) {
      const groups = view.getUint32(offset + 12);
      for (let g = 0; g < groups; g += 1) {
        const group = offset + 16 + g * 12;
        const start = view.getUint32(group);
        const end = view.getUint32(group + 4);
        for (let c = start; c <= end; c += 1) codepoints.add(c);
      }
    }
  }
  return codepoints;
}

const fonts = ["Oswald-Medium.ttf", "Oswald-Bold.ttf"].map((name) => ({
  name,
  codepoints: fontCodepoints(path.join(root, "src", "assets", "fonts", name)),
}));

/** The play sign, Hangul, CJK punctuation / kana / ideographs, full-width forms: drawn by a font of the system, not Oswald. */
const SYSTEM_FONT_RANGES = [[0x1100, 0x11ff], [0x25b6, 0x25b6], [0x2e80, 0x9fff], [0xa960, 0xa97f], [0xac00, 0xd7ff], [0xf900, 0xfaff], [0xfe30, 0xfe4f], [0xff00, 0xffef]];

function checkCharacters(where, text) {
  if (process.argv.includes("--no-fonts")) return;
  for (const char of String(text)) {
    const code = char.codePointAt(0);
    if (SYSTEM_FONT_RANGES.some(([low, high]) => code >= low && code <= high)) continue;
    if (code < 0x20 || char === " ") continue;
    fonts.forEach((font) => {
      if (!font.codepoints.has(code)) {
        problem(`${where}: "${char}" (U+${code.toString(16).toUpperCase().padStart(4, "0")}) is not in ${font.name}`);
      }
    });
  }
}

/** English itself, then every translation against it. `where` names the set in a report. */
function checkMessages(languages, where = "") {
  const english = languages.en;
  Object.entries(english).forEach(([key, text]) => {
    const at = `en ${where}${key}`;
    if (typeof text !== "string") problem(`${at}: not a string`);
    compileProblems(text).forEach((error) => problem(`${at}: ${error}`));
    const forms = pluralForms(text).length;
    if (forms > 1 && forms !== PLURAL_FORMS.en) problem(`${at}: ${forms} plural forms, English has ${PLURAL_FORMS.en}`);
    checkCharacters(at, text);
  });

  LANGUAGES.filter((code) => code !== "en").forEach((code) => {
    const messages = languages[code];
    missing[code] = [...(missing[code] || []), ...Object.keys(english).filter((key) => !(key in messages)).map((key) => `${where}${key}`)];
    Object.entries(messages).forEach(([key, text]) => {
      const at = `${code} ${where}${key}`;
      if (!(key in english)) {
        problem(`${at}: not in English (renamed or removed?)`);
        return;
      }
      if (typeof text !== "string" || !text.trim()) {
        problem(`${at}: empty`);
        return;
      }
      compileProblems(text).forEach((error) => problem(`${at}: ${error}`));
      const englishForms = pluralForms(english[key]).length;
      const forms = pluralForms(text);
      if (englishForms > 1 && forms.length !== PLURAL_FORMS[code]) {
        problem(`${at}: ${forms.length} plural forms, ${code} needs ${PLURAL_FORMS[code]}`);
      }
      if (englishForms === 1 && forms.length > 1) problem(`${at}: has "|" but English is not a plural`);
      const expected = [...new Set(placeholders(english[key]))].sort().join(",");
      const actual = [...new Set(placeholders(text))].sort().join(",");
      if (expected !== actual) problem(`${at}: placeholders {${actual}} differ from English {${expected}}`);
      checkCharacters(at, text);
    });
  });
}

/** Translator notes: every one belongs to an English message. */
function checkNotes(file, english) {
  Object.keys(flatten(readJson(file))).forEach((key) => {
    if (!(key in english)) problem(`${path.relative(root, file)} ${key}: no such English key`);
  });
}

// ---- The renderer's messages ----
const english = loadLanguage("en");
const languages = Object.fromEntries(LANGUAGES.map((code) => [code, code === "en" ? english : loadLanguage(code)]));
checkMessages(languages);

// ---- The main process's English ----
const { ENGLISH: shellEnglish } = require(path.join(root, "electron", "shell-texts.cjs"));
const shellJson = flatten(readJson(path.join(root, "src", "locales", "en", "shell.json"))?.shell || {});
const shellKeys = new Set([...Object.keys(shellEnglish), ...Object.keys(shellJson)]);
shellKeys.forEach((key) => {
  if (shellEnglish[key] !== shellJson[key]) problem(`shell.${key}: electron/shell-texts.cjs and src/locales/en/shell.json differ`);
});
Object.keys(languages.en).filter((key) => key.startsWith("shell.")).forEach((key) => {
  // electron/shell-texts.cjs formats `{name}` itself: no plurals, no vue-i18n escapes there.
  if (pluralForms(english[key]).length > 1 || /\{'/.test(english[key])) problem(`${key}: the main process cannot format plurals or {'x'} escapes`);
});

// ---- The updater's texts ----
const updaterDir = path.join(root, "shell", "locales");
if (fs.existsSync(path.join(updaterDir, "en.json"))) {
  const updaterEnglish = readJson(path.join(updaterDir, "en.json"));
  LANGUAGES.filter((code) => code !== "en").forEach((code) => {
    const file = path.join(updaterDir, `${code}.json`);
    if (!fs.existsSync(file)) {
      missing[code] = [...(missing[code] || []), "(shell/locales file)"];
      return;
    }
    const texts = readJson(file);
    Object.keys(updaterEnglish).forEach((key) => {
      if (!(key in texts)) missing[code].push(`shell/locales ${key}`);
      else {
        if (placeholders(texts[key]).join(",") !== placeholders(updaterEnglish[key]).join(",")) {
          problem(`shell/locales/${code}.json ${key}: placeholders differ from English`);
        }
        checkCharacters(`shell/locales/${code}.json ${key}`, texts[key]);
      }
    });
    Object.keys(texts).filter((key) => !(key in updaterEnglish)).forEach((key) => problem(`shell/locales/${code}.json ${key}: not in English`));
  });
}

// ---- Translator notes ----
const contextDir = path.join(root, "src", "locales", "context");
if (fs.existsSync(contextDir)) {
  fs.readdirSync(contextDir).filter((name) => name.endsWith(".json")).forEach((name) => checkNotes(path.join(contextDir, name), english));
}

// ---- The importers' own messages ----
const importersDir = path.join(root, "importers");
fs.readdirSync(importersDir).filter((name) => fs.existsSync(path.join(importersDir, name, "locales"))).forEach((name) => {
  const dir = path.join(importersDir, name);
  const own = Object.fromEntries(LANGUAGES.map((code) => [code, flatten(readJson(path.join(dir, "locales", `${code}.json`)))]));
  checkMessages(own, `importers/${name} `);
  checkNotes(path.join(dir, "locales", "context.json"), own.en);
  fs.readdirSync(dir).filter((file) => file.endsWith(".js")).forEach((file) => {
    [...fs.readFileSync(path.join(dir, file), "utf8").matchAll(/["']((?:[a-z]\w*\.)+\w+)["']/gi)].map((match) => match[1])
      .filter((key) => Object.keys(own.en).some((known) => known.split(".")[0] === key.split(".")[0]) && !(key in own.en) && !(key in english))
      .forEach((key) => problem(`importers/${name}/${file}: no message "${key}"`));
  });
});

// ---- Report ----
const total = Object.keys(english).length;
console.log(`English: ${total} messages`);
LANGUAGES.filter((code) => code !== "en").forEach((code) => {
  const list = missing[code] || [];
  console.log(`${code}: ${list.length ? `${list.length} missing` : "complete"}`);
  if (list.length && (strict || process.argv.includes("--list"))) list.slice(0, 40).forEach((key) => console.log(`  - ${key}`));
});
if (strict) LANGUAGES.forEach((code) => (missing[code] || []).length && problem(`${code}: ${missing[code].length} missing`));
problems.forEach((text) => console.log(`PROBLEM ${text}`));
if (process.argv.includes("--no-fonts")) console.log("Font coverage skipped (--no-fonts); CJK fallback fonts still need runtime verification.");
console.log(`${problems.length} problem(s)`);
process.exit(problems.length ? 1 : 0);
