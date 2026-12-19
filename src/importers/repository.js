/**
 * Where an importer is read from (game ADR 0145): the page of a GitHub or GitLab repository as people copy it, or the
 * https address of a package / repository file anywhere else.
 *
 * A web page may read GitHub's raw files and GitLab's files API, but not GitHub release files or GitLab's "/-/raw/"
 * links (measured 2026-12-19), so the Light edition needs the package in the repository itself.
 *
 * Pure but for the `fetch` it is given.
 */
import { MAX_PACKAGE_BYTES, PACKAGE_EXTENSION, REPOSITORY_FILE, httpsUrl, importerError, readManifest } from "./packageFormat.js";

/** The repository file names a version and a package: far below this. */
const MAX_REPOSITORY_FILE_BYTES = 64 * 1024;
const REPOSITORY_FILE_TIMEOUT_MS = 20000;
const PACKAGE_TIMEOUT_MS = 180000;

const GITHUB_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9_-])?$/;

const gitlabFile = (project, branch, path) =>
  `https://gitlab.com/api/v4/projects/${encodeURIComponent(project)}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(branch)}`;
const githubFile = (owner, repo, branch, path) =>
  `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${path.split("/").map(encodeURIComponent).join("/")}`;

function decoded(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/**
 * @param {string} input - what the user pasted
 * @returns {{ url: string, file: (path: string) => string }} `url`: the file to read first; `file`: the address of
 *   another file next to it
 */
export function resolveAddress(input) {
  const bad = () => importerError("badAddress", "This is not the address of an importer");
  let value = String(input ?? "").trim();
  if (!value) throw bad();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) value = `https://${value}`;
  const href = httpsUrl(value);
  if (!href) throw bad();
  const url = new URL(href);
  const parts = url.pathname.split("/").filter(Boolean).map(decoded);
  // "%2F" or ".." inside a part would lead out of the repository the address names, to somebody else's.
  if (parts.some((part) => part === "." || part === ".." || /[\\/]/.test(part))) throw bad();
  const host = url.hostname.replace(/^www\./, "");

  if (host === "github.com") {
    const [owner, rawRepo, kind, branch, ...rest] = parts;
    const repo = rawRepo?.replace(/\.git$/, "");
    if (!GITHUB_NAME.test(owner || "") || !GITHUB_NAME.test(repo || "")) throw bad();
    const ref = ["blob", "raw", "tree"].includes(kind) && branch ? branch : "HEAD";
    const path = ["blob", "raw"].includes(kind) && rest.length ? rest.join("/") : REPOSITORY_FILE;
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
    return { url: githubFile(owner, repo, ref, path), file: (name) => githubFile(owner, repo, ref, folder + name) };
  }

  if (host === "gitlab.com" && parts[0] !== "api") {
    const dash = parts.indexOf("-");
    const project = (dash < 0 ? parts : parts.slice(0, dash)).join("/").replace(/\.git$/, "");
    if (project.split("/").length < 2) throw bad();
    const [kind, branch, ...rest] = dash < 0 ? [] : parts.slice(dash + 1);
    const ref = ["blob", "raw", "tree"].includes(kind) && branch ? branch : "HEAD";
    const path = ["blob", "raw"].includes(kind) && rest.length ? rest.join("/") : REPOSITORY_FILE;
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
    return { url: gitlabFile(project, ref, path), file: (name) => gitlabFile(project, ref, folder + name) };
  }

  if (parts.length && /\.[a-z0-9]+$/i.test(parts[parts.length - 1])) {
    return { url: href, file: (name) => new URL(name.split("/").map(encodeURIComponent).join("/"), href).href };
  }
  const base = href.replace(/[?#].*$/, "").replace(/\/?$/, "/");
  return { url: base + REPOSITORY_FILE, file: (name) => base + name.split("/").map(encodeURIComponent).join("/") };
}

/** The body as text, read no further than the limit: the server's word about its length is not taken. */
async function readBody(response, limit) {
  const tooBig = () => importerError("tooBig", "The importer file is too big");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return body + decoder.decode();
    size += value.length;
    if (size > limit) {
      reader.cancel().catch(() => {});
      throw tooBig();
    }
    body += decoder.decode(value, { stream: true });
  }
}

async function readText(url, fetchImpl, signal) {
  const unreachable = (detail) => importerError("unreachable", `Could not read ${url}: ${detail}`, { host: new URL(url).hostname });
  const isRepositoryFile = url.includes(REPOSITORY_FILE);
  const timeout = AbortSignal.timeout(isRepositoryFile ? REPOSITORY_FILE_TIMEOUT_MS : PACKAGE_TIMEOUT_MS);
  try {
    // "no-cache" asks the server whether the copy in the browser's cache is still the current one.
    const response = await fetchImpl(url, {
      cache: "no-cache", credentials: "omit", referrerPolicy: "no-referrer", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (response.url && !httpsUrl(response.url)) throw unreachable(`it leads to ${response.url}`);
    if (response.status === 404) throw importerError("notFound", `There is no importer at ${url}`);
    if (response.status === 429) throw importerError("tooManyRequests", `Too many requests to ${url}`, { host: new URL(url).hostname });
    if (!response.ok) throw unreachable(`HTTP ${response.status}`);
    return await readBody(response, isRepositoryFile ? MAX_REPOSITORY_FILE_BYTES : MAX_PACKAGE_BYTES);
  } catch (error) {
    if (signal?.aborted || String(error.code).startsWith("importers.")) throw error;
    throw unreachable(error.message);
  }
}

/**
 * What an address offers: the repository file names the version and the package, so a check for updates does not
 * download the package.
 *
 * @returns {Promise<{ address: string, id: string|null, version: string|null, packageText: () => Promise<string> }>}
 */
export async function lookUp(address, { fetchImpl = (...args) => fetch(...args), signal, followMove = true } = {}) {
  const place = resolveAddress(address);
  const body = await readText(place.url, fetchImpl, signal);
  let raw = null;
  try {
    raw = JSON.parse(body);
  } catch {
    throw importerError("notFound", `No importer at ${place.url}`);
  }
  // The address of a package itself.
  if (raw?.louditudeImporter) {
    const manifest = typeof raw.manifest === "string" ? readManifest(raw.manifest) : null;
    return { address, id: manifest?.id ?? null, version: manifest?.version ?? null, packageText: async () => body };
  }
  // A list that outlives the repository (the catalogue) says where the importer lives now. One step, no chains.
  if (raw?.movedTo && followMove) return lookUp(raw.movedTo, { fetchImpl, signal, followMove: false });
  const name = raw?.package;
  if (typeof name !== "string" || !name.endsWith(PACKAGE_EXTENSION) || name.includes("..") || /^[/\\]|[\\:?#]/.test(name)) {
    throw importerError("notFound", `No importer at ${place.url}`);
  }
  return {
    address,
    id: typeof raw.id === "string" ? raw.id : null,
    version: typeof raw.version === "string" ? raw.version : null,
    packageText: () => readText(place.file(name), fetchImpl, signal),
  };
}
