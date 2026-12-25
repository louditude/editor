/* global louditude, TEXTS */
/**
 * MIDI Import: reads a Standard MIDI File and hands its tracks to the editor as a song draft.
 *
 * Piano and drum tracks go through directly (notes as MIDI keys). Guitar and bass tracks run through a
 * string/fret assignment. The player picks the type and tuning of each track in a dialog.
 *
 * Audio: the importer renders a simple synth or the player provides their own file.
 */
import { barsOf, clockOf, readMidi } from "../shared/midi.js";
import { writeScore } from "../shared/notation.js";
import { assignStrings, suggestTuning, TUNINGS } from "./strings.js";

const DRUM_CHANNEL = 9;

/** Guess a part type from MIDI channel, track name and program change. */
function guessType(track, name) {
  if (track.notes.some((n) => n.channel === DRUM_CHANNEL)) return "drums";
  const lower = name.toLowerCase();
  if (lower.includes("drum") || lower.includes("perc")) return "drums";
  if (lower.includes("bass")) return "bass";
  if (lower.includes("guitar") || lower.includes("gtr")) return "guitar";
  if (lower.includes("piano") || lower.includes("key") || lower.includes("organ") || lower.includes("synth")) return "piano";
  return "piano";
}

function endOf(chart) {
  let end = chart.end;
  for (const [, track] of chart.tracks) {
    for (const note of track.notes) if (note.end > end) end = note.end;
  }
  return end;
}

/** A soft bell per note — same approach as the ABC example. */
function renderSynth(allNotes, seconds, rate = 44100) {
  const samples = new Float32Array(Math.ceil((seconds + 1.5) * rate));
  for (const { time, duration, midi } of allNotes) {
    const first = Math.round(time * rate);
    const length = Math.min(samples.length - first, Math.round((duration + 0.6) * rate));
    if (length <= 0) continue;
    const turn = (2 * Math.PI * 440 * 2 ** ((midi - 69) / 12)) / rate;
    for (let i = 0; i < length; i++) {
      const level = Math.min(1, i / 200) * Math.exp((-3 * i) / length) * Math.min(1, (length - i) / 400);
      samples[first + i] += level * (0.15 * Math.sin(turn * i) + 0.05 * Math.sin(2 * turn * i) + 0.02 * Math.sin(3 * turn * i));
    }
  }
  return wav(samples, rate);
}

function wav(samples, rate) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, value) => [...value].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, samples.length * 2, true);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) if (Math.abs(samples[i]) > peak) peak = Math.abs(samples[i]);
  const scale = peak > 0 ? 32767 / peak : 1;
  samples.forEach((sample, index) => view.setInt16(44 + index * 2, Math.round(sample * scale), true));
  return new Blob([view], { type: "audio/wav" });
}

function buildDraft(chart, entries, audioFile) {
  const end = endOf(chart);
  const clock = clockOf(chart);
  const bars = barsOf(chart, end);
  const seconds = clock(end);

  const scoreParts = [];
  const draftParts = [];
  const synthNotes = [];

  for (const { name, type, track, tuning } of entries) {
    let notes;
    if (type === "piano") {
      notes = track.notes.map((n) => ({ tick: n.tick, end: n.end, midi: n.key }));
    } else if (type === "drums") {
      notes = track.notes.map((n) => ({
        tick: n.tick, end: n.end, midi: n.key,
        ghost: n.velocity < 50, accent: n.velocity > 110,
      }));
    } else {
      const raw = track.notes.map((n) => ({ tick: n.tick, end: n.end, key: n.key }));
      raw.sort((a, b) => a.tick - b.tick);
      notes = assignStrings(raw, tuning);
      if (!notes.length) continue;
    }

    draftParts.push({ name, type, tracks: [scoreParts.length] });
    scoreParts.push({ type, name, notes, tuning: type === "guitar" || type === "bass" ? tuning : undefined });
    for (const n of track.notes) {
      synthNotes.push({ time: clock(n.tick), duration: clock(n.end) - clock(n.tick), midi: n.key });
    }
  }

  if (!draftParts.length) throw new Error("No playable tracks");
  const about = { title: "", artist: "", album: "" };
  const score = writeScore({ song: about, bars, parts: scoreParts });
  const audio = audioFile
    ? [{ name: "Recording", file: audioFile }]
    : [{ name: "Synth", file: renderSynth(synthNotes, seconds) }];

  return {
    author: "MIDI Import",
    audio,
    score: { name: "score.gp", file: new Blob([score]) },
    parts: draftParts,
    barStarts: bars.map(({ start }) => Math.max(0, clock(start))),
  };
}

louditude.onImport(async ({ file, dialog, progress }) => {
  progress(TEXTS.en["midiImport.progress.reading"]);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chart = readMidi(bytes);

  if (!chart.tracks.size) throw new Error("No tracks found in this MIDI file");

  const trackList = [...chart.tracks.entries()].map(([name, track]) => ({
    name, track,
    type: guessType(track, name),
    on: track.notes.length > 0,
    tuningName: "",
  }));

  for (const entry of trackList) {
    if (entry.type === "guitar" || entry.type === "bass") {
      const { tuning, name } = suggestTuning(entry.track.notes, entry.type);
      entry.tuning = tuning;
      entry.tuningName = name;
    } else {
      entry.tuning = entry.type === "bass" ? TUNINGS.bass : TUNINGS.guitar;
    }
  }

  const typeOptions = [
    { value: "piano", label: TEXTS.en["midiImport.piano"] },
    { value: "guitar", label: TEXTS.en["midiImport.guitar"] },
    { value: "bass", label: TEXTS.en["midiImport.bass"] },
    { value: "drums", label: TEXTS.en["midiImport.drums"] },
  ];

  return dialog((data, { close }) => {
    const wanted = data.tracks.filter((e) => e.on && e.track.notes.length);
    return {
      title: file.name.replace(/\.(mid|midi)$/i, ""),
      wide: true,
      content: [
        { type: "heading", text: TEXTS.en["midiImport.tracksHeading"] },
        { type: "note", text: TEXTS.en["midiImport.tracksNote"] },
        {
          type: "table",
          columns: [{ title: "", width: 48 }, TEXTS.en["midiImport.track"], TEXTS.en["midiImport.notes"], { title: TEXTS.en["midiImport.type"], width: 140 }],
          rows: data.tracks.map((entry) => [
            { type: "switch", bind: [entry, "on"] },
            entry.name,
            String(entry.track.notes.length),
            { type: "select", bind: [entry, "type"], options: typeOptions, disabled: !entry.on },
          ]),
        },
        { type: "divider" },
        { type: "heading", text: TEXTS.en["midiImport.audioHeading"] },
        { type: "note", text: TEXTS.en["midiImport.audioNote"] },
        { type: "audioFiles", bind: "audioFile", max: 1 },
      ],
      buttons: [{
        label: TEXTS.en["midiImport.import"],
        primary: true,
        disabled: !wanted.length,
        click: async () => {
          progress(TEXTS.en["midiImport.progress.building"]);
          for (const entry of wanted) {
            if (entry.type === "guitar" || entry.type === "bass") {
              const { tuning } = suggestTuning(entry.track.notes, entry.type);
              entry.tuning = tuning;
            }
          }
          const userAudio = data.audioFile?.[0];
          close(buildDraft(chart, wanted, userAudio?.file ?? null));
        },
      }],
    };
  }, { tracks: trackList, audioFile: null });
});
