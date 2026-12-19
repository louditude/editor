/**
 * The FFmpeg inside the installers: found in an installed app, and the prebuilt binary stays audio-only LGPL.
 * The binary checks are skipped until third-party/ffmpeg/build-ffmpeg.sh has made one for this system.
 * Run: node tests/bundled-ffmpeg.js
 */
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bundledFfmpeg, withoutQuarantine } from "../src/audioTools/audioTools.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const name = win ? "ffmpeg.exe" : "ffmpeg";

// Plain Node has no resourcesPath, and an older installer has no ffmpeg folder.
assert.equal(bundledFfmpeg(), null);
const resources = fs.mkdtempSync(path.join(os.tmpdir(), "bundled-ffmpeg-"));
process.resourcesPath = resources;
assert.equal(bundledFfmpeg(), null);
fs.mkdirSync(path.join(resources, "ffmpeg"));
fs.writeFileSync(path.join(resources, "ffmpeg", name), "");
assert.equal(bundledFfmpeg(), path.join(resources, "ffmpeg", name));
delete process.resourcesPath;
fs.rmSync(resources, { recursive: true, force: true });

// A marked file is never run here: that would open Gatekeeper's dialog on the screen of whoever sits there.
if (process.platform === "darwin") {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "quarantine-"));
  const home = process.env.HOME;
  process.env.HOME = folder;
  const tool = path.join(folder, "tool");
  const mark = () => execFileSync("/usr/bin/xattr", ["-w", "com.apple.quarantine", "0083;6720c000;Test;", tool]);
  const marked = (file) => execFileSync("/usr/bin/xattr", [file]).includes("com.apple.quarantine");
  fs.writeFileSync(tool, "not a program");

  assert.equal(await withoutQuarantine(tool), tool);
  mark();
  assert.equal(await withoutQuarantine(tool), tool);
  assert.ok(!marked(tool), "the mark must be gone");

  // A read-only app: the mark stays, so a clean copy has to run instead.
  mark();
  execFileSync("/usr/bin/chflags", ["uchg", tool]);
  const copy = await withoutQuarantine(tool);
  execFileSync("/usr/bin/chflags", ["nouchg", tool]);
  assert.equal(copy, path.join(folder, ".cache", "music-editor", "tools", "tool"));
  assert.ok(!marked(copy), "the copy must not carry the mark");
  assert.equal(fs.readFileSync(copy, "utf8"), "not a program");
  assert.ok(fs.statSync(copy).mode & 0o100, "the copy must be executable");

  // The cached tool itself cannot be cleared: nothing to run, never the marked file.
  mark();
  execFileSync("/usr/bin/xattr", ["-w", "com.apple.quarantine", "0083;6720c000;Test;", copy]);
  execFileSync("/usr/bin/chflags", ["uchg", copy]);
  assert.equal(await withoutQuarantine(copy), null);
  execFileSync("/usr/bin/chflags", ["nouchg", copy]);

  process.env.HOME = home;
  fs.rmSync(folder, { recursive: true, force: true });
}

// FFmpeg writes its build folder into the program: never somebody's home folder.
for (const file of ["win32-x64/ffmpeg.exe", "linux-x64/ffmpeg", "darwin-universal/ffmpeg"].map((item) => path.join(root, "third-party", "ffmpeg", item))) {
  if (!fs.existsSync(file)) continue;
  assert.deepEqual(fs.readFileSync(file, "latin1").match(/\/(Users|home|root)\/[\w.-]+/g), null, `${file} names a home folder`);
}

const binaryFolder = win ? "win32-x64" : process.platform === "linux" ? "linux-x64" : "darwin-universal";
const binary = path.join(root, "third-party", "ffmpeg", binaryFolder, name);
if (fs.existsSync(binary)) {
  const banner = execFileSync(binary, ["-hide_banner", "-buildconf"], { encoding: "utf8" });
  for (const flag of ["--enable-gpl", "--enable-version3", "--enable-nonfree"]) {
    assert.ok(!banner.includes(flag), `the bundled FFmpeg must not be built with ${flag}`);
  }
  const license = execFileSync(binary, ["-hide_banner", "-L"], { encoding: "utf8" });
  assert.match(license, /GNU Lesser General Public/);
  assert.match(execFileSync(binary, ["-hide_banner", "-encoders"], { encoding: "utf8" }), /libmp3lame/);
  // The stem engine feeds raw audio on stdin; `-i -` needs the fd protocol since FFmpeg 7.
  execFileSync(binary, ["-v", "error", "-f", "f32le", "-ar", "44100", "-ac", "2", "-i", "-", "-c:a", "libmp3lame", "-f", "null", "-"], {
    input: Buffer.alloc(44100 * 8),
    stdio: ["pipe", "ignore", "pipe"],
  });
} else {
  console.log("bundled-ffmpeg: no binary for this system yet, its checks skipped");
}

console.log("bundled-ffmpeg: OK");
