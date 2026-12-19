/**
 * Packs and signs an importer (docs/architecture/importers.md).
 *
 *   node tools/importer-kit/pack.mjs keygen <key file>             a new signing key; keep it private and backed up:
 *                                                                  without it installed copies accept no update
 *   node tools/importer-kit/pack.mjs pack <folder> --key <file>    <folder>/manifest.json + its "main" script
 *                                                                  -> <folder>/<id>.ltimporter and louditude-importer.json
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PACKAGE_EXTENSION, PACKAGE_FORMAT, REPOSITORY_FILE, readManifest, signedBytes } from '../../src/importers/packageFormat.js';

export function makeKeyPair() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

/** The raw P-256 point (65 bytes, base64) the editor reads. */
function publicKeyOf(privateKey) {
  const jwk = createPublicKey(privateKey).export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64');
}

/** @returns {string} the package file's text */
export function packImporter({ manifest, code, privateKey }) {
  readManifest(manifest);
  const key = createPrivateKey(privateKey);
  const manifestText = JSON.stringify(manifest);
  const signature = sign('sha256', signedBytes(manifestText, code), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');
  return `${JSON.stringify({ louditudeImporter: PACKAGE_FORMAT, manifest: manifestText, code, publicKey: publicKeyOf(key), signature }, null, 1)}\n`;
}

function main([command, target, ...rest]) {
  if (command === 'keygen' && target) {
    fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
    fs.writeFileSync(target, makeKeyPair().privateKey, { flag: 'wx', mode: 0o600 });
    console.log(`New signing key: ${path.resolve(target)}`);
    return;
  }
  const keyFile = rest[0] === '--key' ? rest[1] : null;
  if (command !== 'pack' || !target || !keyFile) {
    console.error('Usage: pack.mjs keygen <key file> | pack.mjs pack <folder> --key <key file>');
    process.exitCode = 2;
    return;
  }
  const { main: script = 'importer.js', ...manifest } = JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'), 'utf8'));
  const name = `${manifest.id}${PACKAGE_EXTENSION}`;
  const text = packImporter({ manifest, code: fs.readFileSync(path.join(target, script), 'utf8'), privateKey: fs.readFileSync(keyFile, 'utf8') });
  fs.writeFileSync(path.join(target, name), text);
  fs.writeFileSync(path.join(target, REPOSITORY_FILE), `${JSON.stringify({ id: manifest.id, version: manifest.version, package: name }, null, 2)}\n`);
  console.log(`${name} ${manifest.version}: ${(Buffer.byteLength(text) / 1024).toFixed(1)} KB`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main(process.argv.slice(2));
