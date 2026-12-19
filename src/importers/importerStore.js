/**
 * The installed importers (game ADR 0145): kept on this computer only, in the browser's or the desktop app's own
 * database, as the package files they came in. Every start reads and checks them again (packageFormat.js).
 */
import { reactive } from "vue";
import { EDITION } from "@/platform/edition";
import { compareVersions, comparePackages, importerError, isVersion, readPackage } from "./packageFormat.js";
import { lookUp } from "./repository.js";

const DATABASE = "louditude-importers";
const STORE = "packages";
/** localStorage: importer id -> { at, version, address }, what the last check for updates found. */
const CHECKS_KEY = "louditude-editor.importers.checks";
/** GitLab answers 60 requests an hour from one network, its web pages included (2026-12-19), so the editor asks rarely. */
const CHECK_PAUSE_MS = 3600 * 1000;

export const importerState = reactive({
  loaded: false,
  /** @type {Array<{ manifest: object, code: string, publicKey: string, address: string }>} by name */
  items: [],
  /** Newer versions found by checkForUpdates: importer id -> { version, address } */
  updates: {},
});

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore(mode, action) {
  const database = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

/** Reads the installed importers; one that no longer reads (a damaged record) is left out, the others stay. */
export async function loadImporters() {
  const records = await withStore("readonly", (store) => store.getAll());
  const items = [];
  for (const record of records) {
    try {
      const { manifest, code, publicKey } = await readPackage(record.source);
      items.push({ manifest, code, publicKey, address: record.address || "" });
    } catch (error) {
      console.warn("[importers] skipped", record.id, error);
    }
  }
  items.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  importerState.items = items;
  importerState.loaded = true;
}

/** Throws when this edition cannot run the importer. */
function assertUsable(manifest) {
  if (!manifest.editions.includes(EDITION)) {
    throw importerError(EDITION === "light" ? "fullOnly" : "lightOnly", "The importer is for the other edition", { name: manifest.name });
  }
}

/**
 * Reads a package before the user is asked; nothing is stored yet.
 * @param {{ file?: File, address?: string }} source
 * @returns {Promise<{ package: object, address: string, change: "install"|"update"|"same"|"older", current: object|null }>}
 */
export async function inspectImporter({ file, address = "" }, { signal } = {}) {
  let text;
  let from = "";
  if (file) {
    text = await file.text();
  } else {
    const found = await lookUp(address, { signal });
    text = await found.packageText();
    from = found.address;
  }
  const candidate = await readPackage(text);
  assertUsable(candidate.manifest);
  const current = importerState.items.find((item) => item.manifest.id === candidate.manifest.id) || null;
  return { package: candidate, address: from || current?.address || "", change: comparePackages(current, candidate), current };
}

/** Stores an importer the user agreed to (the result of inspectImporter). */
export async function installImporter({ package: candidate, address }) {
  await withStore("readwrite", (store) => store.put({ id: candidate.manifest.id, source: candidate.source, address }));
  delete importerState.updates[candidate.manifest.id];
  await loadImporters();
}

export async function removeImporter(id) {
  await withStore("readwrite", (store) => store.delete(id));
  delete importerState.updates[id];
  await loadImporters();
}

/** The places the editor asks for a newer version: where the importer came from, and the addresses in its manifest. */
export function updatePlaces({ manifest, address }) {
  return [...new Set([address, ...manifest.updates])].filter(Boolean);
}

function savedChecks() {
  try {
    return JSON.parse(localStorage.getItem(CHECKS_KEY)) || {};
  } catch {
    return {};
  }
}

/** Each address once, also when the catalogue leads to the repository that is asked anyway. */
function fetchOnce() {
  const answers = new Map();
  return async (url, options) => {
    if (!answers.has(url)) answers.set(url, fetch(url, options));
    return (await answers.get(url)).clone();
  };
}

/**
 * Looks for newer versions, at most once an hour for each importer; in between the last answer counts. All places are
 * asked and the newest version counts: a repository that is gone, or that was taken over and hides an update, does not
 * stop the catalogue from telling. Quiet: no connection is no error here.
 */
export async function checkForUpdates({ signal } = {}) {
  const checks = savedChecks();
  const fetchImpl = fetchOnce();
  await Promise.all(importerState.items.map(async (item) => {
    const { manifest } = item;
    const age = Date.now() - checks[manifest.id]?.at;
    if (!(age >= 0 && age < CHECK_PAUSE_MS)) {
      let answered = false;
      const answers = await Promise.all(updatePlaces(item).map((place) => lookUp(place, { signal, fetchImpl }).then((found) => {
        answered = true;
        return found;
      }, (error) => {
        // A server that had enough of us is left alone for the hour too.
        if (error.code === "importers.tooManyRequests") answered = true;
        if (!signal?.aborted) console.info("[importers] no answer about updates", manifest.id, place, error.message);
        return null;
      })));
      if (signal?.aborted) return;
      const newest = answers
        .filter((found) => found?.id === manifest.id && isVersion(found.version))
        .sort((a, b) => compareVersions(b.version, a.version))[0];
      if (answered) checks[manifest.id] = { at: Date.now(), version: newest?.version, address: newest?.address };
      else delete checks[manifest.id];
    }
    const { version, address } = checks[manifest.id] || {};
    if (isVersion(version) && compareVersions(version, manifest.version) > 0) importerState.updates[manifest.id] = { version, address };
    else delete importerState.updates[manifest.id];
  }));
  if (signal?.aborted) return;
  try {
    localStorage.setItem(CHECKS_KEY, JSON.stringify(checks));
  } catch {
    // Without storage every opening asks again.
  }
}

/** Every import the installed importers offer. */
export function installedImports() {
  return importerState.items.flatMap((importer) => importer.manifest.imports.map((entry) => ({ ...entry, importer })));
}

/** The imports that take a file of this name. */
export function importsForFile(name) {
  const lower = String(name || "").toLowerCase();
  return installedImports().filter((entry) => entry.extensions.some((extension) => lower.endsWith(extension)));
}
