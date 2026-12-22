/**
 * ScoreLoaderService - service for loading and parsing score files via AlphaTab
 * Separates file-loading logic from data extraction
 */

import { AlphaTabApi } from '@coderline/alphatab';
import { isFullEdition } from '@/platform/edition';
import { assetUrl } from '@/utils/assetBaseUrl';
import { t } from '@/i18n/t';
import { writeOutRepeats } from './scoreRepeats.js';

export class ScoreLoaderService {
  constructor() {
    this.api = null;
    this.container = null;
    this.currentScore = null;
    /** Which written bar each bar of the score is, when its repeats were written out (scoreRepeats.js); else null. */
    this.playedBars = null;
  }

  /**
   * Initializes the AlphaTab API
   * @param {HTMLElement} container - container for rendering
   * @returns {Promise<void>}
   */
  async initialize(container) {
    if (this.api) {
      return;
    }

    if (container) {
      this.container = container;
    } else if (!this.container) {
      this.container = this.createContainer();
    }
    
    try {
      this.api = new AlphaTabApi(this.container, {
        core: {
          fontDirectory: assetUrl('font/'),
          scriptFile: assetUrl('alphaTab.worker.mjs'),
          useWorkers: false,
          enableLazyLoading: false,
          engine: 'html5',
        },
        display: {
          scale: 1.0,
          layoutMode: 'page',
          barsPerRow: -1,
          systemsLayoutMode: 0, // SystemsLayoutMode.Automatic
          stretchForce: 1.0,
        },
        player: {
          // Full (Electron): player + scriptFile from public/.
          // Light (web): synth worker resolves to file:// in node_modules and is blocked by the browser;
          // tickCache is built via loadMidiForScore without the synth worker.
          enablePlayer: isFullEdition(),
          enableCursor: false
        },
        notation: {
          elements: {
            scoreTitle: true,
            scoreSubTitle: true,
            scoreArtist: true,
            scoreAlbum: true
          }
        }
      });

    } catch (error) {
      console.error('Failed to initialize AlphaTab API:', error);
      throw new Error(`Failed to initialize AlphaTab: ${error.message}`);
    }

    // AlphaTab initializes synchronously, no need to wait for events
    // The scoreLoaded event only fires when a file is loaded
    return Promise.resolve();
  }

  /**
   * Creates a container for AlphaTab if none was passed
   * @returns {HTMLElement}
   */
  createContainer() {
    const container = document.createElement('div');
    container.style.width = '1024px';
    container.style.height = 'auto';
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.style.top = '-9999px';
    container.style.fontFamily = 'Arial, sans-serif';
    document.body.appendChild(container);
    return container;
  }

  /**
   * Loads a score file
   * @param {ArrayBuffer|string|Blob} source - file as ArrayBuffer, URL or Blob
   * @param {number[]} trackIndices - track indices to load (optional)
   * @param {{ repeatsWrittenOut?: boolean }} [options] - a score to make parts from: every bar as often as it is played
   *   (scoreRepeats.js). Not for a project's own score file: the project already counts its bars.
   * @returns {Promise<void>}
   */
  async loadScore(source, trackIndices = null, { repeatsWrittenOut = false } = {}) {
    // AlphaTab keeps internal render/tickCache state on the API instance.
    // Reloading another track on the same instance (every part of an imported song)
    // can throw while resolving track indexes — reset before each load.
    if (this.api) {
      this.api.destroy();
      this.api = null;
      this.currentScore = null;
    }
    this.playedBars = null;

    await this.initialize(this.container);

    // If a URL or Blob was passed, convert it to an ArrayBuffer
    let arrayBuffer = source;
    if (typeof source === 'string') {
      // URL - load via fetch
      try {
        const response = await fetch(source);
        if (!response.ok) {
          throw new Error(`Failed to fetch: ${response.statusText}`);
        }
        arrayBuffer = await response.arrayBuffer();
      } catch (error) {
        throw new Error(`Failed to load file from URL: ${error.message}`);
      }
    } else if (source instanceof Blob) {
      arrayBuffer = await source.arrayBuffer();
    }

    if (!(arrayBuffer instanceof ArrayBuffer)) {
      throw new Error('Invalid source type. Expected ArrayBuffer, URL string, or Blob.');
    }

    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.api.scoreLoaded.off(onScoreLoaded);
        this.api.error.off(onError);
        reject(new Error(t('score.errors.loadTimeout')));
      }, 30000);

      const onScoreLoaded = (score) => {
        clearTimeout(timeout);
        this.currentScore = score;
        this.api.scoreLoaded.off(onScoreLoaded);
        this.api.error.off(onError);
        resolve();
      };

      const onError = (err) => {
        clearTimeout(timeout);
        console.error('AlphaTab error loading score:', err);
        this.api.scoreLoaded.off(onScoreLoaded);
        this.api.error.off(onError);
        reject(new Error(t('score.errors.loadFailed', { error: err.message || String(err) })));
      };

      this.api.scoreLoaded.on(onScoreLoaded);
      this.api.error.on(onError);

      try {
        // AlphaTab treats trackIndexes=[-1] as "render all tracks" (needed for tickCache).
        const indexes = Array.isArray(trackIndices) ? trackIndices : undefined;
        this.api.load(arrayBuffer, indexes);
      } catch (loadError) {
        clearTimeout(timeout);
        this.api.scoreLoaded.off(onScoreLoaded);
        this.api.error.off(onError);
        reject(new Error(`Failed to call api.load(): ${loadError.message}`));
      }
    });

    const written = repeatsWrittenOut ? writeOutRepeats(this.currentScore, this.api.settings) : null;
    if (written) {
      this.currentScore = written.score;
      this.playedBars = written.playedBars;
      // Makes the tickCache of the new bars.
      this.api.renderScore(written.score, Array.isArray(trackIndices) ? trackIndices : undefined);
    }
  }

  /**
   * Makes a score changed in memory the loaded one (a score with merged tracks, src/services/partMerge/scoreBars.js):
   * rendered with every track, so the tickCache follows its bars and tracks.
   * @param {object} score - alphaTab score
   */
  useScore(score) {
    if (!this.api) throw new Error(t('score.errors.notLoaded'));
    this.currentScore = score;
    this.api.renderScore(score, [-1]);
  }

  /**
   * Returns the current score
   * @returns {object|null}
   */
  getScore() {
    return this.currentScore || this.api?.score;
  }

  /**
   * Returns the AlphaTab API
   * @returns {AlphaTabApi|null}
   */
  getApi() {
    return this.api;
  }

  /**
   * Releases resources
   */
  clear() {
    if (this.api) {
      this.api.destroy();
      this.api = null;
    }
    if (this.container && this.container.parentNode) {
      this.container.parentNode.removeChild(this.container);
      this.container = null;
    }
    this.currentScore = null;
    this.playedBars = null;
  }
}
