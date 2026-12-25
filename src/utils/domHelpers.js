// DOM utilities kept separate from core logic so services can stay testable.
import { downloadResult } from "@/platform/electronShell";

/**
 * Opens a hidden file input and resolves with the selected file (or null if none).
 */
export function openFileDialog({ accept = "*/*" } = {}) {
  return pickFiles({ accept, multiple: false }).then((files) => files[0] || null);
}

/** Several files at once (New song's track list). Resolves [] when nothing was picked. */
export function openFilesDialog({ accept = "*/*" } = {}) {
  return pickFiles({ accept, multiple: true });
}

/** Every file of a folder the user picks, subfolders included. */
export function openFolderDialog() {
  return pickFiles({ accept: "", multiple: true, folder: true });
}

/** More than one plain file was dropped: a folder, or several files. */
export function isManyFiles(dataTransfer) {
  const items = [...(dataTransfer?.items ?? [])].filter((item) => item.kind === "file");
  return items.length > 1 || items.some((item) => item.webkitGetAsEntry?.()?.isDirectory);
}

/** The dropped files, folders with everything in them. Call it in the drop event itself: later its list is empty. */
export async function droppedFiles(dataTransfer) {
  const entries = [];
  const files = [];
  for (const item of dataTransfer?.items ?? []) {
    const entry = item.webkitGetAsEntry?.();
    if (entry) entries.push(entry);
    else if (item.kind === "file") files.push(item.getAsFile());
  }
  const add = async (entry) => {
    if (entry.isFile) files.push(await new Promise((resolve, reject) => entry.file(resolve, reject)));
    else {
      const reader = entry.createReader();
      // A folder's entries come in portions; an empty one is the end.
      for (;;) {
        const portion = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!portion.length) break;
        for (const child of portion) await add(child);
      }
    }
  };
  for (const entry of entries) await add(entry);
  return files;
}

function pickFiles({ accept, multiple, folder = false }) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.webkitdirectory = folder;

    const handleChange = (event) => {
      const fileList = event.target?.files;
      const files = fileList ? Array.from(fileList) : [];
      cleanup();
      resolve(files);
    };

    const cleanup = () => {
      input.removeEventListener("change", handleChange);
      if (input.parentNode) {
        input.parentNode.removeChild(input);
      }
    };

    input.addEventListener("change", handleChange);
    input.style.display = "none";
    document.body.appendChild(input);
    input.click();
  });
}

/**
 * Triggers a download for the provided Blob and suggested filename.
 *
 * @returns {Promise<'completed' | 'cancelled' | 'interrupted' | 'unknown'>} how it ended; a browser does not tell
 */
export function triggerDownload(blob, filename) {
  if (!(blob instanceof Blob)) {
    throw new Error("triggerDownload expected a Blob instance.");
  }

  const safeName = filename || "download";
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);

  link.href = url;
  link.download = safeName;
  link.style.display = "none";

  const result = downloadResult(url);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  URL.revokeObjectURL(url);
  return result;
}
