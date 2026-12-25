/**
 * Which import takes a file: by the ending of its name, or by the text it starts with, for kinds of files that have no
 * ending (docs/architecture/importers.md § The manifest).
 */

/** The longest `startsWith` a manifest may name. */
export const MAX_START = 16;

/** An import that takes files at all; one that does not asks for what it needs itself. */
export const wantsFile = (entry) => entry.extensions.length > 0 || entry.startsWith.length > 0;

/** What the window calls such files: ".abc", or their first letters. */
export const fileKinds = (entry) => [...entry.extensions, ...entry.startsWith.map((start) => start.trim())].join(" / ");

/** For the file picker: a file known by its start can have any name. */
export const pickerFilter = (entry) => (entry.startsWith.length ? "" : entry.extensions.join(","));

const byName = (entry, file) => entry.extensions.some((extension) => file.name.toLowerCase().endsWith(extension));

/**
 * @param {Array<{ extensions: string[], startsWith: string[] }>} entries
 * @param {File} file
 * @returns {Promise<Array<object>>} those of the entries that take the file
 */
export async function importsThatTake(entries, file) {
  const asked = entries.filter((entry) => entry.startsWith.length && !byName(entry, file));
  let start = "";
  if (asked.length) {
    // A file that cannot be read is nobody's by its start; whoever opens it by its name says what is wrong.
    const bytes = await file.slice(0, MAX_START).arrayBuffer().catch(() => new ArrayBuffer(0));
    start = String.fromCharCode(...new Uint8Array(bytes));
  }
  return entries.filter((entry) => byName(entry, file) || entry.startsWith.some((text) => start.startsWith(text)));
}
