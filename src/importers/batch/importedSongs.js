/**
 * What earlier batches put into a folder (docs/flows/batch-import.md): a small list beside the songs. A second start
 * skips what is there already, and one song that comes in two files (for PC and for Mac, or downloaded twice) is saved
 * once.
 */
export const LIST_NAME = ".louditude-imports.json";
const FORMAT = 1;
const SONG_FILE = ".sngzip";
/** Folders refuse a name longer than 255 bytes, and " (2)", ".sngzip" and ".part" are still added. */
const MAX_NAME_BYTES = 200;

/** The same notes at the same times make the same song, whatever the file is called and however its sound is packed. */
export async function signatureOf(draft) {
  const about = JSON.stringify([draft.artist, draft.title, draft.barStarts.map((time) => Math.round(time * 1000)), draft.parts.map(({ name, type }) => [name, type])]);
  const bytes = new Uint8Array(await new Blob([about, draft.score.file]).arrayBuffer());
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const isSame = (record, { file, song }) => record.source === file.name && record.size === file.size && record.song === song;

export class ImportedSongs {
  /** @param {import("@/platform/songFolder").SongFolder} folder */
  static async open(folder) {
    const songs = new ImportedSongs();
    songs.folder = folder;
    songs.files = new Set((await folder.files()).map((name) => name.toLowerCase()));
    songs.records = [];
    try {
      const list = JSON.parse((await folder.read(LIST_NAME)) ?? "null");
      if (list?.format === FORMAT && Array.isArray(list.songs)) songs.records = list.songs.filter((record) => typeof record?.file === "string");
    } catch (error) {
      console.warn("[batch] the list of imported songs cannot be read, a new one is made", error);
    }
    return songs;
  }

  /** The record of a file imported earlier whose song is still there, or undefined. */
  find(item) {
    return this.records.find((record) => isSame(record, item) && this.files.has(record.file.toLowerCase()));
  }

  /** The same song from another file. */
  twin(signature) {
    return this.records.find((record) => record.signature === signature && this.files.has(record.file.toLowerCase()));
  }

  /** Has this song been split into stems by a batch? */
  hasStems(file) {
    return this.records.some((record) => record.file === file && record.stems === true);
  }

  /** The song of this file with its stems, or without `data`: it needs none. */
  async addStems(file, data = null) {
    if (data) await this.folder.write(file, data);
    for (const record of this.records) if (record.file === file) record.stems = true;
    await this.saveList();
  }

  /** `name`, or "Name (2).sngzip" when it is taken: the game numbers its songs the same way. */
  freeName(name) {
    const letters = [...name.slice(0, -SONG_FILE.length)];
    while (new TextEncoder().encode(letters.join("")).length > MAX_NAME_BYTES) letters.pop();
    const base = letters.join("").trim();
    for (let number = 1; ; number++) {
      const free = `${base}${number > 1 ? ` (${number})` : ""}${SONG_FILE}`;
      if (!this.files.has(free.toLowerCase())) return free;
    }
  }

  /** Notes a song down, saved (`data`) or already there. */
  async add({ file, song }, { songs, signature, name, data = null }) {
    if (data) {
      await this.folder.write(name, data);
      this.files.add(name.toLowerCase());
    }
    this.records = this.records.filter((record) => !isSame(record, { file, song }));
    this.records.push({ source: file.name, size: file.size, song, songs, signature, file: name });
    await this.saveList();
  }

  saveList() {
    return this.folder.write(LIST_NAME, JSON.stringify({ format: FORMAT, songs: this.records }, null, 1));
  }
}
