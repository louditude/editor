#!/usr/bin/env node
/**
 * CLI for the Louditude importer toolkit.
 *
 *   louditude-pack keygen <key file>
 *   louditude-pack pack <folder> --key <key file>
 */
import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_EXTENSION, REPOSITORY_FILE, readManifest } from '../format.mjs';
import { makeKeyPair, packImporter } from '../pack.mjs';

const [command, target, ...rest] = process.argv.slice(2);

if (command === 'keygen' && target) {
  fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
  fs.writeFileSync(target, makeKeyPair().privateKey, { flag: 'wx', mode: 0o600 });
  console.log(`New signing key: ${path.resolve(target)}`);
} else if (command === 'pack' && target) {
  const keyFile = rest[0] === '--key' ? rest[1] : null;
  if (!keyFile) { console.error('Usage: louditude-pack pack <folder> --key <key file>'); process.exitCode = 2; }
  else {
    const { main: script = 'importer.js', ...manifest } = JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'), 'utf8'));
    readManifest(manifest);
    const name = `${manifest.id}${PACKAGE_EXTENSION}`;
    const text = packImporter({ manifest, code: fs.readFileSync(path.join(target, script), 'utf8'), privateKey: fs.readFileSync(keyFile, 'utf8') });
    fs.writeFileSync(path.join(target, name), text);
    fs.writeFileSync(path.join(target, REPOSITORY_FILE), `${JSON.stringify({ id: manifest.id, version: manifest.version, package: name }, null, 2)}\n`);
    console.log(`${name} ${manifest.version}: ${(Buffer.byteLength(text) / 1024).toFixed(1)} KB`);
  }
} else {
  console.error('Usage: louditude-pack keygen <key file> | louditude-pack pack <folder> --key <key file>');
  process.exitCode = 2;
}
