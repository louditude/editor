/**
 * Stage lights of a song (`manifestMeta.lights`, docs/formats/lighting.md): three channels of blocks, and the maths
 * the LIGHTS lanes draw with. The game evaluates the same blocks (game repo: UEffectsSubsystem::EvalFinalChannelColor,
 * tests Louditude.Lighting.Blocks.*): change both together. No imports, so Node tests load it as is.
 */

export const LIGHT_CHANNELS = Object.freeze(["primary", "secondary", "accent"]);

export const DEFAULT_LIGHT_BRIGHTNESS = 0.75;

/** Modulation sources a block can use. The game also reads them by these names. */
export const LIGHT_SOURCES = Object.freeze(["constant", "puls", "puls_bpm", "audio_channel", "disabled"]);

/** `puls` period per `source_param` 0..6, seconds (game: PulsFullCycleSeconds). */
export const PULS_PERIODS = Object.freeze([12, 8, 4.4, 2.6, 2.0, 1.0, 0.34]);

/** `puls_bpm` attack at each beat, seconds (game: PulsBpmBeatAttackSeconds). */
const BEAT_ATTACK_SECONDS = 0.06;

/** Two blocks closer than this touch: the second fades from the first (game: LightBlockTouchSeconds). */
export const LIGHT_BLOCK_TOUCH_SECONDS = 0.001;

/** Longest fade the editor offers, seconds. */
export const MAX_LIGHT_FADE = 8;

/** A new song's colours with no cover to take them from (primary, secondary, accent, then spares). */
export const DEFAULT_LIGHT_PALETTE = Object.freeze(["#F6C68D", "#FFFFFF", "#CF0031", "#820082", "#10A5B5", "#FD6F00"]);

const MAX_PALETTE = 8;

/** `#RRGGBB` (upper case) from a hex string, or `fallback`. */
export function sanitizeHex(value, fallback = "#FFFFFF") {
  const text = typeof value === "string" ? value.trim() : "";
  const match = /^#?([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$/.exec(text);
  return match ? `#${match[1].toUpperCase()}` : fallback;
}

function clamp01(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

/** A block: from `start` to `end` (null = to the end of the song) the channel shows `color`, modulated by `source`. */
export function createLightBlock(fields = {}) {
  return {
    start: Math.max(0, Number(fields.start) || 0),
    end: fields.end == null || !Number.isFinite(Number(fields.end)) ? null : Number(fields.end),
    color: sanitizeHex(fields.color),
    source: LIGHT_SOURCES.includes(fields.source) ? fields.source : "constant",
    source_param: fields.source_param == null || fields.source_param === "" ? "0" : String(fields.source_param),
    brightness: clamp01(fields.brightness, DEFAULT_LIGHT_BRIGHTNESS),
    fade: Math.max(0, Number(fields.fade) || 0),
  };
}

/** A new song's lights: one block per channel over the whole song, in the first three of `palette`. */
export function createDefaultLights(palette = DEFAULT_LIGHT_PALETTE) {
  const colors = normalizePalette(palette);
  return {
    primary: { blocks: [createLightBlock({ color: colors[0], source: "puls", source_param: "0" })] },
    secondary: { blocks: [createLightBlock({ color: colors[1] || colors[0], source: "puls", source_param: "3" })] },
    accent: { blocks: [createLightBlock({ color: colors[2] || colors[0], source: "puls_bpm", source_param: "3" })] },
  };
}

/** A list of colours cleaned: `#RRGGBB`, no repeats, at most 8; empty → the default colours. */
export function normalizePalette(list) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach((value) => {
    const hex = sanitizeHex(value, "");
    if (hex && !out.includes(hex) && out.length < MAX_PALETTE) out.push(hex);
  });
  return out.length ? out : [...DEFAULT_LIGHT_PALETTE];
}

/**
 * A channel's blocks sorted by start; a block ends at the next one's start at the latest, an empty one is dropped,
 * a fade is no longer than its block (the game parses them the same way).
 */
export function normalizeLightBlocks(list) {
  const blocks = (Array.isArray(list) ? list : [])
    .filter((item) => item && typeof item === "object" && Number.isFinite(Number(item.start)) && Number(item.start) >= 0)
    .map((item) => createLightBlock(item))
    .sort((a, b) => a.start - b.start);
  blocks.forEach((block, index) => {
    const next = blocks[index + 1];
    if (next && (block.end == null || block.end > next.start)) block.end = next.start;
  });
  const kept = blocks.filter((block) => block.end == null || block.end > block.start);
  kept.forEach((block) => {
    if (block.end != null) block.fade = Math.min(block.fade, block.end - block.start);
    block.fade = Math.round(block.fade * 1000) / 1000;
  });
  return kept;
}

/**
 * Any `lights` value → the saved shape. A channel without `blocks` (or the old cue format) gets the default.
 * The song's colours are not stored: they are the blocks' colours (`usedLightColors`).
 */
export function normalizeLights(value) {
  const defaults = createDefaultLights();
  const out = {};
  LIGHT_CHANNELS.forEach((channel) => {
    const blocks = value?.[channel]?.blocks;
    out[channel] = Array.isArray(blocks) ? { blocks: normalizeLightBlocks(blocks) } : defaults[channel];
  });
  return out;
}

/** End of a block in seconds (`songEnd` for an open one). */
export function blockEnd(block, songEnd = Infinity) {
  return block.end == null ? songEnd : block.end;
}

/** Index of the block that holds `time` (start <= time < end), -1 in a gap. */
export function findLightBlock(blocks, time) {
  let found = -1;
  for (let i = 0; i < blocks.length && blocks[i].start <= time; i++) found = i;
  return found >= 0 && time < blockEnd(blocks[found]) ? found : -1;
}

/** How far block `index` has faded in at `time` (0..1) and the block it fades from (-1 = from dark). */
export function lightBlockFadeIn(blocks, index, time) {
  const block = blocks[index];
  if (!block || !(block.fade > 0)) return { amount: 1, from: -1 };
  const amount = Math.min(1, Math.max(0, (time - block.start) / block.fade));
  const previous = blocks[index - 1];
  const touches = previous && blockEnd(previous) >= block.start - LIGHT_BLOCK_TOUCH_SECONDS;
  return { amount, from: amount < 1 && touches ? index - 1 : -1 };
}

/**
 * The beat grid for `puls_bpm`: `_beats` (one `{ data: [...] }` per bar, data[0] the downbeat) as a flat list of
 * `{ time, inBar (1-based), downbeat }`.
 */
export function flattenBeats(bars) {
  const beats = [];
  (Array.isArray(bars) ? bars : []).forEach((bar) => {
    (Array.isArray(bar?.data) ? bar.data : []).forEach((time, index) => {
      const t = Number(time);
      if (Number.isFinite(t)) beats.push({ time: t, inBar: index + 1, downbeat: index === 0 });
    });
  });
  return beats;
}

/** Beats per minute over the grid (120 without one), for `puls_bpm` with fewer than two beats. */
function gridBpm(beats) {
  if (beats.length < 2) return 120;
  const span = beats[beats.length - 1].time - beats[0].time;
  return span > 0 ? (60 * (beats.length - 1)) / span : 120;
}

function pulsBpm(param, time, beats) {
  const gate = Math.min(3, Math.max(0, Number.parseInt(param, 10) || 0));
  if (beats.length < 2) {
    const period = Math.max(60 / gridBpm(beats), 0.02);
    const phase = (Math.max(time, 0) % period) / period;
    return (1 - phase) * Math.min(1, (phase * period) / BEAT_ATTACK_SECONDS);
  }
  if (time < beats[0].time) return 0;
  let index = beats.length - 2;
  let ramp = 1;
  if (time < beats[beats.length - 1].time) {
    // The last beat at or before `time` (the lanes ask for every pixel)
    let lo = 0;
    let hi = beats.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (beats[mid].time <= time) lo = mid;
      else hi = mid;
    }
    const span = beats[lo + 1].time - beats[lo].time;
    ramp = span > 0 ? (time - beats[lo].time) / span : 0;
    index = lo;
  }
  const beat = beats[index];
  const open = gate === 3 ? beat.downbeat : gate === 1 ? beat.inBar % 2 === 1 : gate === 2 ? beat.inBar % 2 === 0 : true;
  if (!open) return 0;
  const attack = Math.min(1, Math.max(0, time - beat.time) / BEAT_ATTACK_SECONDS);
  return Math.min(1, Math.max(0, 1 - ramp)) * attack;
}

/**
 * The block's source at `time`, 0..1. `audio_channel` follows a track's level in the game; here it is drawn at
 * full (the editor has no level per track while it draws).
 */
export function blockModulation(block, time, beats = []) {
  switch (block.source) {
    case "disabled":
      return 0;
    case "puls": {
      const period = PULS_PERIODS[Math.min(6, Math.max(0, Number.parseInt(block.source_param, 10) || 0))];
      return 0.5 + 0.5 * Math.sin((2 * Math.PI * time) / period);
    }
    case "puls_bpm":
      return pulsBpm(block.source_param, time, beats);
    default:
      return 1;
  }
}

/** `#RRGGBB` → linear RGB 0..1. */
export function hexToLinear(hex) {
  const value = sanitizeHex(hex);
  const channel = (offset) => {
    const c = Number.parseInt(value.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [channel(1), channel(3), channel(5)];
}

/** Linear RGB 0..1 → sRGB 0..255. */
export function linearToSrgb255(rgb) {
  return rgb.map((c) => {
    const v = Math.min(1, Math.max(0, c));
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(s * 255);
  });
}

/** The colour as a hue: scaled so its brightest channel is 1 (the game lights a dark pick at full). */
export function lightHue(hex) {
  const rgb = hexToLinear(hex);
  const peak = Math.max(...rgb);
  return peak > 1e-6 ? rgb.map((c) => c / peak) : [0, 0, 0];
}

function blockColor(block, time, beats) {
  const level = blockModulation(block, time, beats) * block.brightness;
  if (!(level > 0)) return [0, 0, 0];
  return lightHue(block.color).map((c) => Math.min(1, c * level));
}

/** A channel's light at `time` as linear RGB 0..1 (as the game sends it to the lamps). */
export function evalLightTrack(blocks, time, beats = []) {
  if (!(time >= 0)) return [0, 0, 0];
  const index = findLightBlock(blocks, time);
  if (index < 0) return [0, 0, 0];
  const to = blockColor(blocks[index], time, beats);
  const { amount, from } = lightBlockFadeIn(blocks, index, time);
  if (amount >= 1) return to;
  const before = from >= 0 ? blockColor(blocks[from], time, beats) : [0, 0, 0];
  return before.map((c, i) => c + (to[i] - c) * amount);
}

/**
 * Lights after the song is cut at `end`: blocks that start at or after it go, the rest end there at the latest.
 * @returns {{ lights: object, blocks: number }} `blocks` = how many went
 */
export function trimLightBlocks(lights, end, startsAfter = (time, cut) => time >= cut - LIGHT_BLOCK_TOUCH_SECONDS) {
  let removed = 0;
  const result = { ...(lights || {}) };
  LIGHT_CHANNELS.forEach((channel) => {
    const blocks = result[channel]?.blocks;
    if (!Array.isArray(blocks)) return;
    const kept = blocks
      .filter((block) => !startsAfter(Number(block?.start), end))
      .map((block) => {
        if (block.end == null || !(block.end > end)) return block;
        const out = { ...block, end };
        if (out.fade != null) out.fade = Math.min(Number(out.fade) || 0, Math.max(0, end - out.start));
        return out;
      });
    removed += blocks.length - kept.length;
    result[channel] = { ...result[channel], blocks: kept };
  });
  return { lights: result, blocks: removed };
}

/**
 * Moves the `audio_channel` blocks to new track indices: `map(oldIndex) -> number[]` (the first new index, else
 * track 0). In place.
 */
export function remapLightAudioIds(lights, map) {
  LIGHT_CHANNELS.forEach((channel) => {
    (lights?.[channel]?.blocks || []).forEach((block) => {
      if (block?.source !== "audio_channel") return;
      const id = Number(block.source_param);
      if (!Number.isInteger(id)) return;
      const next = map(id) || [];
      block.source_param = String(next.length ? next[0] : 0);
    });
  });
}

/** Number of blocks over all channels. */
export function countLightBlocks(lights) {
  return LIGHT_CHANNELS.reduce((sum, channel) => sum + (lights?.[channel]?.blocks?.length || 0), 0);
}

/** The song's colours: every block colour once, channel by channel (primary first), in time order. */
export function usedLightColors(lights) {
  const out = [];
  LIGHT_CHANNELS.forEach((channel) => {
    (lights?.[channel]?.blocks || []).forEach((block) => {
      if (!out.includes(block.color)) out.push(block.color);
    });
  });
  return out;
}

/** Every block in colour `from` takes colour `to`. Returns new lights. */
export function replaceLightColor(lights, from, to) {
  const current = normalizeLights(lights);
  const color = sanitizeHex(to);
  const out = {};
  LIGHT_CHANNELS.forEach((channel) => {
    out[channel] = { blocks: current[channel].blocks.map((block) => (block.color === from ? { ...block, color } : block)) };
  });
  return out;
}

/**
 * New colours for the song (the cover's): the song's n-th colour (`usedLightColors`) becomes `palette[n]`; colours
 * past the end of `palette` stay. Returns new lights.
 */
export function recolorLights(lights, palette) {
  const current = normalizeLights(lights);
  const next = normalizePalette(palette);
  const slot = new Map(usedLightColors(current).map((hex, index) => [hex, index]));
  const out = {};
  LIGHT_CHANNELS.forEach((channel) => {
    out[channel] = {
      blocks: current[channel].blocks.map((block) => {
        const index = slot.get(block.color);
        return index != null && index < next.length ? { ...block, color: next[index] } : block;
      }),
    };
  });
  return out;
}

/** Shortest block the lanes make, seconds. */
export const MIN_LIGHT_BLOCK = 0.05;

/** The gap (no block) around `time`: { from, to } (to = Infinity after the last block), or null inside a block. */
export function lightGapAround(blocks, time) {
  if (findLightBlock(blocks, time) >= 0) return null;
  let from = 0;
  let to = Infinity;
  blocks.forEach((block) => {
    const end = blockEnd(block);
    if (end <= time + 1e-9) from = Math.max(from, end);
    if (block.start > time) to = Math.min(to, block.start);
  });
  return { from, to };
}

/** Splits the block under `time` in two there. Returns { blocks, index } (index = the right half), or null. */
export function splitLightBlock(blocks, time) {
  const index = findLightBlock(blocks, time);
  if (index < 0) return null;
  const block = blocks[index];
  if (time - block.start < MIN_LIGHT_BLOCK || blockEnd(block) - time < MIN_LIGHT_BLOCK) return null;
  const left = { ...block, end: time, fade: Math.min(block.fade, time - block.start) };
  const right = { ...block, start: time, fade: 0 };
  const out = [...blocks];
  out.splice(index, 1, left, right);
  return { blocks: out, index: index + 1 };
}

/** Block `index` moved to start at `start`, kept between its neighbours (an open block keeps no end). */
export function moveLightBlock(blocks, index, start) {
  const block = blocks[index];
  const previousEnd = index > 0 ? blockEnd(blocks[index - 1]) : 0;
  const next = blocks[index + 1];
  const length = block.end == null ? 0 : block.end - block.start;
  const latest = next ? next.start - Math.max(length, MIN_LIGHT_BLOCK) : Infinity;
  const clamped = Math.max(previousEnd, Math.min(start, latest));
  const out = [...blocks];
  out[index] = { ...block, start: clamped, end: block.end == null ? null : clamped + length };
  return out;
}

/** Block `index` with its `edge` ("start" | "end") at `time`, kept between its neighbours and MIN_LIGHT_BLOCK long. */
export function resizeLightBlock(blocks, index, edge, time) {
  const block = blocks[index];
  const out = [...blocks];
  if (edge === "start") {
    const previousEnd = index > 0 ? blockEnd(blocks[index - 1]) : 0;
    const start = Math.max(previousEnd, Math.min(time, blockEnd(block) - MIN_LIGHT_BLOCK));
    out[index] = { ...block, start, fade: block.end == null ? block.fade : Math.min(block.fade, block.end - start) };
  } else {
    const next = blocks[index + 1];
    const end = Math.max(block.start + MIN_LIGHT_BLOCK, Math.min(time, next ? next.start : Infinity));
    out[index] = { ...block, end, fade: Math.min(block.fade, end - block.start) };
  }
  return out;
}

/**
 * A new block from `a` to `b` (either order) inside the gap at `a`, with the settings of `template` (the block
 * before, or the default). Returns { blocks, index } or null when it would be shorter than MIN_LIGHT_BLOCK.
 */
export function addLightBlock(blocks, a, b, template = {}) {
  const gap = lightGapAround(blocks, a);
  if (!gap) return null;
  const start = Math.max(gap.from, Math.min(a, b));
  const end = Math.min(gap.to, Math.max(a, b));
  if (end - start < MIN_LIGHT_BLOCK) return null;
  const block = createLightBlock({ ...template, start, end, fade: 0 });
  const out = [...blocks, block].sort((x, y) => x.start - y.start);
  return { blocks: out, index: out.indexOf(block) };
}

/** True when block `index` ends where the next one starts. */
export function lightBlocksTouch(blocks, index) {
  const next = blocks[index + 1];
  return Boolean(next) && blocks[index].end != null && Math.abs(blocks[index].end - next.start) <= LIGHT_BLOCK_TOUCH_SECONDS;
}

/** The boundary between block `index` and the next (touching) one moved to `time`: one ends, the other starts there. */
export function moveLightBoundary(blocks, index, time) {
  const left = blocks[index];
  const right = blocks[index + 1];
  const at = Math.max(left.start + MIN_LIGHT_BLOCK, Math.min(time, blockEnd(right) - MIN_LIGHT_BLOCK));
  const out = [...blocks];
  out[index] = { ...left, end: at, fade: Math.min(left.fade, at - left.start) };
  out[index + 1] = { ...right, start: at, fade: right.end == null ? right.fade : Math.min(right.fade, right.end - at) };
  return out;
}

/**
 * Lights cut at the song's sections (`songSections`, src/utils/songSections.js): every channel gets one block per
 * section with the light it has there now (colour, source, brightness; the first block when the section starts in a
 * gap, else the channel's default), cuts between them. In a chorus primary and secondary swap colours (owner,
 * 2026-11-14), the colours of the last section before it that is not a chorus, so running it twice gives the same.
 * Returns new lights; the same lights when there are no sections.
 * @param {object} lights
 * @param {Array<{ start: number, end: number|null, chorus: boolean }>} sections
 */
export function lightsFromSections(lights, sections) {
  const current = normalizeLights(lights);
  if (!Array.isArray(sections) || !sections.length) return current;
  const defaults = createDefaultLights();
  const templateAt = (channel, time) => {
    const blocks = current[channel].blocks;
    const index = findLightBlock(blocks, time + 1e-6);
    if (index >= 0) return blocks[index];
    let before = null;
    blocks.forEach((block) => {
      if (block.start <= time) before = block;
    });
    return before || blocks[0] || defaults[channel].blocks[0];
  };
  const templates = sections.map((section) => {
    const out = {};
    LIGHT_CHANNELS.forEach((channel) => {
      out[channel] = templateAt(channel, section.start);
    });
    return out;
  });
  const firstPlain = templates.find((_, index) => !sections[index].chorus) || templates[0];
  const out = {};
  LIGHT_CHANNELS.forEach((channel) => {
    out[channel] = { blocks: [] };
  });
  let plain = firstPlain;
  sections.forEach((section, index) => {
    const template = templates[index];
    if (!section.chorus) plain = template;
    LIGHT_CHANNELS.forEach((channel) => {
      let color = template[channel].color;
      if (section.chorus && channel === "primary") color = plain.secondary.color;
      if (section.chorus && channel === "secondary") color = plain.primary.color;
      out[channel].blocks.push(createLightBlock({ ...template[channel], start: section.start, end: section.end, color, fade: 0 }));
    });
  });
  return normalizeLights(out);
}
