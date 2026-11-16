/**
 * A part's preset switches as blocks (docs/flows/preset-lanes.md): the song stores `presets[].timestamps` (each a
 * switch to that preset, docs/formats/preset-chain.md); the lane shows the time from one switch to the next as a
 * block of the preset that plays. Blocks touch: block i ends where block i+1 starts, the last one runs to the end of
 * the song (`end: null`). No imports, so Node tests load it as is.
 */

/** Block colours by preset index (lane and panel), so neighbours tell apart. */
export const PRESET_COLORS = Object.freeze(["#F6C68D", "#10A5B5", "#CF0031", "#8F5BD6", "#5FBF5A", "#FD6F00", "#E05FA0", "#4D7FE0"]);

/** Shortest block the lane makes, seconds. */
export const MIN_PRESET_BLOCK = 0.05;

/** Two switches closer than this are one; the later preset in the list wins. */
const SAME_SWITCH_SECONDS = 0.001;

/**
 * The blocks of `presets`. A part with presets and no switch at all plays its first preset from 0 (the game's rule),
 * so that is one block.
 * @returns {Array<{ start: number, end: number|null, preset: number }>}
 */
export function presetBlocks(presets) {
  const list = Array.isArray(presets) ? presets : [];
  const switches = [];
  list.forEach((preset, index) => {
    (preset?.timestamps || []).forEach((value) => {
      const time = Number(value);
      if (Number.isFinite(time)) switches.push({ time: Math.max(0, time), preset: index });
    });
  });
  if (!switches.length) return list.length ? [{ start: 0, end: null, preset: 0 }] : [];
  switches.sort((a, b) => a.time - b.time || a.preset - b.preset);
  const unique = [];
  switches.forEach((item) => {
    const last = unique[unique.length - 1];
    if (last && item.time - last.time < SAME_SWITCH_SECONDS) unique[unique.length - 1] = item;
    else unique.push(item);
  });
  return unique.map((item, index) => ({
    start: item.time,
    end: index + 1 < unique.length ? unique[index + 1].time : null,
    preset: item.preset,
  }));
}

/** `presets` with the switches of `blocks` (each block's start is a switch to its preset). New presets. */
export function presetsFromBlocks(presets, blocks) {
  return (Array.isArray(presets) ? presets : []).map((preset, index) => ({
    ...preset,
    timestamps: blocks.filter((block) => block.preset === index).map((block) => Number(block.start.toFixed(3))),
  }));
}

/** Index of the block that holds `time`, -1 before the first switch. */
export function findPresetBlock(blocks, time) {
  let found = -1;
  for (let i = 0; i < blocks.length && blocks[i].start <= time; i++) found = i;
  return found;
}

/** The ends again from the starts (block i ends where i+1 starts). */
function relink(blocks) {
  return blocks.map((block, index) => ({ ...block, end: index + 1 < blocks.length ? blocks[index + 1].start : null }));
}

/** Splits the block under `time` there; both halves play its preset. Returns { blocks, index } (the right half) or null. */
export function splitPresetBlock(blocks, time, songEnd = Infinity) {
  const index = findPresetBlock(blocks, time);
  if (index < 0) return null;
  const block = blocks[index];
  const end = block.end == null ? songEnd : block.end;
  if (time - block.start < MIN_PRESET_BLOCK || end - time < MIN_PRESET_BLOCK) return null;
  const out = [...blocks];
  out.splice(index + 1, 0, { start: time, end: block.end, preset: block.preset });
  return { blocks: relink(out), index: index + 1 };
}

/** The switch that starts block `index` moved to `time`, kept between its neighbours. */
export function movePresetSwitch(blocks, index, time, songEnd = Infinity) {
  const previous = blocks[index - 1];
  const next = blocks[index + 1];
  const low = previous ? previous.start + MIN_PRESET_BLOCK : 0;
  const high = (next ? next.start : songEnd) - MIN_PRESET_BLOCK;
  const out = [...blocks];
  out[index] = { ...blocks[index], start: Math.max(low, Math.min(Math.max(0, time), high)) };
  return relink(out);
}

/**
 * Block `index` goes: the block before it plays on over its time (the first one: the next block starts where it
 * did). The last block left stays.
 */
export function removePresetBlocks(blocks, indices) {
  const gone = new Set(indices);
  if (gone.size >= blocks.length) gone.delete(0);
  const out = [];
  blocks.forEach((block, index) => {
    if (!gone.has(index)) out.push({ ...block });
  });
  if (out.length && blocks.length && out[0].start > blocks[0].start) out[0].start = blocks[0].start;
  return relink(out);
}

/** The picked blocks play preset `preset`. */
export function setPresetOfBlocks(blocks, indices, preset) {
  const picked = new Set(indices);
  return blocks.map((block, index) => (picked.has(index) ? { ...block, preset } : block));
}

/**
 * A switch at every section start (`songSections`) with the preset that plays there, so each section is its own
 * block. A section in the gap before the first switch takes the first block's preset.
 */
export function presetBlocksAtSections(blocks, sections) {
  if (!blocks.length || !Array.isArray(sections)) return blocks;
  let out = blocks.map((block) => ({ ...block }));
  sections.forEach((section) => {
    const time = section.start;
    if (out.some((block) => Math.abs(block.start - time) < MIN_PRESET_BLOCK)) return;
    const index = findPresetBlock(out, time);
    const preset = index >= 0 ? out[index].preset : out[0].preset;
    out = [...out, { start: time, end: null, preset }].sort((a, b) => a.start - b.start);
  });
  return relink(out);
}
