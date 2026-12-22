/**
 * The song checklist's steps, in the order the work depends on (game ADR 0084, docs/flows/new-song.md):
 * title and artist -> audio -> [one file to split: the split] -> notes -> [check the parts] -> [separate tracks:
 * which part plays over which track] -> notes on the beat -> [two guitar parts over one Guitar track: a track
 * each] -> cover and preview -> lyrics -> lights.
 *
 * Pure (relative imports only): SongChecklist.vue shows the steps, App.vue asks before saving a song with
 * required steps left, tests/song-checklist.js checks the rules.
 */

import { INSTRUMENT_TYPE } from "../constants/instrumentTypes.js";
import { MAX_GAME_AUDIO_TRACKS } from "../constants/stemAudio.js";
import { countLightBlocks } from "../utils/lights.js";
import { trackRole } from "../utils/partTracks.js";
import { countUntimedLines } from "./LyricsService.js";

/** What audio a song is made from (New song's first question). */
export const SONG_KINDS = Object.freeze(["stems", "split", "single"]);

/**
 * The song's kind; a song without one (saved by an older version, or from an import that did not say):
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
 * The guitar parts of a split song. The stem model hears one guitar: two or more guitar parts share the Guitar track
 * until they are split by their notes, which works once the notes are in time.
 *
 * @param {object[]} instruments
 * @param {{ description?: string }[]} audios
 * @returns {{ shared: boolean, track: number, parts: number[] }|null} shared: every guitar part plays over one Guitar
 *   track (`track`) that can still be split; null: nothing to split (fewer than two parts, no guitar track, no room)
 */
export function songGuitars(instruments, audios) {
  const parts = (instruments || [])
    .map((instrument, index) => ({ index, instrument }))
    .filter(({ instrument }) => instrument?.type === INSTRUMENT_TYPE.GUITAR && instrument.notes?.length);
  if (parts.length < 2 || !parts.every(({ instrument }) => instrument.audioIds?.length)) return null;
  const indexes = parts.map(({ index }) => index);
  const tracks = new Set(parts.map(({ instrument }) => [...instrument.audioIds].sort((a, b) => a - b).join(",")));
  if (tracks.size > 1) return { shared: false, track: -1, parts: indexes };
  const [track, second] = parts[0].instrument.audioIds;
  if (second !== undefined || trackRole(audios?.[track]?.description) !== "guitar") return null;
  return audios.length < MAX_GAME_AUDIO_TRACKS ? { shared: true, track, parts: indexes } : null;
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
  const guitars = songGuitars(store.getInstruments(), store.getAudios());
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
    /** Lines nobody timed yet: the game does not show them. */
    untimedLyricLines: store.getLyricsTracks().reduce((sum, track) => sum + countUntimedLines(track), 0),
    lightBlocks: countLightBlocks(lights),
    /** null (nothing to split), "shared" (one Guitar track for all guitar parts) or "split". */
    guitars: guitars && (guitars.shared ? "shared" : "split"),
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
  ];
  // Right after the audio: the stems do not need the notes, and the notes are easier to sync to the drums alone.
  if (kind === "split") {
    steps.push({ id: "split", done: s.audioCount > 1, again: Boolean(s.splitAgain) });
  }
  steps.push(
    { id: "parts", done: parts.length > 0 },
    // The part dialog no longer opens after an import (owner 2026-11-09): looking at each part is optional.
    { id: "checkParts", optional: true, done: parts.length > 0 && parts.every((part) => part.reviewed) },
  );
  // A split song's parts find their tracks by themselves (App.linkNewParts); the step comes only for one that did not.
  const linked = parts.every((part) => part.linked);
  if (kind === "stems" || (kind === "split" && s.audioCount > 1 && !linked)) {
    steps.push({ id: "link", done: parts.length > 0 && linked });
  }
  // Done at the first sync point (owner 2026-11-09).
  steps.push({ id: "sync", done: s.syncPointCount > 0 });
  if (kind === "split" && s.audioCount > 1 && s.guitars) {
    // After the notes and the sync: a guitar split tells the guitars apart by their notes in audio time.
    steps.push({ id: "guitars", optional: true, done: s.guitars === "split" });
  }
  steps.push(
    // The preview is cut at save when none was picked (src/services/PreviewService.js).
    { id: "cover", optional: true, done: Boolean(s.hasCover && s.hasPreview) },
    { id: "lyrics", optional: true, done: s.lyricsCount > 0 && !s.untimedLyricLines },
    { id: "lights", optional: true, done: s.lightBlocks > 3 },
  );
  return steps;
}

/** Required steps not done yet (the question before saving a draft). */
export function missingRequiredSteps(steps) {
  return steps.filter((step) => !step.optional && !step.done);
}
