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
 * @typedef {object} PlatformAdapters
 * @property {StemEngine} stemEngine
 * @property {BulkQueue} bulkQueue
 * @property {FsAdapter} fs
 */

export {}
