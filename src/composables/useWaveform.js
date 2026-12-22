import Peaks from "peaks.js";
import WaveformData from "waveform-data";
import { projectStore } from "@/store/project";
import { songPlayer } from "@/playback/songPlayer";

/** Highest value of the zoom slider. */
export const ZOOM_SLIDER_MAX = 450;

/** Bumped by every createWaveform / destroyWaveform: a waveform still waiting for its container gives way. */
let _generation = 0;

/** Samples per pixel of the stored waveform: the finest zoom (Peaks cannot zoom in past it). */
const BASE_SCALE = 32;
/** Coarser copies for the track lanes (getLaneWaveform): a lane showing the whole song reads few points. */
const LANE_SCALES = [256, 2048];
/**
 * Waveform data (binary, 8-bit) per audio file, so switching back to a track does not decode it again.
 * Keyed by the Blob itself: a replaced file (stems applied) is a new Blob and gets a new entry.
 * @type {WeakMap<Blob, Promise<ArrayBuffer>>}
 */
const _waveformCache = new WeakMap();
/** @type {WeakMap<Blob, Promise<WaveformData[]>>} */
const _laneCache = new WeakMap();
/**
 * Builds waiting for their turn: one file is decoded at a time (each decode holds the whole song as
 * float samples), except the waveform on screen, which starts at once.
 * @type {{ file: Blob, run: () => void }[]}
 */
const _buildQueue = [];
let _buildsRunning = 0;

function runNextBuild() {
  if (_buildsRunning > 0) return;
  const next = _buildQueue.shift();
  if (next) next.run();
}

/**
 * Decodes the file (the player's own decoding: the waveform shows the very samples that sound) and builds its peaks
 * in waveform-data's worker.
 */
function decodeWaveform(audioFile) {
  return songPlayer.decode(audioFile).then((decoded) => new Promise((resolve, reject) => {
    WaveformData.createFromAudio(
      {
        // The worker takes the channels away with it: it gets copies, the player needs its samples
        audio_buffer: {
          length: decoded.length,
          sampleRate: decoded.sampleRate,
          numberOfChannels: decoded.numberOfChannels,
          getChannelData: (channel) => decoded.getChannelData(channel).slice(),
        },
        scale: BASE_SCALE,
      },
      (err, waveform) => (err ? reject(err) : resolve(waveform.toArrayBuffer())),
    );
  }));
}

/**
 * The waveform of an audio file, cached. `urgent` (the waveform on screen) skips the queue, also when
 * the file is already waiting in it.
 * @param {Blob} audioFile
 * @param {{ urgent?: boolean }} [options]
 * @returns {Promise<ArrayBuffer>}
 */
function buildWaveformData(audioFile, { urgent = false } = {}) {
  const pending = _waveformCache.get(audioFile);
  if (pending) {
    if (urgent) {
      const queued = _buildQueue.findIndex((entry) => entry.file === audioFile);
      if (queued >= 0) _buildQueue.splice(queued, 1)[0].run();
    }
    return pending;
  }
  let resolveBuild;
  let rejectBuild;
  const build = new Promise((resolve, reject) => {
    resolveBuild = resolve;
    rejectBuild = reject;
  });
  const run = () => {
    _buildsRunning++;
    decodeWaveform(audioFile)
      .then(resolveBuild, rejectBuild)
      .finally(() => {
        _buildsRunning--;
        runNextBuild();
      });
  };
  // A failed build is not cached: the next switch to that track tries again.
  build.catch(() => {
    _waveformCache.delete(audioFile);
    _laneCache.delete(audioFile);
  });
  _waveformCache.set(audioFile, build);
  if (urgent) run();
  else {
    _buildQueue.push({ file: audioFile, run });
    runNextBuild();
  }
  return build;
}

/**
 * Builds the waveforms of the other audio tracks in the background, one at a time, so a later switch
 * shows its waveform at once. Files already built (or building) are skipped.
 * @param {Blob[]} audioFiles
 */
export function prefetchWaveforms(audioFiles) {
  audioFiles.forEach((file) => {
    if (file instanceof Blob) buildWaveformData(file).catch(() => {});
  });
}

/**
 * A track lane's waveform: the cached data at BASE_SCALE and LANE_SCALES, finest first (built in the
 * background like prefetchWaveforms).
 * @param {Blob} audioFile
 * @returns {Promise<WaveformData[]>}
 */
export function getLaneWaveform(audioFile) {
  let pending = _laneCache.get(audioFile);
  if (!pending) {
    pending = buildWaveformData(audioFile).then((buffer) => {
      const levels = [WaveformData.create(buffer)];
      LANE_SCALES.forEach((scale) => levels.push(levels[levels.length - 1].resample({ scale })));
      return levels;
    });
    _laneCache.set(audioFile, pending);
  }
  return pending;
}

/** Runs `start` once `el` has a size (polled every 50 ms, at most 3 s), unless a newer waveform began. */
function waitForSize(el, start) {
  const generation = _generation;
  let tries = 0;
  const attempt = () => {
    if (generation !== _generation) return;
    if ((el.clientWidth > 0 && el.clientHeight > 0) || tries++ >= 60) {
      start();
      return;
    }
    setTimeout(attempt, 50);
  };
  attempt();
}

/** @param {{ keepSound?: boolean }} [options] - another track follows: the song plays on until it takes over */
export function destroyWaveform({ keepSound = false } = {}) {
  // A waveform still waiting for its container is dropped too (its Peaks.init would fail on a hidden one).
  _generation++;
  const peaks = projectStore.getWaveformComponent();
  if (peaks) {
    peaks.destroy();
    projectStore.setWaveformComponent(null);
  }

  projectStore.setRegionsComponent(null);

  const loop = projectStore.getWatchLoopComponent();
  if (loop) {
    clearInterval(loop);
    projectStore.setWatchLoopComponent(null);
  }

  if (!keepSound) songPlayer.unload();
}

/**
 * Shortest visible window (seconds) at max zoom-in on the slider.
 * Capped so long tracks do not zoom to unusable sub-second views.
 */
export function getMinVisibleSeconds(durationSec) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return 2;
  }
  const fromDuration = durationSec * 0.035;
  return Math.max(1.5, Math.min(12, fromDuration));
}

/**
 * Maps slider 1 … sliderMax to visible window length in seconds (log interp).
 * Slider 1 = full file (caller should use seconds: 'auto'); slider > 1 = zoom in.
 */
export function visibleSecondsFromSlider(slider, durationSec, sliderMax = ZOOM_SLIDER_MAX) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return 1;
  }
  const minVis = getMinVisibleSeconds(durationSec);
  const upper = Math.max(minVis * 1.001, durationSec);
  const t = (Math.min(sliderMax, Math.max(1, slider)) - 1) / (sliderMax - 1);
  const visible = Math.exp((1 - t) * Math.log(upper) + t * Math.log(minVis));
  return Math.min(upper, Math.max(minVis, visible));
}

/**
 * Inverse: visible window length → slider (1 … sliderMax).
 */
export function sliderFromVisibleSeconds(visibleSec, durationSec, sliderMax = ZOOM_SLIDER_MAX) {
  if (!Number.isFinite(durationSec) || durationSec <= 0 || !Number.isFinite(visibleSec)) {
    return 1;
  }
  const minVis = getMinVisibleSeconds(durationSec);
  const upper = Math.max(minVis * 1.001, durationSec);
  if (visibleSec >= upper * 0.985) {
    return 1;
  }
  if (visibleSec <= minVis * 1.02) {
    return sliderMax;
  }
  const t =
    (Math.log(visibleSec) - Math.log(upper)) / (Math.log(minVis) - Math.log(upper));
  const clampedT = Math.min(1, Math.max(0, t));
  return 1 + clampedT * (sliderMax - 1);
}

/**
 * Apply zoom from UI slider to Peaks zoomview (seconds-based; no extra empty tail).
 */
export function applyZoomSliderToView(peaks, slider, containerEl) {
  const view = peaks.views.getView("zoomview");
  const duration = peaks.player.getDuration();
  if (!view || !Number.isFinite(duration) || duration <= 0) {
    return;
  }
  const w = containerEl && containerEl.clientWidth ? containerEl.clientWidth : 1;
  if (w < 1) {
    return;
  }

  if (slider <= 1) {
    view.setZoom({ seconds: "auto" });
    return;
  }

  const visibleSeconds = visibleSecondsFromSlider(slider, duration);
  view.setZoom({ seconds: visibleSeconds });
}

export function createWaveform({
  containerEl,
  scrollbarEl,
  audioFile,
  volume = 1,
  zoomValue = 10,
  onReady,
  onPointDragEnd,
  onError,
} = {}) {
  const usable = audioFile instanceof Blob && Boolean(containerEl);
  destroyWaveform({ keepSound: usable });
  const generation = ++_generation;

  if (!usable) {
    return null;
  }

  songPlayer.setVolume(volume);
  // The waveform may be cached and up long before the samples are decoded: Play waits for them.
  const loaded = songPlayer.load(audioFile);

  const options = {
    // The game's colours (docs/architecture/ui-theme.md): light waveform, the paint for what has played.
    zoomview: {
      container: containerEl,
      waveformColor: "rgba(226, 196, 232, 0.85)",
      playedWaveformColor: "rgba(232, 40, 96, 0.9)",
      playheadColor: "#ffffff",
      playheadTextColor: "#ffffff",
      axisGridlineColor: "rgba(255, 255, 255, 0.12)",
      axisLabelColor: "rgba(255, 255, 255, 0.45)",
      fontFamily: "Oswald, sans-serif",
      wheelMode: "scroll",
    },
    player: songPlayer.peaksAdapter(),
    // Filled in below from the cache (buildWaveformData) instead of Peaks decoding the file itself.
    waveformData: null,
    zoomLevels: [32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768],
    pointMarkerColor: "#3ee08f",
  };

  // Peaks.js built-in horizontal scrollbar (Konva); syncs with zoomview when zoomed in
  if (scrollbarEl && scrollbarEl.clientWidth > 0) {
    options.scrollbar = {
      container: scrollbarEl,
      color: "rgba(255, 255, 255, 0.22)",
      minWidth: 40,
    };
  }

  const fail = (err) => {
    console.error("Failed to initialize Peaks.js:", err);
    if (typeof onError === "function") {
      onError(err);
    }
  };

  const init = (arraybuffer) => {
    // A newer waveform started while this one was being built: leave the container to it.
    if (generation !== _generation) return;
    options.waveformData = { arraybuffer };
    songPlayer.expectDuration(WaveformData.create(arraybuffer).duration);
    Peaks.init(options, (err, peaks) => {
      if (err) {
        fail(err);
        return;
      }
      // A newer waveform started meanwhile (stems applied while a part was selected): drop this one,
      // or its Konva stage and media listeners stay behind.
      if (generation !== _generation) {
        peaks.destroy();
        return;
      }

      projectStore.setWaveformComponent(peaks);

      const view = peaks.views.getView("zoomview");
      const duration = peaks.player.getDuration();
      if (view && duration) {
        if (zoomValue <= 1) {
          view.setZoom({ seconds: "auto" });
        } else {
          const visibleSeconds = visibleSecondsFromSlider(zoomValue, duration);
          view.setZoom({ seconds: visibleSeconds });
        }
      }

      if (onPointDragEnd) {
        peaks.on("points.dragend", (event) => onPointDragEnd(event));
      }

      if (typeof onReady === "function") {
        onReady();
      }
    });
  };

  // A track picked right after a project opens can find the container not laid out yet (zero size):
  // Peaks.init then failed and the main area stayed empty (no waveform, no audio). Wait for a size.
  const failed = (err) => {
    if (generation === _generation) fail(err);
  };
  waitForSize(containerEl, () => {
    const cached = _waveformCache.has(audioFile);
    buildWaveformData(audioFile, { urgent: true }).then(init, failed);
    // A track that cannot be decoded has no waveform either and says so there
    loaded.catch(cached ? failed : () => {});
  });

  return null;
}

export function getWaveform() {
  return projectStore.getWaveformComponent();
}

export function getRegions() {
  return projectStore.getRegionsComponent();
}

export function isPlaying() {
  return songPlayer.isPlaying();
}
