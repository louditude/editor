/**
 * Names New song guesses from audio file names (src/components/Modals/NewSong.vue): a track name per
 * file and the song's artist and title. Pure; tests/new-song-names.js.
 */

const SEPARATOR = /[\s_\-–—.]/;
const LETTER = /\p{L}/u;

function baseName(fileName) {
  return String(fileName ?? "")
    .replace(/^.*[\\/]/, "")
    .replace(/\.[^.]+$/, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Spaces, dashes and dots at the ends go; a bracket pair stays. */
function tidy(text) {
  return text.replace(/^[\s\-–—.]+|[\s\-–—.]+$/g, "").replace(/\s+/g, " ");
}

function commonPrefix(names) {
  let prefix = names[0];
  for (const name of names.slice(1)) {
    let i = 0;
    while (i < prefix.length && i < name.length && prefix[i].toLowerCase() === name[i].toLowerCase()) i++;
    prefix = prefix.slice(0, i);
  }
  return prefix;
}

function commonSuffix(names) {
  const reversed = names.map((name) => [...name].reverse().join(""));
  return [...commonPrefix(reversed)].reverse().join("");
}

/** The shared start of the names, cut back to the last separator ("Creep - D" → "Creep - "). */
function sharedHead(names) {
  const prefix = commonPrefix(names);
  for (let i = prefix.length - 1; i >= 0; i--) {
    if (SEPARATOR.test(prefix[i])) return prefix.slice(0, i + 1);
  }
  return "";
}

/** The shared end, cut forward to the first separator or bracket ("s (Stem)" → " (Stem)"). */
function sharedTail(names) {
  const suffix = commonSuffix(names);
  for (let i = 0; i < suffix.length; i++) {
    if (SEPARATOR.test(suffix[i]) || suffix[i] === "(" || suffix[i] === "[") return suffix.slice(i);
  }
  return "";
}

/**
 * A track name per file: the file name without what all of them share ("Creep - Drums.wav",
 * "Creep - Bass.wav" → "Drums", "Bass"). Names that would be left without a letter ("Track 1",
 * "Track 2" → "1", "2") keep the whole file name.
 *
 * @param {string[]} fileNames
 * @returns {string[]}
 */
export function trackNamesFromFiles(fileNames) {
  const bases = (fileNames || []).map(baseName);
  if (bases.length < 2) return bases.map(tidy);
  const head = sharedHead(bases);
  const tail = sharedTail(bases.map((base) => base.slice(head.length)));
  const cut = bases.map((base) => tidy(base.slice(head.length, base.length - tail.length)));
  return cut.every((name) => LETTER.test(name)) ? cut : bases.map(tidy);
}

/** "Artist - Title" (also "01 - Artist - Title", en / em dashes); otherwise the whole text is the title. */
function splitArtistTitle(text) {
  const clean = tidy(text.replace(/^\d{1,3}\s*[.\-–—)]\s*/, ""));
  if (!LETTER.test(clean)) return { artist: "", title: "" };
  const parts = clean.split(/\s+[-–—]\s+/).map(tidy).filter(Boolean);
  if (parts.length >= 2) return { artist: parts[0], title: parts.slice(1).join(" - ") };
  return { artist: "", title: clean };
}

/**
 * The song's artist and title from its files: one file → its name; several → what their names share
 * ("Radiohead - Creep - Drums.wav", … → Radiohead, Creep). Empty strings when nothing fits.
 *
 * @param {string[]} fileNames
 * @returns {{ artist: string, title: string }}
 */
export function songFromFileNames(fileNames) {
  const bases = (fileNames || []).map(baseName).filter(Boolean);
  if (!bases.length) return { artist: "", title: "" };
  if (bases.length === 1) return splitArtistTitle(bases[0]);
  return splitArtistTitle(sharedHead(bases));
}
