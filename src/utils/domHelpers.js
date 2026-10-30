// DOM utilities kept separate from core logic so services can stay testable.

/**
 * Opens a hidden file input and resolves with the selected file (or null if none).
 */
export function openFileDialog({ accept = "*/*" } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;

    const handleChange = (event) => {
      const fileList = event.target?.files;
      const file = fileList && fileList.length ? fileList[0] : null;
      cleanup();
      resolve(file || null);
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

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  URL.revokeObjectURL(url);
}
