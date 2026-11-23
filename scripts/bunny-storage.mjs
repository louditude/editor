/**
 * The Full edition's host (game ADR 0117): a Bunny Storage Zone behind the pull zone
 * louditude-editor.b-cdn.net. Uploads go through the Storage API with the zone password from
 * ~/.louditude/bunny-full.json, which never enters the repo:
 *
 *   { "storageZone": "louditude-editor", "storageHost": "storage.bunnycdn.com",
 *     "password": "<Storage Zone → FTP & API Access → Password>", "cdnHost": "louditude-editor.b-cdn.net" }
 *
 * Docs: docs/architecture/updates.md § Host.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BUNNY_FILE = path.join(os.homedir(), '.louditude', 'bunny-full.json');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

/** The zone's settings, or null when this PC has no credentials file. */
export function bunnyConfig() {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(BUNNY_FILE, 'utf8'));
  } catch {
    return null;
  }
  if (!data.storageZone || !data.password || !data.cdnHost) return null;
  return {
    zone: data.storageZone,
    host: data.storageHost || 'storage.bunnycdn.com',
    password: data.password,
    cdnUrl: `https://${data.cdnHost}`,
  };
}

const storageUrl = (cfg, remote) => `https://${cfg.host}/${cfg.zone}/${remote.replace(/^\/+/, '')}`;

async function request(cfg, method, remote, { body, headers = {}, tries = 4 } = {}) {
  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await fetch(storageUrl(cfg, remote), { method, body, headers: { AccessKey: cfg.password, ...headers } });
    } catch (error) {
      if (attempt >= tries) throw new Error(`${method} ${remote}: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      continue;
    }
    if (response.status >= 500 && attempt < tries) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      continue;
    }
    return response;
  }
}

/** The objects in a folder (`ObjectName`, `Length`, `IsDirectory`, `LastChanged`, `Checksum`); [] when it does not exist. */
export async function list(cfg, dir) {
  const response = await request(cfg, 'GET', `${dir.replace(/\/+$/, '')}/`);
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`list ${dir}: HTTP ${response.status} ${await response.text()}`);
  return response.json();
}

/** A file's text straight from storage (no CDN cache), or null when it does not exist. */
export async function readText(cfg, remote) {
  const response = await request(cfg, 'GET', remote);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`read ${remote}: HTTP ${response.status}`);
  return response.text();
}

/** Uploads a local file. */
export const putFile = (cfg, remote, file) => put(cfg, remote, fs.readFileSync(file));

/** Uploads a Buffer or a string; Bunny checks the SHA-256 and refuses a damaged upload. */
export async function put(cfg, remote, content) {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
  const checksum = crypto.createHash('sha256').update(data).digest('hex').toUpperCase();
  const type = TYPES[path.extname(remote).toLowerCase()] || 'application/octet-stream';
  const response = await request(cfg, 'PUT', remote, { body: data, headers: { Checksum: checksum, 'Content-Type': type } });
  if (!response.ok) throw new Error(`upload ${remote}: HTTP ${response.status} ${await response.text()}`);
}

export async function remove(cfg, remote) {
  const response = await request(cfg, 'DELETE', remote);
  if (!response.ok && response.status !== 404) throw new Error(`delete ${remote}: HTTP ${response.status}`);
}

/** Runs `task` over `items`, `limit` at a time. */
export async function eachLimit(items, limit, task) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await task(items[next++]);
  });
  await Promise.all(workers);
}
