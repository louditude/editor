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

function pickFiles({ accept, multiple }) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;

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
