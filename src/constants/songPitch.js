/**
 * The song's A4 (game ADR 0088): the pitch the recording is at. Every part's `hz` carries it; the game asks the player
 * "Original / Retuned to 440 Hz" for a song off 440 at all and plays it like a tape.
 */
export const STANDARD_A4 = 440;
/**
 * No musical limit (owner 2026-11-09: 441 stays 441, any value is kept). The bounds are only what the game can play:
 * the Stretch Wave Player's Pitch Rate is 0.5 to 2, so A4 from 220 to 880 Hz.
 */
export const MIN_SONG_A4 = 220;
export const MAX_SONG_A4 = 880;

/** A typed A4: two decimals, kept in MIN..MAX; anything not a number is 440. */
export function clampSongA4(value) {
  const hz = typeof value === "number" ? value : parseFloat(String(value ?? "").replace(",", "."));
  if (!Number.isFinite(hz) || hz <= 0) return STANDARD_A4;
  return Math.round(Math.min(MAX_SONG_A4, Math.max(MIN_SONG_A4, hz)) * 100) / 100;
}

/**
 * The A4 a tab's author wrote in free text (Songsterr's description: "the tuning at about A = 446 Hz",
 * "A4=432Hz", "tuned to 441 hz"). Songsterr has no field for it. Only values of 400 to 480 Hz count (a reference
 * pitch, not some other frequency); one next to "A" / "A4" / "tuned" wins over a bare one. Null when none or 440.
 * @param {string} text
 * @returns {number|null}
 */
export function a4FromText(text) {
  const source = String(text ?? "");
  const candidates = [];
  for (const match of source.matchAll(/(\d{3}(?:[.,]\d{1,2})?)\s*(?:hz|гц)\b/gi)) {
    const hz = parseFloat(match[1].replace(",", "."));
    if (!(hz >= 400 && hz <= 480)) continue;
    const before = source.slice(Math.max(0, match.index - 30), match.index);
    const named = /\bA\s*4?\s*(?:=|:|at|is|@)?\s*(?:about|approx\.?|~|≈)?\s*$/i.test(before) || /tun/i.test(before);
    candidates.push({ hz, named });
  }
  const pick = candidates.find((c) => c.named) ?? candidates[0];
  if (!pick || Math.abs(pick.hz - STANDARD_A4) < 0.005) return null;
  return Math.round(pick.hz * 100) / 100;
}
