/** A name for a saved file: characters Windows and macOS refuse become `_`; empty gives the fallback. */
export function sanitizeForFilename(value, fallback = "Project") {
  if (value === null || value === undefined) {
    return fallback;
  }
  const trimmed = String(value).trim();
  return trimmed.replace(/[\\/?%*:|"<>]/g, "_") || fallback;
}

const EXTENSION_BY_TYPE = Object.freeze({
  "audio/ogg": "ogg",
  "audio/vorbis": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/webm": "webm",
  "image/png": "png",
  "image/jpeg": "jpg",
});

/** The extension a file should carry: its own name's, else the one of its MIME type, else the fallback. */
export function fileExtension(file, fallback = "bin") {
  const name = typeof file?.name === "string" ? file.name : "";
  const match = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  if (match) {
    return match[1].toLowerCase();
  }
  const type = String(file?.type || "").split(";")[0].trim().toLowerCase();
  return EXTENSION_BY_TYPE[type] || fallback;
}
