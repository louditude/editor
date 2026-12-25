/** Signs and packages a Louditude Song Editor importer. */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { PACKAGE_FORMAT, readManifest, signedBytes } from './format.mjs';

export function makeKeyPair() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

function publicKeyOf(privateKey) {
  const jwk = createPublicKey(privateKey).export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64');
}

/** @returns {string} the package file's JSON text */
export function packImporter({ manifest, code, privateKey }) {
  readManifest(manifest);
  const key = createPrivateKey(privateKey);
  const manifestText = JSON.stringify(manifest);
  const signature = sign('sha256', signedBytes(manifestText, code), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');
  return `${JSON.stringify({ louditudeImporter: PACKAGE_FORMAT, manifest: manifestText, code, publicKey: publicKeyOf(key), signature }, null, 1)}\n`;
}
