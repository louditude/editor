/**
 * Where an importer's code runs (game ADR 0145): a worker, inside a hidden frame with `sandbox="allow-scripts"`.
 *
 * - The frame has an origin of its own, so nothing in it reaches the editor's page, its storage or the desktop bridge,
 *   and its policy below allows no network. Only our few lines run in the frame itself.
 * - The worker has no page. That matters: code with a page can open another frame and send data out over WebRTC, which
 *   no policy stops in Chromium (measured), and could draw anything it likes over the editor. A busy
 *   worker does not freeze the editor either.
 *
 * So an importer draws nothing itself: it describes its window (importerWindow.js) and the editor shows it. It has no
 * network either: its fetch() asks the editor, which asks the desktop app (electron/importer-net.cjs).
 * tests/importer-sandbox.cjs checks in Electron that nothing gets out.
 */

const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob:",
  "worker-src blob:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/**
 * The scripts are texts, not functions turned into text: the build rewrites functions (helpers outside them, renamed
 * variables) and the worker would get code that cannot run.
 *
 * In the worker: the importer API (docs/architecture/importers.md). `louditude.onImport(async (context) => draft)`; a null
 * draft = nothing to import.
 *
 * The window: `dialog(view, data)` calls `view(data, { close, draw })` again after everything the user does and sends the
 * result to the editor. Functions go as numbers ("call 12"), files once and then as a number. `seq` is the last thing
 * the user did that this picture knows about, so a late picture never undoes what was typed since (ImporterElement.vue).
 * All of it sits in a function: the importer's script shares the worker's global scope and may use any name.
 */
const WORKER_SCRIPT = `(() => {
let handler = null;
let port = null;
const send = (message) => port.postMessage(message);
const textOf = (error) => String((error && error.message) || error || "unknown error").slice(0, 500);
const fail = (error) => send({ type: "error", message: textOf(error) });

self.louditude = Object.freeze({
  api: 1,
  onImport(callback) {
    if (typeof callback === "function") handler = callback;
  },
});

const blobNumbers = new WeakMap();
let blobCount = 0;
let callCount = 0;
let open = null;

function pack(value, state, files, depth) {
  if (depth > 40) throw new Error("the window is nested too deep");
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Blob) {
    if (!blobNumbers.has(value)) {
      blobNumbers.set(value, ++blobCount);
      files.push([blobCount, value]);
    }
    return { blob: blobNumbers.get(value) };
  }
  if (Array.isArray(value)) return value.map((entry) => pack(entry, state, files, depth + 1));
  const call = (action, waits) => {
    state.calls.set(++callCount, { action, waits });
    return callCount;
  };
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "bind") continue;
    result[key] = typeof entry === "function" ? call(entry, key === "click") : pack(entry, state, files, depth + 1);
  }
  if (value.bind !== undefined) {
    const [target, key] = Array.isArray(value.bind) ? value.bind : [state.data, value.bind];
    result.value = pack(target[key], state, files, depth + 1);
    result.change = call((next) => {
      target[key] = next;
      return typeof value.change === "function" ? value.change(next) : undefined;
    }, false);
  }
  return result;
}

function dialog(view, data = {}) {
  if (open) return Promise.reject(new Error("a window is already open"));
  return new Promise((resolve, reject) => {
    const state = { data, calls: new Map(), starts: [], seq: 0, busy: 0, error: "", timer: 0 };
    open = state;
    const end = (settle, value) => {
      if (open !== state) return;
      open = null;
      clearTimeout(state.timer);
      send({ type: "window", window: null });
      settle(value);
    };
    const close = (value) => end(resolve, value);
    const draw = () => {
      if (open === state && !state.timer) state.timer = setTimeout(render, 10);
    };
    const render = () => {
      state.timer = 0;
      try {
        // A click may come from a picture a few steps old: its functions are kept a while.
        state.starts.push(callCount + 1);
        if (state.starts.length > 30) {
          for (let number = state.starts.shift(); number < state.starts[0]; number++) state.calls.delete(number);
        }
        const files = [];
        const picture = pack(view(data, { close, draw }), state, files, 0);
        if (open === state) send({ type: "window", window: picture, files, seq: state.seq, busy: state.busy > 0, error: state.error });
      } catch (error) {
        end(reject, error);
      }
    };
    state.receive = async ({ call, value, seq }) => {
      state.seq = seq;
      const used = state.calls.get(call);
      if (!used) return draw();
      state.error = "";
      if (used.waits) state.busy += 1;
      try {
        const running = used.action(value);
        draw();
        await running;
      } catch (error) {
        console.error(error);
        state.error = textOf(error);
      }
      if (used.waits) state.busy -= 1;
      draw();
    };
    render();
  });
}

/** The short way: fields and one button. Resolves with the values by id. */
function ask(form) {
  const fields = form.fields || [];
  const data = {};
  for (const { id, type, value, options = [] } of fields) {
    if (type === "choices" || type === "files" || type === "audioFiles") data[id] = value || [];
    else if (type === "switch") data[id] = value === true;
    else if (type === "number" || type === "slider") data[id] = value ?? 0;
    else data[id] = value ?? (type === "choice" && options.length === 1 ? (options[0].value ?? options[0]) : "");
  }
  const missing = ({ id, type, required, min = -Infinity, max = Infinity }) => {
    const value = data[id];
    if (type === "number") return !Number.isFinite(value) || value < min || value > max;
    if (type === "choice" || type === "select") return value === "";
    return required === true && type !== "switch" && !(typeof value === "string" ? value.trim() : value).length;
  };
  return dialog((_data, { close }) => ({
    title: form.title,
    content: [form.text, ...fields.map(({ id, ...field }) => ({ ...field, bind: id }))],
    buttons: [{ label: form.confirm, primary: true, disabled: fields.some(missing), click: () => close(data) }],
  }), data);
}

/** Things the editor does for the importer: sent with a number, answered with it. */
const requests = new Map();
let requestCount = 0;

function request(type, payload, signal) {
  const id = ++requestCount;
  return new Promise((resolve, reject) => {
    requests.set(id, { resolve, reject });
    if (signal) {
      signal.addEventListener("abort", () => {
        if (!requests.delete(id)) return;
        send({ type: "stop-request", id });
        reject(signal.reason);
      }, { once: true });
    }
    send({ type, id, ...payload });
  });
}

/** The sound of a file as samples, whatever the editor can play: a worker has no decoder of its own. */
async function decodeAudio(file, { sampleRate = 44100 } = {}) {
  const sound = await request("decode", { file: file instanceof Blob ? file : new Blob([file]), sampleRate });
  return { sampleRate, duration: sound.channels[0].length / sampleRate, channels: sound.channels };
}

/** The sound of a YouTube video as a file, null when the player does not want it: the editor asks and downloads. */
const audioFromLink = (link) => request("link-audio", { link: String(link) });

/** As on a page, for an importer with "internet" in its manifest: no cookies, the answer comes as a whole. */
self.fetch = async (input, init) => {
  const asked = new Request(input, init);
  asked.signal.throwIfAborted();
  const body = asked.body === null || asked.body === undefined ? null : await asked.arrayBuffer();
  // Chromium's Request drops this one header without a word; some services answer only with it.
  const headers = new Headers(asked.headers);
  const agent = new Headers(init && init.headers).get("user-agent");
  if (agent) headers.set("user-agent", agent);
  const { status, url, ...given } = await request("fetch", { url: asked.url, method: asked.method, headers: [...headers], body }, asked.signal);
  const response = new Response([204, 205, 304].includes(status) ? null : given.body, { status, headers: given.headers });
  Object.defineProperty(response, "url", { value: url });
  return response;
};

async function start(message) {
  try {
    importScripts(URL.createObjectURL(new Blob([message.code], { type: "text/javascript" })));
    if (!handler) throw new Error("the importer registered nothing (louditude.onImport)");
    send({ type: "started" });
    const draft = await handler(Object.freeze({
      importId: message.importId,
      file: message.file,
      language: message.language,
      edition: message.edition,
      batch: message.batch ? Object.freeze(message.batch) : null,
      progress: (text) => send({ type: "progress", text: String(text ?? "") }),
      ask,
      dialog,
      decodeAudio,
      audioFromLink,
    }));
    send(draft ? { type: "done", draft } : { type: "cancel" });
  } catch (error) {
    fail(error);
  }
}

self.onmessage = (event) => {
  self.onmessage = null;
  port = event.ports[0];
  port.onmessage = ({ data }) => {
    if (data.type === "start") start(data);
    if (data.type === "event" && open) open.receive(data);
    if (data.type === "answer" && requests.has(data.id)) {
      const { resolve, reject } = requests.get(data.id);
      requests.delete(data.id);
      if (data.error) reject(new Error(data.error));
      else resolve(data.result);
    }
  };
};
self.addEventListener("error", (event) => fail(event.error || event.message));
self.addEventListener("unhandledrejection", (event) => fail(event.reason));
})();`;

/** In the frame: starts the worker and hands it the editor's port. */
const FRAME_SCRIPT = `
addEventListener("message", (event) => {
  if (event.source !== parent || !event.ports[0]) return;
  const worker = new Worker(URL.createObjectURL(new Blob([event.data], { type: "text/javascript" })));
  worker.postMessage(null, [event.ports[0]]);
}, { once: true });
`;

/** A hidden frame ready to be added to the page, and the function that starts the worker in it once it has loaded. */
export function createImporterFrame() {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.hidden = true;
  frame.srcdoc = `<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>${FRAME_SCRIPT}</` + `script>`;
  return {
    frame,
    // The frame's origin is opaque, so there is no origin to name; only this frame's window gets the message.
    startWorker: (port) => frame.contentWindow.postMessage(WORKER_SCRIPT, "*", [port]),
  };
}
