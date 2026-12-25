/**
 * The folder a batch import saves its songs into (docs/flows/batch-import.md): the desktop app's own window and disk
 * (electron/song-folder.cjs), or the browser's folder picker. Chrome and Edge have one; Firefox and Safari do not, and
 * there a page cannot save many files.
 *
 * @typedef {object} SongFolder
 * @property {string} name - the path in the desktop app, only the folder's name in a browser
 * @property {() => Promise<boolean>} allow - may the editor write there? A browser asks again after a restart, and only
 *   right after a click.
 * @property {() => Promise<string[]>} files - the names in it
 * @property {(name: string) => Promise<string|null>} read - a text file, null when there is none
 * @property {(name: string) => Promise<Blob>} [song] - a song file; the desktop app only, where songs are split
 * @property {(name: string, data: Blob|string) => Promise<void>} write
 * @property {null | (() => Promise<void>)} open - shows it in Explorer or Finder; a browser cannot
 */
import { getSongFolderBridge } from "./electronShell";
import { resultError } from "@/i18n/errors";

const DATABASE = "louditude-song-folder";
const STORE = "folder";
const WRITE = { mode: "readwrite" };

export function canSaveToFolder() {
  return Boolean(getSongFolderBridge()) || typeof window.showDirectoryPicker === "function";
}

async function answered(request) {
  const result = await request;
  if (!result?.ok) throw resultError(result, "The folder does not answer");
  return result;
}

/** @returns {SongFolder} */
function desktopFolder(bridge, path) {
  return {
    name: path,
    allow: async () => true,
    files: async () => (await answered(bridge.files())).names,
    read: async (name) => (await answered(bridge.read(name))).text,
    song: async (name) => new Blob([(await answered(bridge.song(name))).bytes]),
    write: async (name, data) => {
      await answered(bridge.write(name, data instanceof Blob ? await data.arrayBuffer() : data));
    },
    open: async () => {
      await answered(bridge.open());
    },
  };
}

/** @param {FileSystemDirectoryHandle} handle @returns {SongFolder} */
export function browserFolder(handle) {
  return {
    name: handle.name,
    allow: async () => (await handle.queryPermission(WRITE)) === "granted" || (await handle.requestPermission(WRITE)) === "granted",
    files: async () => {
      const names = [];
      for await (const name of handle.keys()) names.push(name);
      return names;
    },
    read: async (name) => {
      try {
        return await (await (await handle.getFileHandle(name)).getFile()).text();
      } catch (error) {
        if (error?.name === "NotFoundError") return null;
        throw error;
      }
    },
    // The browser writes into a file of its own and puts it in place on close: a full disk leaves no half song.
    write: async (name, data) => {
      const stream = await (await handle.getFileHandle(name, { create: true })).createWritable();
      try {
        await stream.write(data);
        await stream.close();
      } catch (error) {
        await stream.abort().catch(() => {});
        throw error;
      }
    },
    open: null,
  };
}

function withStore(mode, action) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction(STORE, mode);
      const asked = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => {
        database.close();
        resolve(asked.result);
      };
      transaction.onerror = transaction.onabort = () => {
        database.close();
        reject(transaction.error);
      };
    };
  });
}

/** The folder of the last time, null when there is none or it is gone. */
export async function lastSongFolder() {
  const bridge = getSongFolderBridge();
  if (bridge) {
    const { path } = await answered(bridge.current());
    return path ? desktopFolder(bridge, path) : null;
  }
  const handle = await withStore("readonly", (store) => store.get("last")).catch(() => null);
  return handle ? browserFolder(handle) : null;
}

/** Asks for a folder, right after a click. Null when the player picked none. */
export async function chooseSongFolder() {
  const bridge = getSongFolderBridge();
  if (bridge) {
    const { path } = await answered(bridge.choose());
    return path ? desktopFolder(bridge, path) : null;
  }
  try {
    const handle = await window.showDirectoryPicker({ id: "louditude-songs", ...WRITE });
    await withStore("readwrite", (store) => store.put(handle, "last")).catch(() => {});
    return browserFolder(handle);
  } catch (error) {
    if (error?.name === "AbortError") return null;
    throw error;
  }
}

/** Keeps the computer awake while `work` runs. A browser does it only while the page is in sight. */
export async function whileAwake(work) {
  const shell = window.musicEditorShell;
  let lock = null;
  const lockScreen = async () => {
    lock = document.visibilityState === "visible" ? await navigator.wakeLock?.request("screen").catch(() => null) : null;
  };
  if (shell?.keepAwake) shell.keepAwake(true);
  else {
    await lockScreen();
    // The browser takes the lock back whenever the page is out of sight.
    document.addEventListener("visibilitychange", lockScreen);
  }
  try {
    return await work();
  } finally {
    if (shell?.keepAwake) shell.keepAwake(false);
    else {
      document.removeEventListener("visibilitychange", lockScreen);
      await lock?.release().catch(() => {});
    }
  }
}
