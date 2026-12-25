/**
 * Bundles the MIDI importer with the shared modules it uses into one script and packs it.
 *
 *   node importers/midi/build.mjs [--key <key file>] [--out <folder>]     default folder: .pack/importers/midi
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildImporter as build, readTexts, runBuild } from '../../tools/importer-kit/build.mjs';

const folder = path.dirname(fileURLToPath(import.meta.url));

const define = () => ({ TEXTS: readTexts(folder, () => ({})) });

export const buildImporter = (options) => build({ folder, define, ...options });

await runBuild(import.meta.url, buildImporter);
