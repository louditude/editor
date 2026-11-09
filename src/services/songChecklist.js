/**
 * The song checklist's steps, in the order the work depends on (game ADR 0084, docs/flows/new-song.md):
 * title and artist -> audio -> notes -> [check the parts] -> [separate tracks: which part plays over which
 * track] -> notes on the beat -> [one file to split: the split] -> cover and preview -> lyrics -> lights.
 *
 * Pure (relative imports only): SongChecklist.vue shows the steps, App.vue asks before saving a song with
 * required steps left, tests/song-checklist.js checks the rules.
 */

/** What audio a song is made from (New song's first question). */
export const SONG_KINDS = Object.freeze(["stems", "split", "single"]);

/**
 * The song's kind; a song without one (saved before 2026-11-09, or from an import that did not say):
 * several tracks are separate tracks, one track is kept as it is.
 *
 * @param {string|null} kind
 * @param {number} audioCount
 */
export function effectiveSongKind(kind, audioCount) {
  if (SONG_KINDS.includes(kind)) return kind;
  return audioCount > 1 ? "stems" : "single";
}

/**
 * The bars' downbeats in milliseconds, as one string: it changes when a sync point moves the notes. A guitar
 * split reads the guitar parts' notes, so a different key after the split means the guitar tracks are stale.
 *
 * @param {{ data?: number[] }[]} beats projectStore `_beats`
 */
export function beatsKey(beats) {
  return (beats || []).map((bar) => Math.round(Number(bar?.data?.[0]) * 1000) || 0).join(",");
}

/**
 * What the steps read, taken from the project store (passed in, so this file stays pure).
 *
 * @param {object} store projectStore
 */
export function readChecklistSnapshot(store) {
  const meta = store.getMetaSnapshot();
  const lights = meta.lights || {};
  const audioCount = store.getAudioCount();
  const source = store.getSplitSource();
  return {
    kind: store.getSongKind(),
    title: String(meta.title || "").trim(),
    artist: String(meta.artist || "").trim(),
    audioCount,
    parts: store.getInstruments().map((instrument, index) => ({
      index,
      name: instrument.name,
      type: instrument.type,
      reviewed: Boolean(instrument.reviewed),
      // Tracks picked in the parts' dialog, or a part that already plays over a track (a split, an older song).
      linked: Boolean(instrument.audioLinked) || (instrument.audioIds || []).length > 0,
    })),
    syncPointCount: (store.getMultiSyncPoints() || []).length,
    hasCover: Boolean(store.getCoverImage()),
    hasPreview: Boolean(store.getPreviewAudio()),
    lyricsCount: store.getLyricsTracks().length,
    lightCues: Object.values(lights).reduce((sum, track) => sum + (track?.color_timeline?.length || 0), 0),
    // Only a guitar split reads the notes; the six stems do not depend on them.
    splitAgain: Boolean(source?.splitGuitars) && audioCount > 1 && source.beatsKey !== beatsKey(store.getBeats()),
  };
}

/**
 * @param {ReturnType<typeof readChecklistSnapshot>} snapshot
 * @returns {{ id: string, done: boolean, optional?: boolean, again?: boolean }[]}
 */
export function songChecklistSteps(snapshot) {
  const s = snapshot;
  const kind = effectiveSongKind(s.kind, s.audioCount);
  const parts = s.parts || [];
  const steps = [
    { id: "info", done: Boolean(s.title && s.artist) },
    { id: "audio", done: s.audioCount > 0 },
    { id: "parts", done: parts.length > 0 },
    // The part dialog no longer opens after an import (owner 2026-11-09): looking at each part is optional.
    { id: "checkParts", optional: true, done: parts.length > 0 && parts.every((part) => part.reviewed) },
  ];
  if (kind === "stems") {
    steps.push({ id: "link", done: parts.length > 0 && parts.every((part) => part.linked) });
  }
  // Done at the first sync point (owner 2026-11-09).
  steps.push({ id: "sync", done: s.syncPointCount > 0 });
  if (kind === "split") {
    // After the notes and the sync: a guitar split tells the guitars apart by their notes in audio time.
    steps.push({ id: "split", done: s.audioCount > 1, again: Boolean(s.splitAgain) });
  }
  steps.push(
    // The preview is cut at save when none was picked (src/services/PreviewService.js).
    { id: "cover", optional: true, done: Boolean(s.hasCover && s.hasPreview) },
    { id: "lyrics", optional: true, done: s.lyricsCount > 0 },
    { id: "lights", optional: true, done: s.lightCues > 3 },
  );
  return steps;
}

/** Required steps not done yet (the question before saving a draft). */
export function missingRequiredSteps(steps) {
  return steps.filter((step) => !step.optional && !step.done);
}
