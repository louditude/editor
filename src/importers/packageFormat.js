/**
 * The importer package (game ADR 0145, docs/architecture/importers.md): one JSON text file, `*.ltimporter`:
 *
 *   { "louditudeImporter": 1, "manifest": "<JSON text>", "code": "<script text>", "publicKey": "…", "signature": "…" }
 *
 * `manifest` and `code` are kept as text, so the signature covers the exact bytes the editor reads and runs.
 * Signature: ECDSA P-256 / SHA-256 (the desktop app's Chromium has no Ed25519 in WebCrypto), 64 bytes r || s; the
 * public key is the raw 65-byte point; both base64. It proves that an update comes from whoever made the installed
 * version, not that the importer is good: what it may do is limited by the sandbox (frame.js).
 *
 * Pure: no DOM, no store, runs in Node (tests, tools/importer-kit).
 */

/** The version of the contract between the editor and an importer (docs/architecture/importers.md). */
export const IMPORTER_API = 1;
export const PACKAGE_FORMAT = 1;
export const PACKAGE_EXTENSION = ".ltimporter";
/** The file a repository keeps in its root: which package to take and its version. */
export const REPOSITORY_FILE = "louditude-importer.json";
/** A package holds code and small tables; a song never travels in one. */
export const MAX_PACKAGE_BYTES = 16 * 1024 * 1024;

export const EDITIONS = Object.freeze(["full", "light"]);

const ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/;
const VERSION = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/;
const FILE_EXTENSION = /^\.[a-z0-9]{1,12}$/;
/** The first letters of a file (fileMatch.js): plain ASCII. */
const FILE_START = /^[\x20-\x7e]{3,16}$/;
/** Files the editor opens itself: an importer may not take them over. */
const OWN_EXTENSIONS = Object.freeze([".sngzip", PACKAGE_EXTENSION]);

export const isVersion = (value) => typeof value === "string" && VERSION.test(value);

/** An Error the editor shows in its own language: `errors.importers.<code>` (src/i18n/errors.js). */
export function importerError(code, message, params) {
  return Object.assign(new Error(message), { code: `importers.${code}`, params });
}

function badManifest(detail) {
  return importerError("badManifest", `The importer's manifest is not valid: ${detail}`, { detail });
}

/**
 * A text from an importer as one line the editor may show: control and direction characters could make a name or an
 * address read as something else.
 */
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

/** An https address without a login in it, or null. */
export function httpsUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The manifest as the editor uses it: known fields only, checked. Throws a coded error.
 * @param {string|object} source
 */
export function readManifest(source) {
  let raw = source;
  if (typeof source === "string") {
    try {
      raw = JSON.parse(source);
    } catch {
      throw badManifest("it is not JSON");
    }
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
  // The browser decides what a web page may read, so only the desktop app can keep this promise.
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
    // Files without an ending are known by their first letters. Editors up to 1.0.2 do not know the field.
    const startsWith = [...new Set(list(entry.startsWith, `${at}.startsWith`, 12))];
    if (startsWith.some((start) => typeof start !== "string" || !FILE_START.test(start) || !start.trim())) throw badManifest(`${at}.startsWith is not usable`);
    const icon = text(entry.icon, `${at}.icon`, { max: 60 });
    // The title of a second tile, for many files in a row (batch/batchImport.js); empty: one file at a time.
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
    id,
    version,
    api: raw.api,
    name: text(raw.name, "name", { max: 60, required: true }),
    author: text(raw.author, "author", { max: 60, required: true }),
    description: text(raw.description, "description", { max: 300 }),
    editions,
    internet,
    imports,
    updates,
  };
}

/** @returns {number} below 0 when `a` is the older version */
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

function bytesOf(base64, length) {
  try {
    const binary = atob(String(base64));
    if (binary.length !== length) return null;
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** What is signed. The lengths keep one text from sliding into the other. */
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

/**
 * Reads and checks a package file. Throws a coded error.
 * @param {string} source - the file's text
 * @returns {Promise<{ manifest: object, code: string, publicKey: string, source: string }>}
 */
export async function readPackage(source) {
  const broken = () => importerError("notAPackage", "This file is not an importer");
  if (typeof source !== "string" || !source.length) throw broken();
  if (source.length > MAX_PACKAGE_BYTES) throw importerError("tooBig", "The importer file is too big");
  let raw;
  try {
    raw = JSON.parse(source);
  } catch {
    throw broken();
  }
  if (!raw || typeof raw !== "object" || !Number.isInteger(raw.louditudeImporter)) throw broken();
  if (raw.louditudeImporter > PACKAGE_FORMAT) {
    throw importerError("needsNewerEditor", "The importer package needs a newer editor");
  }
  if (typeof raw.manifest !== "string" || typeof raw.code !== "string" || !raw.code.trim()) throw broken();

  const unsigned = () => importerError("badSignature", "The importer's signature does not match its contents");
  const keyBytes = bytesOf(raw.publicKey, 65);
  const signature = bytesOf(raw.signature, 64);
  if (!keyBytes || !signature) throw unsigned();
  const algorithm = { name: "ECDSA", namedCurve: "P-256" };
  let valid = false;
  try {
    const key = await crypto.subtle.importKey("raw", keyBytes, algorithm, false, ["verify"]);
    valid = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, signedBytes(raw.manifest, raw.code));
  } catch {
    valid = false;
  }
  if (!valid) throw unsigned();

  return { manifest: readManifest(raw.manifest), code: raw.code, publicKey: raw.publicKey, source };
}

/**
 * May `next` replace `current` (the installed one, or null)? Throws a coded error when not.
 * @returns {"install"|"update"|"same"|"older"}
 */
export function comparePackages(current, next) {
  if (!current) return "install";
  if (current.manifest.id !== next.manifest.id) {
    throw importerError("otherImporter", "The update is a different importer");
  }
  if (current.publicKey !== next.publicKey) {
    throw importerError("otherAuthor", "The update is signed by someone else", { name: current.manifest.name });
  }
  const difference = compareVersions(next.manifest.version, current.manifest.version);
  return difference > 0 ? "update" : difference < 0 ? "older" : "same";
}
