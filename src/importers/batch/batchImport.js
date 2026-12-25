/**
 * Many files into songs (docs/flows/batch-import.md; owner, 2026-12-24): first every song that needs nobody, one after
 * another into the folder, then the ones their importer has a question about, then the stems.
 *
 * The queue knows neither the window (BatchImport.vue) nor the project (buildSong.js, splitSong.js): it tells both what
 * it does through `state`, a plain object the window makes reactive.
 */
import { ImportedSongs, signatureOf } from "./importedSongs.js";

/** An importer that is still reading one file after this long will not finish it. */
const READ_LIMIT_MS = 5 * 60 * 1000;
/** Default for all: a window that wants more presses than this wants something else. */
const MAX_PRESSES = 10;
/** Songs the time per song is taken from. */
const TIMED_SONGS = 20;
/** Nobody answers for this long: the stems go first, they need no one. */
export const PATIENCE_MS = 10 * 60 * 1000;
/** So many songs in a row without stems: it is the computer, not the song. */
const MAX_FAILED_SPLITS = 3;
/** The song's file is open in another program (the game). */
const FILE_IN_USE = ["EBUSY", "EPERM", "EACCES"];
/** A full disk, a folder that is gone: every song after this one would be split for nothing. */
const FOLDER_GONE = ["ENOSPC", "ENOENT", "EROFS"];

/**
 * @typedef {object} BatchResult
 * @property {"saved"|"there"|"twin"|"broken"|"failed"|"unanswered"} kind - `there`: imported earlier; `twin`: the same song
 *   came from another file; `broken`: a badly made file the player did not want; `unanswered`: stopped before its question
 * @property {string} source - the file's name
 * @property {string} file - the song's file in the folder, empty without one
 * @property {string} song - "Artist – Title", empty when the file could not be read
 * @property {string[]} notes - what the player may want to know about a saved song
 * @property {unknown} [error]
 */

export const newBatchState = () => ({
  /** "importing" | "asking" | "saving" (the answered songs) | "splitting" | "over" */
  phase: "importing",
  total: 0,
  /** @type {BatchResult[]} */
  results: [],
  /** Songs put aside for the end. */
  waiting: 0,
  /** Songs a Stop left untouched. */
  left: 0,
  /** Songs in the folder that were to get stems and have none, counted at the end. */
  withoutStems: 0,
  stopping: false,
  /** The file being worked on and what the importer or the editor says about it. */
  current: "",
  status: "",
  /** The question on screen: { number, count, shown (runImporter's onWindow) }, null while none is ready. */
  question: null,
  /** Mean of the last songs, null before the first. */
  secondsPerSong: null,
  /**
   * The songs being split into stems, null before: how many, gone through, with stems now, the share of the current one
   * that is done, what a song takes (`measured`: no estimate any more), and those that keep the full mix.
   * @type {null | { total: number, over: number, done: number, share: number, secondsPerSong: number|null, measured: boolean,
   *   failed: Array<{ song: string, source: string, error: unknown }> }}
   */
  stems: null,
  /** What ended the queue early: the folder cannot be written to. */
  error: null,
});

/** The mean of the last songs, from their seconds. */
function clock() {
  const times = [];
  let since = performance.now();
  return () => {
    const now = performance.now();
    times.push((now - since) / 1000);
    since = now;
    if (times.length > TIMED_SONGS) times.shift();
    return times.reduce((sum, seconds) => sum + seconds, 0) / times.length;
  };
}

/** The queue cannot go on without its folder. */
class FolderError extends Error {}

/**
 * @param {object} params
 * @param {Array<{ file: File, entry: object }>} params.files - with the import (importerStore.js) that opens each
 * @param {import("@/platform/songFolder").SongFolder} params.folder
 * @param {boolean} params.keepBroken - import badly made files too
 * @param {(item: object, run: { signal: AbortSignal, onWindow: Function, onProgress: Function }) => Promise<object|null>} params.read
 *   an importer's run: the draft of one song
 * @param {(draft: object, onProgress: (text: string) => void) => Promise<{ blob: Blob, filename: string, warnings: string[] }>} params.build
 * @param {null | ((song: Blob, run: object) => Promise<{ blob: Blob, note: string }|null>)} [params.split] - splits a saved
 *   song into stems (splitSong.js); null = the songs keep their one recording
 * @param {ReturnType<typeof newBatchState>} params.state
 * @param {number} [params.patience] - ms without an answer before the stems go first
 */
export function createBatch({ files, folder, keepBroken, read, build, split = null, state, patience = PATIENCE_MS }) {
  const queue = files.map(({ file, entry }) => ({ file, entry, song: 0 }));
  const waiting = [];
  /** Everything that reads or splits ends with this. */
  const stopWork = new AbortController();
  let halted = false;
  let stopAsking = false;
  let defaults = false;
  /** The questions wait as long as it takes: without stems, or once the stems went first. */
  let endless = !split;
  /** Nobody was there: the stems now, the questions after them. */
  let postponed = false;
  let lastSeen = 0;
  /** The run whose words the window shows: not the one that reads ahead. */
  let speaker = null;
  /** @type {ImportedSongs} */
  let imported;

  let notify = () => {};
  const changed = () => new Promise((resolve) => {
    notify = resolve;
  });

  state.total = queue.length;
  const say = (text) => {
    state.status = text;
  };
  const report = ({ file: { name: source } }, kind, { song = "", file = "", notes = [], error = null } = {}) => {
    state.results.push({ kind, source, song, file, notes: notes.filter(Boolean), error });
  };

  /** One file can hold several songs: the importer says so with the first. */
  function addOtherSongs({ file, entry, song }, songs) {
    if (song !== 0 || !(songs > 1)) return;
    queue.unshift(...Array.from({ length: songs - 1 }, (_, index) => ({ file, entry, song: index + 1 })));
    state.total += songs - 1;
  }

  /** A run of the importer. `shown` is the window it has open now; the first pass ends it there. */
  function startRun(item, { quiet = false } = {}) {
    const controller = new AbortController();
    const run = { item, shown: null, asked: false, answered: false, over: false, status: "", draft: null, error: null, used: 0, presses: 0, signal: controller.signal, stop: () => controller.abort() };
    stopWork.signal.addEventListener("abort", run.stop, { once: true });
    const limit = quiet ? setTimeout(() => {
      run.error = new Error(`no answer in ${READ_LIMIT_MS / 60000} minutes`);
      run.stop();
    }, READ_LIMIT_MS) : 0;
    run.done = read(item, {
      signal: controller.signal,
      onProgress: (text) => {
        run.status = text;
        if (run === speaker) say(text);
      },
      onWindow: (shown) => {
        run.shown = shown;
        if (shown) run.asked = true;
        // The next window counts from the start again (frame.js).
        else run.used = 0;
        if (shown && quiet) run.stop();
        notify();
      },
    }).then((draft) => {
      run.draft = draft;
    }, (error) => {
      run.error = error;
    }).finally(() => {
      clearTimeout(limit);
      stopWork.signal.removeEventListener("abort", run.stop);
      run.shown = null;
      run.over = true;
      notify();
    });
    return run;
  }

  async function save(item, draft) {
    const song = [draft.artist, draft.title].filter(Boolean).join(" – ");
    if (draft.broken && !keepBroken) return report(item, "broken", { song, notes: [draft.broken] });
    const signature = await signatureOf(draft);
    const twin = imported.twin(signature);
    let built = null;
    try {
      built = twin ? null : await build(draft, say);
    } catch (error) {
      return report(item, "failed", { song, error });
    }
    const name = twin?.file ?? imported.freeName(built.filename);
    try {
      await imported.add(item, { songs: draft.songs, signature, name, data: built?.blob });
    } catch (error) {
      throw new FolderError(error?.message || String(error), { cause: error });
    }
    return report(item, twin ? "twin" : "saved", { song, file: name, notes: twin ? [] : [draft.broken, draft.notice, ...built.warnings] });
  }

  /** What became of a run that is over. */
  async function settle({ item, draft, error, signal }) {
    if (error) report(item, "failed", { error });
    else if (draft) await save(item, draft);
    // Nothing came: stopped before its answer, or a file without a song.
    else report(item, signal.aborted ? "unanswered" : "failed");
  }

  /** Starts reading the next file that is not in the folder yet; null at the end of the queue. */
  function readNext() {
    while (queue.length) {
      const item = queue.shift();
      const before = imported.find(item);
      if (!before) return startRun(item, { quiet: true });
      addOtherSongs(item, before.songs);
      report(item, "there", { song: before.file.replace(/\.sngzip$/i, ""), file: before.file });
    }
    return null;
  }

  /** Reading happens in the importer's worker, building here: the next file is read while a song is built. */
  async function importAll() {
    state.phase = "importing";
    let run = readNext();
    const timed = clock();
    try {
      while (run && !halted) {
        speaker = run;
        state.current = run.item.file.name;
        say(run.status);
        await run.done;
        // Stopped while it was reading: this file was not touched.
        if (halted && !run.draft && !run.error) break;
        const { item, draft, asked } = run;
        if (draft) addOtherSongs(item, draft.songs);
        const finished = run;
        run = halted ? null : readNext();
        if (asked) {
          waiting.push(item);
          state.waiting = waiting.length;
        } else await settle(finished);
        state.secondsPerSong = timed();
      }
    } finally {
      if (run) queue.unshift(run.item);
    }
  }

  /** Default for all: presses the main button of the window, once for every picture that knows about the press before. */
  function pressMain(run) {
    const { window, seq, busy, use } = run.shown;
    if (busy || seq < run.used) return;
    const button = window.buttons.find((entry) => entry.primary && !entry.disabled && entry.click !== null);
    if (button && run.presses < MAX_PRESSES) {
      run.presses += 1;
      run.used = use(button.click);
    } else run.stop();
  }

  /**
   * The songs put aside: each is read again up to its question, one ahead of the player, so the next question is there at
   * once. What was answered is finished in the background and saved at the end; the player does not wait for it.
   * With nobody there, the songs without an answer go back to the waiting ones and the stems are made first.
   */
  async function askAll() {
    speaker = null;
    Object.assign(state, { phase: "asking", current: "", status: "" });
    const items = waiting.splice(0);
    const count = items.length;
    lastSeen = performance.now();
    const isAway = () => !endless && !defaults && !stopAsking && !halted && performance.now() - lastSeen > patience;
    const somethingNew = () => (endless ? changed() : Promise.race([changed(), new Promise((resolve) => { setTimeout(resolve, Math.min(patience, 5000)); })]));
    const runs = [];
    const saveFinished = async () => {
      for (const run of runs) {
        if (!run.over || run.settled) continue;
        run.settled = true;
        if (halted) report(run.item, "unanswered");
        else {
          state.current = run.item.file.name;
          if (run.draft) addOtherSongs(run.item, run.draft.songs);
          await settle(run);
        }
        run.draft = null;
        state.waiting -= 1;
      }
      Object.assign(state, { current: "", status: "" });
    };
    for (;;) {
      const open = () => runs.filter((run) => !run.over && !run.answered);
      if (isAway()) {
        endless = true;
        postponed = true;
        for (const run of open()) {
          run.settled = true;
          run.stop();
          waiting.push(run.item);
        }
        waiting.push(...items.splice(0));
      }
      if (stopAsking || halted) {
        open().forEach((run) => run.stop());
        items.splice(0).forEach((item) => {
          report(item, "unanswered");
          state.waiting -= 1;
        });
      }
      while (items.length && open().length < (defaults ? 1 : 2)) runs.push(Object.assign(startRun(items.shift()), { number: runs.length + 1 }));
      const asking = runs.find((run) => run.shown);
      state.question = asking && !defaults && !stopAsking ? { number: asking.number, count, shown: asking.shown } : null;
      if (asking) {
        if (defaults || stopAsking) pressMain(asking);
        await somethingNew();
        if (!asking.shown) asking.answered = true;
        continue;
      }
      // Nobody listens any more: no reason to keep the finished ones.
      if (defaults && runs.some((run) => run.over && !run.settled)) {
        await saveFinished();
        continue;
      }
      if (!items.length && runs.every((run) => run.over)) break;
      await somethingNew();
    }
    state.question = null;
    state.phase = "saving";
    await saveFinished();
  }

  /** The songs of this start that have no stems yet, also those from an earlier start: file name → result. */
  function songsWithoutStems() {
    const songs = new Map();
    for (const result of state.results) {
      if (result.file && !songs.has(result.file) && !imported.hasStems(result.file)) songs.set(result.file, result);
    }
    return songs;
  }

  /** One after another, in the folder. */
  async function splitAll() {
    const songs = songsWithoutStems();
    if (!songs.size) return;
    const before = state.stems;
    state.stems = { total: songs.size, over: 0, done: before?.done ?? 0, share: 0, secondsPerSong: before?.secondsPerSong ?? null, measured: before?.measured ?? false, failed: [] };
    const { stems } = state;
    state.phase = "splitting";
    const timed = clock();
    let failures = 0;
    for (const [file, result] of songs) {
      Object.assign(state, { current: result.song, status: "" });
      stems.share = 0;
      try {
        const made = await split(await folder.song(file), {
          name: file,
          signal: stopWork.signal,
          onProgress: (text, share) => {
            say(text);
            stems.share = share;
          },
          onEstimate: (seconds) => {
            if (!stems.measured && seconds > 0) stems.secondsPerSong = seconds;
          },
        });
        await imported.addStems(file, made?.blob);
        if (made) stems.done += 1;
        if (made?.note) result.notes.push(made.note);
        failures = 0;
      } catch (error) {
        if (halted) break;
        if (FOLDER_GONE.includes(error?.code)) throw new FolderError(error.message, { cause: error });
        console.warn("[batch] no stems for", file, error);
        stems.failed.push({ song: result.song, source: result.source, error: FILE_IN_USE.includes(error?.code) ? Object.assign(new Error(error.message), { code: "importers.fileInUse" }) : error });
        failures += 1;
      }
      stems.over += 1;
      stems.secondsPerSong = timed();
      stems.measured = true;
      if (halted || failures === MAX_FAILED_SPLITS) break;
    }
    Object.assign(state, { current: "", status: "" });
  }

  return {
    async run() {
      try {
        try {
          imported = await ImportedSongs.open(folder);
        } catch (error) {
          throw new FolderError(error?.message || String(error), { cause: error });
        }
        for (;;) {
          await importAll();
          if (waiting.length && !halted && !postponed) await askAll();
          if (halted || stopAsking) break;
          if (queue.length) continue;
          if (split) await splitAll();
          if (!postponed || halted) break;
          postponed = false;
        }
      } catch (error) {
        console.error("[batch] stopped", error);
        state.error = error;
      } finally {
        stopWork.abort();
        waiting.splice(0).forEach((item) => report(item, "unanswered"));
        if (split && imported) state.withoutStems = songsWithoutStems().size;
        Object.assign(state, { left: queue.length, waiting: 0, question: null, current: "", status: "", phase: "over" });
      }
    },
    /** The song being built is finished. While the player is asked: what they answered is still saved. */
    stop() {
      state.stopping = true;
      if (state.phase === "asking" && !stopAsking) {
        stopAsking = true;
        state.stopping = false;
      } else {
        halted = true;
        stopWork.abort();
      }
      notify();
    },
    /** The player moves in the window: the questions go on waiting. */
    seen() {
      lastSeen = performance.now();
    },
    /** The likeliest answer for this question and all that follow. */
    takeDefaults() {
      defaults = true;
      notify();
    },
  };
}
