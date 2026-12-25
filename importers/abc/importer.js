/* global louditude */
/**
 * ABC Import: the example importer for the Louditude editor (docs/architecture/importers.md).
 *
 * It reads a tune in ABC notation (https://abcnotation.com), asks for the tempo, writes the notes as MusicXML,
 * renders a plain recording of them and hands both back. One voice, the notes of the first tune in the file; chord
 * symbols, ornaments, grace notes and words are left out.
 */
(() => {
  const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const SHARPS = "FCGDAEB";
  const FIFTHS = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, "F#": 6, "C#": 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
  const MODE = { "": 0, maj: 0, ion: 0, m: -3, min: -3, aeo: -3, mix: -1, dor: -2, phr: -4, lyd: 1, loc: -5 };
  /** Ticks of a quarter note: divides by 2, 3 and 5 down to short notes. */
  const QUARTER = 480;

  const fraction = (text, fallback) => {
    const [top, bottom] = String(text || "").split("/").map(Number);
    return top > 0 && bottom > 0 ? [top, bottom] : fallback;
  };

  function readKey(text) {
    const match = /^([A-G])([#b]?)\s*([A-Za-z]*)/.exec(text.trim());
    if (!match) return 0;
    const word = match[3].toLowerCase();
    const mode = word === "m" ? "m" : word.slice(0, 3);
    return Math.max(-7, Math.min(7, (FIFTHS[match[1] + match[2]] ?? 0) + (MODE[mode] ?? 0)));
  }

  /** The accidental the key signature gives a step: -1, 0 or 1. */
  const keyAlter = (step, fifths) => {
    const place = SHARPS.indexOf(step);
    return fifths > 0 ? (place < fifths ? 1 : 0) : 6 - place < -fifths ? -1 : 0;
  };

  function parse(source) {
    const tune = { title: "", composer: "", meter: [4, 4], unit: null, tempo: 100, fifths: 0, bars: [] };
    let music = "";
    for (const raw of source.split(/\r?\n/)) {
      const line = raw.replace(/%.*$/, "").trim();
      const field = /^([A-Za-z]):\s*(.*)$/.exec(line);
      if (!line) {
        if (music) break;
      } else if (field) {
        const [, name, value] = field;
        if (name === "X" && music) break;
        if (name === "T" && !tune.title) tune.title = value;
        if (name === "C") tune.composer = value;
        if (name === "M") tune.meter = value === "C|" ? [2, 2] : fraction(value, [4, 4]);
        if (name === "L") tune.unit = fraction(value, null);
        if (name === "Q") tune.tempo = Number(/(\d+)\s*$/.exec(value)?.[1]) || 100;
        if (name === "K" && !music) tune.fifths = readKey(value);
      } else {
        music += ` ${line}`;
      }
    }
    // The standard's default: sixteenths for short meters, eighths for the rest.
    const unit = tune.unit || (tune.meter[0] / tune.meter[1] < 0.75 ? [1, 16] : [1, 8]);
    const unitTicks = (QUARTER * 4 * unit[0]) / unit[1];

    const clean = music.replace(/"[^"]*"|![^!]*!|\{[^}]*\}|\[[A-Za-z]:[^\]]*\]/g, "");
    const token = /(\|\]|\|\||\|:|:\||::|\||\[\|)|\((\d)(?::\d*)*|(\^\^|\^|__|_|=)?([A-Ga-gzx])([,']*)(\d*)(\/*)(\d*)|([<>])/g;
    let bar = [];
    let carried = {};
    let tuplet = { left: 0, factor: 1 };
    let repeatFrom = 0;
    let broken = 0;
    const endBar = () => {
      if (bar.length) tune.bars.push(bar);
      bar = [];
      carried = {};
    };
    for (const [, line, group, accidental, letter, octaves, top, slashes, bottom, dotted] of clean.matchAll(token)) {
      if (line) {
        endBar();
        if (line === ":|" || line === "::") tune.bars.push(...tune.bars.slice(repeatFrom).map((notes) => notes.map((note) => ({ ...note }))));
        if (line !== "|") repeatFrom = tune.bars.length;
      } else if (group) {
        const count = Number(group);
        tuplet = { left: count, factor: count === 3 ? 2 / 3 : count === 2 ? 3 / 2 : 1 };
      } else if (dotted) {
        const last = bar[bar.length - 1];
        if (last) last.ticks *= dotted === ">" ? 1.5 : 0.5;
        broken = dotted === ">" ? 0.5 : 1.5;
      } else if (letter) {
        let ticks = unitTicks * (Number(top) || 1);
        if (slashes) ticks /= Number(bottom) || 2 ** slashes.length;
        if (tuplet.left > 0) {
          ticks *= tuplet.factor;
          tuplet.left -= 1;
        }
        if (broken) ticks *= broken;
        broken = 0;
        if (letter === "z" || letter === "x") {
          bar.push({ ticks });
          continue;
        }
        const step = letter.toUpperCase();
        const octave = (letter === step ? 4 : 5) + [...octaves].reduce((sum, mark) => sum + (mark === "'" ? 1 : -1), 0);
        const place = step + octave;
        if (accidental) carried[place] = { "^^": 2, "^": 1, "=": 0, _: -1, __: -2 }[accidental];
        const alter = carried[place] ?? keyAlter(step, tune.fifths);
        bar.push({ ticks, step, octave, alter, midi: 12 * (octave + 1) + STEP[step] + alter });
      }
    }
    endBar();
    return tune;
  }

  const escape = (text) => String(text).replace(/[<>&"]/g, (char) => `&#${char.charCodeAt(0)};`);
  const TYPES = [[4, "whole"], [2, "half"], [1, "quarter"], [0.5, "eighth"], [0.25, "16th"], [0.125, "32nd"]];

  function noteXml({ ticks, step, alter, octave }) {
    const quarters = ticks / QUARTER;
    const plain = TYPES.find(([length]) => Math.abs(length - quarters) < 1e-6);
    const dotted = TYPES.find(([length]) => Math.abs(length * 1.5 - quarters) < 1e-6);
    const triplet = TYPES.find(([length]) => Math.abs((length * 2) / 3 - quarters) < 1e-6);
    const [, type] = plain || dotted || triplet || TYPES.find(([length]) => length <= quarters) || TYPES[5];
    return `<note>${step ? `<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${octave}</octave></pitch>` : "<rest/>"}`
      + `<duration>${Math.round(ticks)}</duration><voice>1</voice><type>${type}</type>${dotted && !plain ? "<dot/>" : ""}`
      + `${triplet && !plain && !dotted ? "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>" : ""}</note>`;
  }

  function toMusicXml(tune, tempo) {
    const measures = tune.bars.map((bar, index) => `<measure number="${index + 1}">${index ? "" : `<attributes><divisions>${QUARTER}</divisions><key><fifths>${tune.fifths}</fifths></key>`
      + `<time><beats>${tune.meter[0]}</beats><beat-type>${tune.meter[1]}</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction><sound tempo="${tempo}"/></direction>`}${bar.map(noteXml).join("")}</measure>`);
    return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><work><work-title>${escape(tune.title)}</work-title></work>`
      + `<part-list><score-part id="P1"><part-name>Piano</part-name><midi-instrument id="P1-I1"><midi-program>1</midi-program></midi-instrument></score-part></part-list><part id="P1">${measures.join("")}</part></score-partwise>`;
  }

  /** Every bar takes its notes' time: a pickup or a short last bar as well. */
  function timeline(tune, tempo) {
    const second = 60 / tempo / QUARTER;
    const barStarts = [];
    const notes = [];
    let time = 0;
    for (const bar of tune.bars) {
      barStarts.push(time);
      for (const note of bar) {
        if (note.midi !== undefined) notes.push({ time, seconds: note.ticks * second, midi: note.midi });
        time += note.ticks * second;
      }
    }
    return { barStarts, notes, end: time };
  }

  /** A soft bell per note, straight into the samples: an importer has no page, so no Web Audio. */
  function render({ notes, end }) {
    const rate = 44100;
    const samples = new Float32Array(Math.ceil((end + 1.5) * rate));
    for (const { time, seconds, midi } of notes) {
      const first = Math.round(time * rate);
      const length = Math.min(samples.length - first, Math.round((seconds + 0.6) * rate));
      const turn = (2 * Math.PI * 440 * 2 ** ((midi - 69) / 12)) / rate;
      for (let i = 0; i < length; i++) {
        const level = Math.min(1, i / 200) * Math.exp((-3 * i) / length) * Math.min(1, (length - i) / 400);
        samples[first + i] += level * (0.2 * Math.sin(turn * i) + 0.07 * Math.sin(2 * turn * i) + 0.03 * Math.sin(3 * turn * i));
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
    samples.forEach((sample, index) => view.setInt16(44 + index * 2, Math.max(-1, Math.min(1, sample)) * 32767, true));
    return new Blob([view], { type: "audio/wav" });
  }

  const api = { parse, toMusicXml, timeline };
  if (typeof module !== "undefined") module.exports = api;
  if (typeof louditude === "undefined") return;

  louditude.onImport(async ({ file, ask, progress }) => {
    const tune = parse(await file.text());
    if (!tune.bars.length) throw new Error("no notes found in this file");
    const { tempo } = await ask({
      title: tune.title || "Untitled tune",
      text: `${tune.composer ? `${tune.composer}, ` : ""}${tune.bars.length} bars, ${tune.meter.join("/")}`,
      fields: [{ id: "tempo", type: "number", label: "Tempo (quarter notes a minute)", value: tune.tempo, min: 30, max: 300 }],
      confirm: "Import",
    });
    progress("Playing the tune");
    const times = timeline(tune, tempo);
    return {
      title: tune.title || file.name.replace(/\.abc$/i, ""),
      artist: tune.composer || "Traditional",
      author: "ABC Import",
      audio: [{ name: "Full song", file: render(times) }],
      score: { name: "score.musicxml", file: new Blob([toMusicXml(tune, tempo)], { type: "application/xml" }) },
      // audioIds on a part: indices into the audio array above, so the editor knows which tracks this part plays over.
      // With one audio track the editor figures it out; with stems, list the matching indices here.
      parts: [{ name: "Piano", type: "piano", tracks: [0] }],
      barStarts: times.barStarts,
    };
  });
})();
