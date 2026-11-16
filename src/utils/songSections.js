/**
 * The song's sections (Intro, Verse, Chorus...) from the parts' section markers (`notes[].section`,
 * docs/formats/notes-json.md), and the time warp of a sync point applied to the timelines that follow the notes:
 * light blocks and preset switches (docs/flows/lighting-authoring.md, docs/flows/preset-lanes.md). No imports, so
 * Node tests load it as is.
 */

/** Section starts of different parts closer than this are one (the same bar of the score). */
const SAME_START_SECONDS = 0.1;

/** A chorus or a refrain, not a pre- / post-chorus (Songsterr marks "[P] Pre-Chorus" 8 bars before "[C] Chorus"). */
export function isChorusSection(name) {
  const text = String(name || "").toLowerCase();
  return /chorus|refrain/.test(text) && !/(pre|post)[\s-]?chorus/.test(text);
}

/**
 * Where one part's sections start: the score marks every group of a section's first bar (`section`), so a section
 * starts at a marked group whose group before is unmarked or marked with another name.
 */
function partSectionStarts(instrument) {
  const groups = (instrument?.notes || [])
    .map((group) => ({ time: Number(group?.time), name: typeof group?.section === "string" ? group.section.trim() : "" }))
    .filter((group) => Number.isFinite(group.time))
    .sort((a, b) => a.time - b.time);
  const starts = [];
  groups.forEach((group, index) => {
    if (group.name && (index === 0 || groups[index - 1].name !== group.name)) starts.push({ time: Math.max(0, group.time), name: group.name });
  });
  return starts;
}

/**
 * The song's sections from every part (a part marks only the sections it plays in: a lead guitar that comes in at the
 * chorus has no Intro), in time order; starts of different parts in the same bar are one. The first section starts
 * at 0, the last runs to the end (`end: null`).
 * @param {Array<{ notes?: Array<{ time: number, section?: string }> }>} instruments
 * @returns {Array<{ start: number, end: number|null, name: string, chorus: boolean }>}
 */
export function songSections(instruments) {
  const all = (Array.isArray(instruments) ? instruments : []).flatMap(partSectionStarts).sort((a, b) => a.time - b.time);
  const starts = [];
  all.forEach((start) => {
    const last = starts[starts.length - 1];
    if (!last || start.time - last.time > SAME_START_SECONDS) starts.push(start);
  });
  return starts.map((start, index) => ({
    start: index === 0 ? 0 : start.time,
    end: index + 1 < starts.length ? starts[index + 1].time : null,
    name: start.name,
    chorus: isChorusSection(start.name),
  }));
}

/**
 * Light blocks with every time through `move` (a sync-point move, `rescaleTime` of src/utils/timeScaling.js, or the
 * way back of `unsyncMap`): starts and ends follow the notes, an open end stays open, a fade stays inside its block.
 * New lights.
 */
export function mapLightTimes(lights, channels, move) {
  const out = { ...(lights || {}) };
  channels.forEach((channel) => {
    const blocks = out[channel]?.blocks;
    if (!Array.isArray(blocks)) return;
    out[channel] = {
      blocks: blocks.map((block) => {
        const start = Math.max(0, move(block.start));
        const end = block.end == null ? null : Math.max(0, move(block.end));
        return { ...block, start, end, fade: end == null ? block.fade : Math.min(block.fade, Math.max(0, end - start)) };
      }),
    };
  });
  return out;
}

/** Preset switch times through `move` (as `mapLightTimes`). New presets. */
export function mapPresetTimes(presets, move) {
  return (Array.isArray(presets) ? presets : []).map((preset) => ({
    ...preset,
    timestamps: (preset.timestamps || []).map((time) => Number(Math.max(0, move(Number(time))).toFixed(3))),
  }));
}

/**
 * The way back when the sync points are cleared and the notes return to their import times: a time on the synced
 * notes -> the same place on the unsynced ones, piecewise linear over the part's groups (`time` -> `originalTime`),
 * before the first and after the last group by their shift. Null when no part has notes.
 * @param {Array<{ notes?: Array<{ time: number, originalTime: number }> }>} instruments
 * @returns {((time: number) => number) | null}
 */
export function unsyncMap(instruments) {
  let pairs = [];
  (Array.isArray(instruments) ? instruments : []).forEach((instrument) => {
    const list = (instrument?.notes || [])
      .map((group) => [Number(group?.time), Number(group?.originalTime)])
      .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b))
      .sort((x, y) => x[0] - y[0]);
    if (list.length > pairs.length) pairs = list;
  });
  if (!pairs.length) return null;
  return (time) => {
    if (time <= pairs[0][0]) return Math.max(0, time + pairs[0][1] - pairs[0][0]);
    const last = pairs[pairs.length - 1];
    if (time >= last[0]) return Math.max(0, time + last[1] - last[0]);
    let lo = 0;
    let hi = pairs.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pairs[mid][0] <= time) lo = mid;
      else hi = mid;
    }
    const [a0, b0] = pairs[lo];
    const [a1, b1] = pairs[hi];
    return a1 - a0 > 1e-9 ? b0 + ((time - a0) / (a1 - a0)) * (b1 - b0) : b0;
  };
}
