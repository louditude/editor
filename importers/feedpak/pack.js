/** The song package: a ZIP with manifest.yaml, which names every other file. */
import JSZip from "jszip";
import YAML from "yaml";

const MANIFEST = /(?:^|\/)manifest\.ya?ml$/i;
/** Every 1.x says the same things as 1.0, only more of them. */
const MAJOR = 1;

export const failure = (code, params) => Object.assign(new Error(code), { code, params });

export const list = (value) => (Array.isArray(value) ? value : []);
export const text = (value) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
/** A number, or the fallback: files made by hand hold "", null and words. */
export const number = (value, fallback = NaN) => (value !== null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : fallback);

/** JSON, also with comments (.jsonc) and a byte order mark. */
export function parseJson(source) {
  const bare = source.replace(/^\uFEFF/, "");
  try {
    return JSON.parse(bare);
  } catch {
    // A string is taken whole, so that "http://…" in it is no comment.
    return JSON.parse(bare.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[^]*?\*\//g, (part) => (part[0] === '"' ? part : " ")));
  }
}

/** A path of the manifest, or "": the format allows only plain ones that stay inside the package. */
function safePath(value) {
  const path = text(value).replace(/^(?:\.\/)+/, "");
  return path && !/^\/|[:\\]|(?:^|\/)\.\.(?:\/|$)/.test(path) ? path : "";
}

/**
 * @param {Blob} file
 * @returns {Promise<{ manifest: object, bytes: (path: unknown) => Promise<Uint8Array|null>, json: (path: unknown) => Promise<any> }>}
 *   `bytes` and `json` give null for a file that is not there
 */
export async function openPack(file) {
  const buffer = await file.arrayBuffer();
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    // "PK" at the start: a ZIP that breaks off.
    throw failure(new DataView(buffer).byteLength > 4 && new DataView(buffer).getUint16(0) === 0x504b ? "damaged" : "notPack");
  }
  // Some zip the folder itself and not what is in it.
  const names = Object.keys(zip.files).filter((name) => MANIFEST.test(name)).sort((a, b) => a.split("/").length - b.split("/").length);
  if (!names.length) throw failure("notPack");
  const root = names[0].slice(0, names[0].lastIndexOf("/") + 1);
  const read = (name, type) => zip.files[name].async(type).catch(() => {
    throw failure("damaged");
  });

  let manifest;
  try {
    manifest = YAML.parse((await read(names[0], "string")).replace(/^\uFEFF/, ""));
  } catch (error) {
    throw error.code === "damaged" ? error : failure("damaged");
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw failure("notPack");
  if (parseInt(text(manifest.feedpak_version) || "1", 10) > MAJOR) throw failure("newer");

  const find = (path) => {
    const name = safePath(path) && `${root}${safePath(path)}`;
    return name && zip.files[name] && !zip.files[name].dir ? name : "";
  };
  return {
    manifest,
    bytes: async (path) => (find(path) ? read(find(path), "uint8array") : null),
    json: async (path) => (find(path) ? parseJson(await read(find(path), "string")) : null),
  };
}
