/**
 * The song's source files, as the editor holds them, for Song info's "Source files" (owner 2026-12-16: download the
 * GP and the rest of what the .sngzip carries): the score (GP / MusicXML), every audio track, the cover and the
 * preview. Notes, sheets, lyrics and the manifest are made from these, so they are not listed.
 *
 * Audio comes as the editor has it in memory: the file that was imported (WAV / MP3 / FLAC / Ogg) until the project
 * is saved and opened again, then the package's Ogg (`audio<n>.ogg`).
 */
import JSZip from "jszip";
import { projectStore } from "@/store/project";
import { fileExtension, sanitizeForFilename } from "@/utils/fileNames";
import { triggerDownload } from "@/utils/domHelpers";

/** A `data:image/...;base64,` cover as a Blob; null for anything else. */
export function dataUrlToBlob(dataUrl) {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(String(dataUrl || ""));
  if (!match) {
    return null;
  }
  const [, type, base64, payload] = match;
  if (!base64) {
    return new Blob([decodeURIComponent(payload)], { type });
  }
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type });
}

/** File names stay unique inside one download (two tracks named "Guitar" become "Guitar" and "Guitar (2)"). */
function uniqueNamer() {
  const used = new Set();
  return (base, extension) => {
    let name = `${base}.${extension}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      name = `${base} (${n}).${extension}`;
    }
    used.add(name.toLowerCase());
    return name;
  };
}

/**
 * The list from plain values (testable without the store).
 * @returns {{ kind: "score"|"audio"|"cover"|"preview", index?: number, label: string, fileName: string, blob: Blob }[]}
 *   `label` is song data (a track's name) or empty: the dialog names the kind in the current language.
 */
export function collectSourceFiles({ meta = {}, scoreFile = null, scoreFileName = "", musicXml = null, audios = [], cover = null, preview = null } = {}) {
  const song = `${sanitizeForFilename(meta.artist, "Artist")} - ${sanitizeForFilename(meta.title, "Song")}`;
  const name = uniqueNamer();
  const files = [];

  const score = scoreFile instanceof Blob ? scoreFile : musicXml instanceof Blob ? musicXml : null;
  if (score) {
    const extension = fileExtension({ name: scoreFileName || score.name || (score === musicXml ? "music.xml" : ""), type: score.type }, "gp");
    files.push({ kind: "score", label: "", fileName: name(song, extension), blob: score });
  }

  (Array.isArray(audios) ? audios : []).forEach((audio, index) => {
    if (!(audio?.file instanceof Blob)) {
      return;
    }
    const label = String(audio.description || "").trim();
    const base = `${song} - ${sanitizeForFilename(label, `Audio ${index + 1}`)}`;
    files.push({ kind: "audio", index, label, fileName: name(base, fileExtension(audio.file, "audio")), blob: audio.file });
  });

  const coverBlob = cover instanceof Blob ? cover : dataUrlToBlob(cover);
  if (coverBlob) {
    files.push({ kind: "cover", label: "", fileName: name(`${song} - cover`, fileExtension(coverBlob, "png")), blob: coverBlob });
  }

  if (preview instanceof Blob) {
    files.push({ kind: "preview", label: "", fileName: name(`${song} - preview`, fileExtension(preview, "mp3")), blob: preview });
  }
  return files;
}

/** The open project's source files. */
export function projectSourceFiles() {
  return collectSourceFiles({
    meta: projectStore.getMetaSnapshot(),
    scoreFile: projectStore.getScoreFile(),
    scoreFileName: projectStore.getScoreFileName(),
    musicXml: projectStore.getMusicXml(),
    audios: projectStore.getAudios() || [],
    cover: projectStore.getCoverImage(),
    preview: projectStore.getPreviewAudio(),
  });
}

export function downloadSourceFile(file) {
  triggerDownload(file.blob, file.fileName);
}

/** Every source file in one ZIP (stored, not compressed: audio and images are compressed already). */
export async function buildSourcesZip(files) {
  const zip = new JSZip();
  for (const file of files) {
    zip.file(file.fileName, await file.blob.arrayBuffer(), { compression: "STORE" });
  }
  return zip.generateAsync({ type: "blob" });
}

export async function downloadAllSourceFiles(files = projectSourceFiles(), meta = projectStore.getMetaSnapshot()) {
  const blob = await buildSourcesZip(files);
  triggerDownload(blob, `${sanitizeForFilename(meta.artist, "Artist")} - ${sanitizeForFilename(meta.title, "Song")} - sources.zip`);
}
