/** A Standard MIDI File as named tracks of notes and texts, and the tempo map. Ticks are 480 to a quarter note. */
import { QUARTER } from "./notation.mjs";

const failure = (code) => Object.assign(new Error(code), { code });

/**
 * @param {Uint8Array} bytes
 * @returns {{ tracks: Map<string, { notes: Array<{ tick: number, end: number, key: number, velocity: number, channel: number }>, texts: Array<{ tick: number, text: string, lyric: boolean }> }>,
 *   tempos: Array<{ tick: number, seconds: number, quarter: number }>, meters: Array<{ tick: number, num: number, den: number }>, end: number }}
 */
export function readMidi(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 14 || view.getUint32(0) !== 0x4d546864) throw failure("noNotes");
  const division = view.getUint16(12);
  if (!division || division & 0x8000) throw failure("noNotes");
  const scale = QUARTER / division;
  const tracks = new Map();
  const tempos = [];
  const meters = [];
  let end = 0;
  let at = 8 + view.getUint32(4);

  while (at + 8 <= bytes.length) {
    const isTrack = view.getUint32(at) === 0x4d54726b;
    const stop = Math.min(bytes.length, at + 8 + view.getUint32(at + 4));
    at += 8;
    if (!isTrack) {
      at = stop;
      continue;
    }
    const track = { notes: [], texts: [] };
    const sounding = new Map();
    let name = "";
    let ticks = 0;
    let status = 0;
    const number = () => {
      let value = 0;
      for (let count = 0; count < 4 && at < stop; count += 1) {
        const byte = bytes[at++];
        value = value * 128 + (byte & 0x7f);
        if (!(byte & 0x80)) break;
      }
      return value;
    };
    while (at < stop) {
      ticks += number();
      const tick = Math.round(ticks * scale);
      // Some charts go on with the running status after a text: it is kept.
      const event = bytes[at] & 0x80 ? bytes[at++] : status;
      if (event === 0xff) {
        const type = bytes[at++];
        const length = number();
        const data = bytes.subarray(at, Math.min(stop, at + length));
        at += length;
        if (type === 0x2f) break;
        if (type === 0x51 && data.length >= 3) tempos.push({ tick, quarter: ((data[0] << 16) | (data[1] << 8) | data[2]) / 1e6 });
        else if (type === 0x58 && data.length >= 2 && data[0]) meters.push({ tick, num: data[0], den: 2 ** data[1] });
        else if (type >= 1 && type <= 7) {
          const text = decodeText(data);
          if (type === 3 && !name) name = text.trim();
          else track.texts.push({ tick, text, lyric: type === 5 });
        }
      } else if (event === 0xf0 || event === 0xf7) at += number();
      else if (event >= 0x80) {
        status = event;
        const kind = event & 0xf0;
        const key = bytes[at++];
        const velocity = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[at++];
        if (kind !== 0x80 && kind !== 0x90) continue;
        const id = (event & 0x0f) * 128 + key;
        const open = sounding.get(id);
        if (open) {
          open.end = Math.max(tick, open.tick + 1);
          sounding.delete(id);
        }
        if (kind === 0x90 && velocity) {
          const note = { tick, end: tick + 1, key, velocity, channel: event & 0x0f };
          track.notes.push(note);
          sounding.set(id, note);
        }
        end = Math.max(end, tick);
      } else throw failure("noNotes");
    }
    if (name && !tracks.has(name)) tracks.set(name, track);
    at = stop;
  }

  tempos.sort((a, b) => a.tick - b.tick);
  if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, quarter: 0.5 });
  let seconds = 0;
  tempos.forEach((tempo, index) => {
    if (index) seconds += ((tempo.tick - tempos[index - 1].tick) / QUARTER) * tempos[index - 1].quarter;
    tempo.seconds = seconds;
  });
  meters.sort((a, b) => a.tick - b.tick);
  if (!meters.length || meters[0].tick > 0) meters.unshift({ tick: 0, num: 4, den: 4 });
  return { tracks, tempos, meters, end };
}

function decodeText(data) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("windows-1252").decode(data);
  }
}

/** Tick -> seconds of the recording: the chart is written on it. */
export function clockOf({ tempos }) {
  return (tick) => {
    let low = 0;
    let high = tempos.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (tempos[middle].tick <= tick) low = middle;
      else high = middle - 1;
    }
    return tempos[low].seconds + ((tick - tempos[low].tick) / QUARTER) * tempos[low].quarter;
  };
}

/** The bars up to `end`: { start, length, num, den, tempos } for writeScore(). A change of meter starts a bar. */
export function barsOf({ meters, tempos }, end) {
  const bars = [];
  const bpm = ({ quarter }) => 60 / quarter;
  let start = 0;
  let index = 0;
  while (start < end || !bars.length) {
    while (index + 1 < meters.length && meters[index + 1].tick <= start) index += 1;
    const { num, den } = meters[index];
    const length = (num * QUARTER * 4) / den;
    const changes = tempos.filter(({ tick }) => tick > start && tick < start + length);
    bars.push({
      start, length, num, den,
      tempos: [{ at: 0, bpm: bpm(tempos.findLast(({ tick }) => tick <= start)) }, ...changes.map((tempo) => ({ at: (tempo.tick - start) / length, bpm: bpm(tempo) }))],
    });
    start += length;
  }
  return bars;
}
