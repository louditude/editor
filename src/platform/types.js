/**
 * Platform adapter contracts (JSDoc only; no runtime).
 *
 * @typedef {object} StemEngine
 * @property {boolean} isAvailable
 * @property {(input: { file?: File, path?: string }) => Promise<Record<string, unknown>>} separate
 *   Resolves to stem outputs when available (e.g. paths or blobs keyed by stem name).
 *
 * @typedef {object} BulkQueue
 * @property {<T>(items: T[], processItem: (item: T, index: number) => Promise<void>, options?: BulkRunOptions) => Promise<void>} run
 *
 * @typedef {object} BulkRunOptions
 * @property {(progress: { current: number, total: number }) => void} [onProgress]
 * @property {AbortSignal} [signal]
 *
 * @typedef {{ kind: 'browser', files: File[] }} FsPickFilesBrowser
 * @typedef {{ kind: 'native', paths: string[] }} FsPickFilesNative
 * @typedef {FsPickFilesBrowser | FsPickFilesNative} FsPickFilesResult
 *
 * @typedef {{ kind: 'browser', directoryHandle: FileSystemDirectoryHandle }} FsPickDirectoryBrowser
 *
 * @typedef {object} FsAdapter
 * @property {'light' | 'full'} edition
 * @property {(options?: { accept?: string, multiple?: boolean }) => Promise<FsPickFilesResult | null>} pickFiles
 * @property {() => Promise<FsPickDirectoryBrowser | { kind: 'native', path: string } | null>} pickDirectory
 *
 * @typedef {object} PsarcImportAfterMainAudioContext
 * @property {string} songKey
 * @property {File} audioFile Full song MP3 (the project's "Full song" track).
 * @property {Blob} mp3Blob Same bytes as `audioFile` (for engines that prefer a blob).
 * @property {boolean} cutSilence
 * @property {boolean} twoFilesMode
 *
 * @typedef {object} PsarcImportCompleteContext
 * @property {string} songKey
 * @property {Object} song Selected song descriptor from the PSARC (same shape as modal payload).
 * @property {Object|null} [metadata] Project metadata if available.
 * @property {boolean} cutSilence
 *
 * Lifecycle hooks for `importPsarc` / `importSongsterr` — implemented by platform adapters (both are no-ops today; stems are made after the import).
 * The import service must not import Electron or other shell APIs; it only invokes this object when passed in from the caller.
 *
 * @typedef {object} StartBeatShiftPrompt
 * @property {number} ratio firstBarBeat / realBeat (≈1 normal; <0.9 = squeezed).
 * @property {number} guessBeats Suggested whole-beat shift to pre-fill the input.
 *
 * @typedef {object} StartBeatShiftDecision
 * @property {boolean} apply Whether to shift the grid.
 * @property {number} beats Whole-beat shift to apply (used only when `apply`).
 *
 * @typedef {object} PsarcImportHooks
 * @property {(ctx: PsarcImportAfterMainAudioContext) => Promise<void>} [onAfterMainAudioImported]
 *   After the main mix MP3 is decoded and stored.
 * @property {(ctx: PsarcImportCompleteContext) => Promise<void>} [onImportComplete]
 *   After score import and sync alignment; optional follow-up work (e.g. persist sidecar outputs).
 * @property {(prompt: StartBeatShiftPrompt) => Promise<StartBeatShiftDecision|null>} [confirmStartBeatShift]
 *   Browser/Electron only: a squeezed start bar was detected; ask the user whether (and by
 *   how many whole beats) to shift the grid. Absent in headless/node, so import stays auto.
 *
 * @typedef {object} PlatformAdapters
 * @property {StemEngine} stemEngine
 * @property {BulkQueue} bulkQueue
 * @property {FsAdapter} fs
 * @property {PsarcImportHooks} psarcImport
 */

export {}
