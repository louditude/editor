/**
 * Score files of a song package (docs/formats/sngzip.md § Score files, game T-363): every part keeps the score
 * file it was made from. The first file keeps its own name (manifest `scoreFileName`), later ones are
 * `score2.<ext>`, `score3.<ext>`…; a part's manifest `scoreFile` names its file, absent = `scoreFileName`.
 *
 * Pure helpers, shared by the store (src/store/project.js) and the Node tools (tools/sheet-render, bend-refresh,
 * hands-refresh).
 */

/** Archive entries that are score files (Guitar Pro, MusicXML). */
export const SCORE_FILE_PATTERN = /\.(gp|gp7|gp3|gp4|gp5|gpx|xml|musicxml|mxl)$/i;

/** Lower-case extension of a file name without the dot ("gp" when it has none). */
export function scoreFileExtension(name) {
  const match = /\.([^./\\]+)$/.exec(String(name || ''));
  return match ? match[1].toLowerCase() : 'gp';
}

/**
 * The name of a score file added after the first: `score2.<ext>`, `score3.<ext>`…, the first number no name in
 * `taken` uses with any extension (any case), so the numbers count the files.
 */
export function nextScoreFileName(taken, extension) {
  const used = Array.from(taken || [], (name) => String(name).toLowerCase());
  for (let n = 2; ; n++) {
    if (!used.some((name) => name.startsWith(`score${n}.`))) return `score${n}.${extension}`;
  }
}

/**
 * The song's first score file in an archive: manifest `scoreFileName` when the archive has it, else the first
 * entry that looks like a score (old packages kept `music.xml` without naming it).
 *
 * @param {object} manifest
 * @param {string[]} entryNames - the archive's entry names
 * @returns {string|null}
 */
export function primaryScoreFileName(manifest, entryNames) {
  const names = Array.from(entryNames || []);
  if (manifest?.scoreFileName && names.includes(manifest.scoreFileName)) return manifest.scoreFileName;
  return names.find((name) => SCORE_FILE_PATTERN.test(name)) || null;
}

/**
 * The score file a part was made from: its `scoreFile`, absent = the song's first score file. A `scoreFile` the
 * archive does not have gives null (the part's track numbers belong to that missing file).
 *
 * @param {object} manifest
 * @param {object} instrument - manifest `instruments[i]`
 * @param {string[]} entryNames - the archive's entry names
 * @returns {string|null}
 */
export function partScoreFileName(manifest, instrument, entryNames) {
  if (instrument?.scoreFile) {
    return Array.from(entryNames || []).includes(instrument.scoreFile) ? instrument.scoreFile : null;
  }
  return primaryScoreFileName(manifest, entryNames);
}

/** Same bytes? (Blobs / Files; a quick size check first.) */
export async function sameScoreBytes(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a.arrayBuffer !== 'function' || typeof b.arrayBuffer !== 'function') return false;
  if (a.size !== b.size) return false;
  const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  const left = new Uint8Array(x);
  const right = new Uint8Array(y);
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}
