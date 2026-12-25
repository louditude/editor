import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildImporter as build, readTexts, runBuild } from '@louditude/importer-kit/build';

const folder = path.dirname(fileURLToPath(import.meta.url));
const define = () => ({ TEXTS: readTexts(folder) });
const others = [
  { name: 'FakeLib', license: 'MIT', url: 'https://example.com/fakelib', usage: 'test dependency', text: () => 'MIT License\nCopyright (c) Test' },
];
export const buildImporter = (options) => build({ folder, define, others, ...options });
await runBuild(import.meta.url, buildImporter);
