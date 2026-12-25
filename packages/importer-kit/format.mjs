/**
 * The importer package format (game ADR 0145): constants, manifest validation and package reading.
 * Standalone copy of the editor's src/importers/packageFormat.js for use outside the editor tree.
 */

export const IMPORTER_API = 1;
export const PACKAGE_FORMAT = 1;
export const PACKAGE_EXTENSION = ".ltimporter";
export const REPOSITORY_FILE = "louditude-importer.json";
export const MAX_PACKAGE_BYTES = 16 * 1024 * 1024;
export const EDITIONS = Object.freeze(["full", "light"]);

const ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/;
const VERSION = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/;
const FILE_EXTENSION = /^\.[a-z0-9]{1,12}$/;
const FILE_START = /^[\x20-\x7e]{3,16}$/;
const OWN_EXTENSIONS = Object.freeze([".sngzip", PACKAGE_EXTENSION]);

export const isVersion = (value) => typeof value === "string" && VERSION.test(value);

export function importerError(code, message, params) {
  return Object.assign(new Error(message), { code: `importers.${code}`, params });
}

function badManifest(detail) {
  return importerError("badManifest", `The importer's manifest is not valid: ${detail}`, { detail });
}

export function cleanText(value) {
  // eslint-disable-next-line no-control-regex
  return String(value).replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim();
}

function text(value, field, { max, required = false }) {
  if (value === undefined || value === null || value === "") {
    if (required) throw badManifest(`${field} is missing`);
    return "";
  }
  if (typeof value !== "string") throw badManifest(`${field} is not a text`);
  const clean = cleanText(value);
  if (required && !clean) throw badManifest(`${field} is missing`);
  if (clean.length > max) throw badManifest(`${field} is longer than ${max} characters`);
  return clean;
}

function list(value, field, max) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw badManifest(`${field} is not a list`);
  if (value.length > max) throw badManifest(`${field} has more than ${max} entries`);
  return value;
}

export function httpsUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function readManifest(source) {
  let raw = source;
  if (typeof source === "string") {
    try { raw = JSON.parse(source); } catch { throw badManifest("it is not JSON"); }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw badManifest("it is not an object");

  const id = text(raw.id, "id", { max: 80, required: true });
  if (!ID.test(id)) throw badManifest("id must look like author.name");
  const version = text(raw.version, "version", { max: 20, required: true });
  if (!VERSION.test(version)) throw badManifest("version must look like 1.2.3");
  if (!Number.isInteger(raw.api) || raw.api < 1) throw badManifest("api is missing");
  if (raw.api > IMPORTER_API) {
    throw importerError("needsNewerEditor", `The importer needs a newer editor (API ${raw.api}, this one has ${IMPORTER_API})`);
  }

  const editions = [...new Set(list(raw.editions, "editions", 2))];
  if (!editions.length || editions.some((entry) => !EDITIONS.includes(entry))) {
    throw badManifest("editions must be full, light or both");
  }

  if (![undefined, true, false].includes(raw.internet)) throw badManifest("internet must be true or false");
  const internet = raw.internet === true;
  if (internet && editions.includes("light")) throw badManifest("an importer that uses the internet runs in the full edition only");

  const seen = new Set();
  const imports = list(raw.imports, "imports", 12).map((entry, index) => {
    const at = `imports[${index}]`;
    if (!entry || typeof entry !== "object") throw badManifest(`${at} is not an object`);
    const importId = text(entry.id, `${at}.id`, { max: 40, required: true });
    if (!/^[a-z0-9-]+$/.test(importId) || seen.has(importId)) throw badManifest(`${at}.id is not usable`);
    seen.add(importId);
    const extensions = [...new Set(list(entry.extensions, `${at}.extensions`, 12).map((value) => String(value).toLowerCase()))];
    for (const extension of extensions) {
      if (!FILE_EXTENSION.test(extension) || OWN_EXTENSIONS.includes(extension)) throw badManifest(`${at}.extensions is not usable`);
    }
    const startsWith = [...new Set(list(entry.startsWith, `${at}.startsWith`, 12))];
    if (startsWith.some((start) => typeof start !== "string" || !FILE_START.test(start) || !start.trim())) throw badManifest(`${at}.startsWith is not usable`);
    const icon = text(entry.icon, `${at}.icon`, { max: 60 });
    const batch = text(entry.batch, `${at}.batch`, { max: 40 });
    if (batch && !extensions.length && !startsWith.length) throw badManifest(`${at}.batch needs extensions or startsWith`);
    return {
      id: importId,
      title: text(entry.title, `${at}.title`, { max: 40, required: true }),
      description: text(entry.description, `${at}.description`, { max: 120 }),
      icon: /^mdi-[a-z0-9-]+$/.test(icon) ? icon : "mdi-puzzle-outline",
      extensions,
      startsWith,
      batch,
    };
  });
  if (!imports.length) throw badManifest("imports is empty");

  const updates = list(raw.updates, "updates", 5).map((value) => {
    const url = httpsUrl(value);
    if (!url) throw badManifest("updates must be https addresses");
    return url;
  });

  return {
    id, version, api: raw.api,
    name: text(raw.name, "name", { max: 60, required: true }),
    author: text(raw.author, "author", { max: 60, required: true }),
    description: text(raw.description, "description", { max: 300 }),
    editions, internet, imports, updates,
  };
}

export function compareVersions(a, b) {
  const left = VERSION.exec(a);
  const right = VERSION.exec(b);
  if (!left || !right) return 0;
  for (let i = 1; i <= 3; i++) {
    const difference = Number(left[i]) - Number(right[i]);
    if (difference) return difference;
  }
  return 0;
}

export function signedBytes(manifestText, code) {
  const encoder = new TextEncoder();
  const manifest = encoder.encode(manifestText);
  const script = encoder.encode(code);
  const head = encoder.encode(`louditude-importer:${PACKAGE_FORMAT}:${manifest.length}:${script.length}\n`);
  const all = new Uint8Array(head.length + manifest.length + script.length);
  all.set(head, 0);
  all.set(manifest, head.length);
  all.set(script, head.length + manifest.length);
  return all;
}
