/**
 * Batch-fix preview.mp3 inside every .sngzip under Mods:
 * - detect missing fade-in and apply 1s fade-in when needed
 * - always apply 1s fade-out
 * - peak-normalize to -3 dB
 *
 * Usage:
 *   node tools/fix-mods-previews.mjs
 *   node tools/fix-mods-previews.mjs "C:/Projects/UE/MusicProject/Mods"
 */

import FS from "fs";
import OS from "os";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";
import JSZip from "jszip";
import {
  detectMissingFadeIn,
  processPreviewChannels,
  encodeChannelsToMp3,
  getPreviewTargetPeakDb,
} from "../src/utils/previewAudio.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODS_DIR = path.resolve(__dirname, "../../Mods");
const FFMPEG = process.env.FFMPEG_PATH || "C:\\Program Files (x86)\\ffmpeg\\bin\\ffmpeg.exe";
const FFPROBE = process.env.FFPROBE_PATH || "C:\\Program Files (x86)\\ffmpeg\\bin\\ffprobe.exe";
const TARGET_SR = 48000;

function run(cmd, args) {
  const result = spawnSync(cmd, args, { encoding: "utf8" });
  if (result.status !== 0) {
    const err = (result.stderr || result.stdout || "").trim();
    throw new Error(`${cmd} failed: ${err.slice(0, 500)}`);
  }
  return result;
}

function probeChannels(mp3Path) {
  const result = run(FFPROBE, [
    "-v",
    "error",
    "-select_streams",
    "a:0",
    "-show_entries",
    "stream=channels",
    "-of",
    "csv=p=0",
    mp3Path,
  ]);
  const n = Number(String(result.stdout || "").trim());
  return Number.isFinite(n) && n > 0 ? Math.min(2, n) : 2;
}

function decodeMp3ToChannels(mp3Path) {
  const channelCount = probeChannels(mp3Path);
  const tmp = path.join(OS.tmpdir(), `preview-pcm-${process.pid}-${Date.now()}.f32`);
  try {
    run(FFMPEG, [
      "-y",
      "-i",
      mp3Path,
      "-ac",
      String(channelCount),
      "-ar",
      String(TARGET_SR),
      "-f",
      "f32le",
      tmp,
    ]);
    const raw = FS.readFileSync(tmp);
    const sampleCount = Math.floor(raw.length / 4 / channelCount);
    const channels = [];
    for (let ch = 0; ch < channelCount; ch += 1) {
      const channel = new Float32Array(sampleCount);
      for (let i = 0; i < sampleCount; i += 1) {
        channel[i] = raw.readFloatLE((i * channelCount + ch) * 4);
      }
      channels.push(channel);
    }
    return { channels, sampleRate: TARGET_SR, channelCount };
  } finally {
    try {
      FS.unlinkSync(tmp);
    } catch (_) {
      /* ignore */
    }
  }
}

async function processOneSngzip(filePath) {
  const name = path.basename(filePath);
  const original = FS.readFileSync(filePath);
  const zip = await JSZip.loadAsync(original);
  const previewEntry = zip.file("preview.mp3");
  if (!previewEntry) {
    return { name, status: "skip", reason: "no preview.mp3" };
  }

  const tmpDir = FS.mkdtempSync(path.join(OS.tmpdir(), "sngzip-preview-"));
  const tmpMp3 = path.join(tmpDir, "preview.mp3");
  try {
    const previewBytes = Buffer.from(await previewEntry.async("uint8array"));
    FS.writeFileSync(tmpMp3, previewBytes);

    const decoded = decodeMp3ToChannels(tmpMp3);
    const missingFadeIn = detectMissingFadeIn(decoded.channels, decoded.sampleRate);
    const processed = processPreviewChannels(decoded.channels, decoded.sampleRate, {
      detectFadeIn: true,
    });
    const blob = encodeChannelsToMp3(processed.channels, TARGET_SR);
    const outBuf = Buffer.from(await blob.arrayBuffer());

    zip.file("preview.mp3", outBuf);
    const packed = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    FS.writeFileSync(filePath, packed);

    return {
      name,
      status: "ok",
      missingFadeInDetected: missingFadeIn,
      appliedFadeIn: processed.appliedFadeIn,
      targetPeakDb: getPreviewTargetPeakDb(),
      previewBytesBefore: previewBytes.length,
      previewBytesAfter: outBuf.length,
      archiveBytesBefore: original.length,
      archiveBytesAfter: packed.length,
    };
  } finally {
    try {
      FS.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  }
}

async function main() {
  const modsDir = path.resolve(process.argv[2] || DEFAULT_MODS_DIR);
  if (!FS.existsSync(modsDir)) {
    console.error("Mods dir not found:", modsDir);
    process.exit(1);
  }
  if (!FS.existsSync(FFMPEG) || !FS.existsSync(FFPROBE)) {
    console.error("ffmpeg/ffprobe not found. Set FFMPEG_PATH / FFPROBE_PATH.");
    process.exit(1);
  }

  const files = FS.readdirSync(modsDir)
    .filter((f) => f.toLowerCase().endsWith(".sngzip"))
    .map((f) => path.join(modsDir, f))
    .sort((a, b) => a.localeCompare(b));

  console.log(`Processing ${files.length} sngzip(s) in ${modsDir}`);
  const results = [];
  for (const filePath of files) {
    process.stdout.write(`- ${path.basename(filePath)} ... `);
    try {
      const result = await processOneSngzip(filePath);
      results.push(result);
      if (result.status === "ok") {
        console.log(
          `OK fadeIn=${result.appliedFadeIn ? "yes" : "no"} ` +
            `(detectedMissing=${result.missingFadeInDetected}) ` +
            `preview ${result.previewBytesBefore}→${result.previewBytesAfter}`
        );
      } else {
        console.log(`SKIP (${result.reason})`);
      }
    } catch (error) {
      console.log("FAIL");
      console.error(error);
      results.push({ name: path.basename(filePath), status: "fail", error: String(error?.message || error) });
    }
  }

  const ok = results.filter((r) => r.status === "ok");
  const fadeInCount = ok.filter((r) => r.appliedFadeIn).length;
  console.log("\nDone.");
  console.log(`  ok=${ok.length} skip=${results.filter((r) => r.status === "skip").length} fail=${results.filter((r) => r.status === "fail").length}`);
  console.log(`  fade-in applied on ${fadeInCount}/${ok.length}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
