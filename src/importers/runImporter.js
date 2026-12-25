/**
 * Runs one import of an installed importer in its sandbox (frame.js) and returns the checked song draft.
 */
import { createImporterFrame } from "./frame";
import { getImporterNetBridge } from "@/platform/electronShell";
import { errorText } from "@/i18n/errors";
import { readWindow } from "./importerWindow";
import { audioFromLink } from "./linkAudio";
import { cleanText, importerError } from "./packageFormat";
import { readBatchOptions, readSongDraft } from "./songDraft";

/** An importer that does not even register within this time is broken; after that it may take as long as it needs. */
const START_TIMEOUT_MS = 20000;
let runs = 0;
const MAX_DECODE_BYTES = 300 * 1024 * 1024;

/** A recording as samples, for an importer: Web Audio is for pages only. */
async function decode({ file, sampleRate }) {
  if (!(file instanceof Blob) || file.size > MAX_DECODE_BYTES || !(sampleRate >= 8000 && sampleRate <= 192000)) return { error: "the editor cannot decode this" };
  try {
    const sound = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(await file.arrayBuffer());
    return { result: { channels: Array.from({ length: sound.numberOfChannels }, (_, index) => sound.getChannelData(index).slice()) } };
  } catch (error) {
    return { error: `the editor cannot decode this: ${error.message}` };
  }
}

/**
 * @param {object} params
 * @param {{ code: string, manifest: object }} params.importer
 * @param {string} params.importId
 * @param {File|null} params.file
 * @param {string} params.language
 * @param {"full"|"light"} params.edition
 * @param {{ song: number|null, options?: object }} [params.batch] - many files (batch/batchImport.js). First once without a
 *   file, `song` null: the importer shows its options, and they are the result. Then every song with these `options`:
 *   the one with the number `song` in the file, without asking for them
 * @param {(text: string) => void} params.onProgress
 * @param {(shown: object|null) => void} params.onWindow - the importer's window changed, null = it is closed:
 *   `{ window (importerWindow.js), seq, busy, error, use(call, value) }`; `use` tells the importer what the user did and
 *   returns its number, which comes back as `seq` with the first window that knows about it
 * @param {AbortSignal} params.signal - the user cancelled
 * @returns {Promise<object|null>} the draft (songDraft.js) or the options, null when there is nothing to import
 */
export function runImporter({ importer, importId, file, language, edition, batch = null, onProgress, onWindow, signal }) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      resolve(null);
      return;
    }
    const { frame, startWorker } = createImporterFrame();
    const channel = new MessageChannel();
    const port = channel.port1;
    /** The files the importer's side announced, by number (frame.js). */
    const blobs = new Map();
    const net = getImporterNetBridge();
    const run = (runs += 1);
    /** Its requests on the way, by the name the desktop app knows them under. */
    const requests = new Set();
    const fetchFor = async ({ id, url, method, headers, body }) => {
      const name = `${run}/${id}`;
      if (!net || !importer.manifest.internet) return { error: errorText({ code: "importers.noInternet", params: { host: cleanText(url).slice(0, 100) } }) };
      requests.add(name);
      const result = await net.fetch({ id: name, url, method, headers, body });
      requests.delete(name);
      return result.ok ? { result: result.response } : { error: errorText(result) };
    };
    /** Ends what the editor is still doing for the importer (a download) when the import is over. */
    const over = new AbortController();
    const soundOf = async (link) => {
      try {
        return { result: await audioFromLink({ link, importer: importer.manifest.name, signal: over.signal }) };
      } catch (error) {
        return { error: errorText(error) };
      }
    };
    let used = 0;
    const use = (call, value) => {
      used += 1;
      port.postMessage({ type: "event", call, value, seq: used });
      return used;
    };

    const finish = (settle, value) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      port.close();
      over.abort();
      for (const name of requests) net.cancel(name);
      // Ends the worker with the frame, whatever it is still doing.
      frame.remove();
      settle(value);
    };
    const onAbort = () => finish(resolve, null);
    const timer = setTimeout(() => finish(reject, importerError("noAnswer", "The importer did not start")), START_TIMEOUT_MS);
    signal.addEventListener("abort", onAbort);

    port.onmessage = async ({ data }) => {
      try {
        switch (data?.type) {
          case "started":
            clearTimeout(timer);
            break;
          case "progress":
            onProgress(cleanText(data.text ?? "").slice(0, 200));
            break;
          case "window":
            for (const [number, blob] of data.files || []) if (blob instanceof Blob) blobs.set(number, blob);
            onWindow(data.window ? {
              window: readWindow(data.window, blobs),
              seq: Number(data.seq) || 0,
              busy: data.busy === true,
              error: cleanText(data.error ?? "").slice(0, 500),
              use,
            } : null);
            break;
          case "fetch":
            port.postMessage({ type: "answer", id: data.id, ...(await fetchFor(data)) });
            break;
          case "decode": {
            const answer = await decode(data);
            port.postMessage({ type: "answer", id: data.id, ...answer }, (answer.result?.channels || []).map((channel) => channel.buffer));
            break;
          }
          case "link-audio":
            port.postMessage({ type: "answer", id: data.id, ...(await soundOf(data.link)) });
            break;
          case "stop-request":
            if (requests.has(`${run}/${data.id}`)) net.cancel(`${run}/${data.id}`);
            break;
          case "cancel":
            finish(resolve, null);
            break;
          case "done":
            finish(resolve, batch?.song === null ? readBatchOptions(data.draft) : readSongDraft(data.draft));
            break;
          case "error": {
            const detail = cleanText(data.message ?? "").slice(0, 500);
            throw importerError("failed", `The importer stopped: ${detail}`, { detail });
          }
          default:
        }
      } catch (error) {
        finish(reject, error);
      }
    };

    frame.addEventListener("load", () => {
      startWorker(channel.port2);
      port.postMessage({ type: "start", code: importer.code, importId, file, language, edition, batch });
    }, { once: true });
    document.body.append(frame);
  });
}
