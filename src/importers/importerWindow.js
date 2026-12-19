/**
 * The window an importer asks the editor to show (docs/architecture/importers.md): the importer describes the contents and
 * the editor draws them with its own controls (ImporterWindow.vue), so every importer has a window of its own and all
 * of them look like the editor. The description comes from code the editor does not trust: this reads the known
 * elements and fields only, with limits.
 *
 * Pure: runs in Node (tests).
 */
import { cleanText, importerError } from "./packageFormat.js";
import { readStemOptions } from "./songDraft.js";

const MAX_NODES = 10000;
const MAX_DEPTH = 12;

const bad = (detail) => importerError("failed", `The importer stopped: ${detail}`, { detail });
const line = (value, max = 300) => (typeof value === "string" || typeof value === "number" ? cleanText(value).slice(0, max) : "");
const number = (value) => (Number.isFinite(value) ? value : undefined);
/** What the editor sends back to say "this was used": a number the importer's side gave (frame.js). */
const call = (value) => (Number.isInteger(value) ? value : null);
const icon = (value) => (/^mdi-[a-z0-9-]{1,50}$/.test(value) ? value : "");

/** Reads one window. `count` keeps a runaway list from freezing the editor. */
class Reader {
  constructor(blobs) {
    this.blobs = blobs;
    this.count = 0;
  }

  list(value, what) {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw bad(`${what} in its window is not a list`);
    this.count += value.length;
    if (this.count > MAX_NODES) throw bad(`its window has more than ${MAX_NODES} elements`);
    return value;
  }

  /** A file the importer's side announced (frame.js sends each file once and then its number). */
  file(value) {
    return this.blobs.get(value?.blob) ?? null;
  }

  options(raw, type) {
    const options = this.list(raw.options, `the options of "${type}"`).map((option) => {
      const entry = option !== null && typeof option === "object" ? option : { value: option };
      return {
        value: line(entry.value),
        label: line(entry.label) || line(entry.value),
        note: line(entry.note),
        icon: icon(entry.icon),
        image: this.file(entry.image),
      };
    });
    if (new Set(options.map((option) => option.value)).size !== options.length) throw bad(`"${type}" in its window has two options with the same value`);
    return options;
  }

  content(value, depth) {
    if (depth > MAX_DEPTH) throw bad("its window is nested too deep");
    // The key is the place in the importer's own list, gaps included: `warn && { … }` above a field does not rebuild it.
    return this.list(value, "the content")
      .map((entry, key) => (entry === null || entry === undefined || entry === false || entry === "" ? null : { ...this.element(entry, depth), key }))
      .filter(Boolean);
  }

  button(raw) {
    return { type: "button", label: line(raw?.label, 60), icon: icon(raw?.icon), primary: raw?.primary === true, disabled: raw?.disabled === true, click: call(raw?.click) };
  }

  element(raw, depth) {
    if (typeof raw !== "object") return { type: "paragraph", text: line(raw, 2000) };
    const base = {
      type: raw.type,
      label: line(raw.label),
      hint: line(raw.hint, 500),
      disabled: raw.disabled === true,
      change: call(raw.change),
      grow: raw.grow === true,
      width: raw.width > 0 && raw.width <= 2000 ? Number(raw.width) : undefined,
    };
    switch (raw.type) {
      case "heading":
      case "note":
        return { ...base, text: line(raw.text, 2000) };
      case "alert":
        return { ...base, text: line(raw.text, 2000), kind: ["info", "success", "warning", "error"].includes(raw.kind) ? raw.kind : "info" };
      case "steps":
        return { ...base, items: this.list(raw.items, "the steps").map((item) => line(item, 60)), current: number(raw.current) ?? 0 };
      case "progress":
        return { ...base, value: number(raw.value) === undefined ? null : Math.min(1, Math.max(0, raw.value)) };
      case "divider":
        return base;
      case "row":
      case "column":
      case "box":
        return { ...base, content: this.content(raw.content, depth + 1) };
      case "group":
        return { ...base, open: raw.open === true, content: this.content(raw.content, depth + 1) };
      case "table":
        return {
          ...base,
          columns: this.list(raw.columns, "the columns").map((column) => ({ title: line(typeof column === "object" ? column?.title : column), width: number(column?.width) })),
          rows: this.list(raw.rows, "the rows").map((cells) => this.list(cells, "a row").map((cell) => this.content(Array.isArray(cell) ? cell : [cell], depth + 1))),
        };
      case "button":
        return { ...base, ...this.button(raw) };
      case "image":
        return { ...base, file: this.file(raw.file), height: raw.height > 0 && raw.height <= 2000 ? Number(raw.height) : undefined, click: call(raw.click) };
      case "player":
        return { ...base, file: this.file(raw.file) };
      case "text":
        return { ...base, value: line(raw.value, 2000), placeholder: line(raw.placeholder), icon: icon(raw.icon) };
      case "number":
      case "slider":
        return { ...base, value: number(raw.value) ?? null, min: number(raw.min), max: number(raw.max), step: number(raw.step) };
      case "switch":
        return { ...base, value: raw.value === true };
      case "select":
      case "choice":
        return { ...base, options: this.options(raw, raw.type), value: line(raw.value) };
      case "choices":
        return { ...base, options: this.options(raw, raw.type), value: this.list(raw.value, "the value").map((value) => line(value)) };
      case "files":
        return {
          ...base,
          extensions: this.list(raw.extensions, "the extensions").map((value) => String(value).toLowerCase()).filter((value) => /^\.[a-z0-9]{1,12}$/.test(value)),
          multiple: raw.multiple === true,
          value: this.list(raw.value, "the value").map((value) => this.file(value)).filter(Boolean),
        };
      case "stems":
        return { ...base, guitars: this.list(raw.guitars, "the guitars").map((name) => line(name, 60)), value: readStemOptions(raw.value) };
      case "audioFiles":
        return {
          ...base,
          max: Math.min(24, Math.max(1, number(raw.max) ?? 1)),
          value: this.list(raw.value, "the value").map((row) => ({ name: line(row?.name, 80), file: this.file(row?.file), seconds: number(row?.seconds) ?? null })).filter((row) => row.file),
        };
      default:
        throw bad(`its window has an element the editor does not know: "${line(raw.type, 40)}"`);
    }
  }
}

/**
 * @param {object} raw - what the importer's side sent
 * @param {Map<number, Blob>} blobs - the files it announced so far
 * @returns {{ title: string, wide: boolean, content: object[], buttons: object[] }} Throws a coded error.
 */
export function readWindow(raw, blobs = new Map()) {
  if (!raw || typeof raw !== "object") throw bad("its window cannot be read");
  const reader = new Reader(blobs);
  return {
    title: line(raw.title),
    wide: raw.wide === true,
    content: reader.content(raw.content, 1),
    buttons: reader.list(raw.buttons, "the buttons").filter(Boolean).slice(0, 5).map((button) => reader.button(button)),
  };
}
