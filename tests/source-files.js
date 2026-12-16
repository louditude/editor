// Song info's "Source files" (src/services/SourceFilesService.js): which files are offered, under which names, and
// the ZIP of all of them. Run: npm run test:source-files
import assert from "node:assert/strict";
import JSZip from "jszip";
import { buildSourcesZip, collectSourceFiles, dataUrlToBlob } from "../src/services/SourceFilesService.js";
import { fileExtension, sanitizeForFilename } from "../src/utils/fileNames.js";

// --- File names
assert.equal(sanitizeForFilename(' AC/DC: "Live" '), "AC_DC_ _Live_");
assert.equal(sanitizeForFilename("   "), "Project");
assert.equal(sanitizeForFilename(null, "1"), "1");
assert.equal(fileExtension({ name: "Song.GP5" }), "gp5");
assert.equal(fileExtension(new Blob([], { type: "audio/ogg" })), "ogg");
assert.equal(fileExtension(new Blob([], { type: "audio/x-wav" })), "wav");
assert.equal(fileExtension(new Blob([]), "audio"), "audio");

// --- An empty project offers nothing
assert.deepEqual(collectSourceFiles(), []);

// --- A full one: score, every audio track with a file, cover, preview
const pixel = "data:image/png;base64,iVBORw0KGgo=";
const cover = dataUrlToBlob(pixel);
assert.equal(cover.type, "image/png");
assert.equal(cover.size, 8);
assert.equal(dataUrlToBlob("not a data url"), null);

const files = collectSourceFiles({
  meta: { artist: "Band", title: "Song?" },
  scoreFile: new Blob(["gp"]),
  scoreFileName: "score.gp5",
  audios: [
    { description: "Guitar", file: new File(["a"], "guitar stem.wav", { type: "audio/wav" }) },
    { description: "Guitar", file: new Blob(["b"], { type: "audio/wav" }) },
    { description: "Not loaded", file: null },
    { description: "", file: new Blob(["c"], { type: "audio/mpeg" }) },
  ],
  cover: pixel,
  preview: new Blob(["p"], { type: "audio/mpeg" }),
});
assert.deepEqual(files.map((f) => [f.kind, f.fileName]), [
  ["score", "Band - Song_.gp5"],
  ["audio", "Band - Song_ - Guitar.wav"],
  ["audio", "Band - Song_ - Guitar (2).wav"],
  ["audio", "Band - Song_ - Audio 4.mp3"],
  ["cover", "Band - Song_ - cover.png"],
  ["preview", "Band - Song_ - preview.mp3"],
]);
assert.deepEqual(files.filter((f) => f.kind === "audio").map((f) => f.index), [0, 1, 3], "track numbers kept for the labels");

// --- An old project with only music.xml
const xml = collectSourceFiles({ meta: { artist: "A", title: "B" }, musicXml: new Blob(["<x/>"]) });
assert.deepEqual(xml.map((f) => f.fileName), ["A - B.xml"]);

// --- The ZIP holds every file under its name, byte for byte
const zip = await JSZip.loadAsync(await (await buildSourcesZip(files)).arrayBuffer());
assert.deepEqual(Object.keys(zip.files).sort(), files.map((f) => f.fileName).sort());
assert.equal(await zip.file("Band - Song_ - Guitar (2).wav").async("string"), "b");

console.log("source-files: all checks passed");
