/**
 * Detection test songs (game T-135, game page Docs/Workflows/DetectionTests.md).
 *
 * For every song in suite.mjs: "Detection Test - <title>.sngzip". The chart repeats the song's items once per
 * section: one section per sound, then NEGATIVE sections "NEG <kind> / <sound>" whose audio is deliberately wrong
 * (a semitone off, silence, another chord) while the chart stays the same. The single stem is rendered with
 * AlphaSynth once per General MIDI program and spliced at the section starts; `drive` sounds get a tanh fuzz;
 * songs with `a4` are pitch-shifted to that reference and carry it as the arrangement `hz`.
 * The game plays these songs with the detector listening to its own output (console `DetectTest`).
 *
 * Run from music-editor/:
 *   node --import ./tests/alias-register.mjs tools/detection-test/build.mjs [--out <dir>] [--only <id,...>]
 * Default output: ../Mods/DetectionTest/ (a full build replaces the folder). Needs ffmpeg (libvorbis, libmp3lame).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import * as at from '@coderline/alphatab';
import {
  editorRoot, loadAlphaTexString, buildTickLookup, renderStem, writeWav, ffmpeg, importIntoStore, writeSongZip,
} from '../technique-test/song-builder.mjs';
import { SONGS } from './suite.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const onlyIds = (argValue('--only', '') || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const outDir = path.resolve(argValue('--out', path.join(editorRoot, '..', 'Mods', 'DetectionTest')));

const ARTIST = 'Detection Test';
const SAMPLE_RATE = 44100;
const CROSSFADE = 256; // samples per channel at each splice (the splices sit after a rest bar)
const PER_BAR = { ':1': 1, ':2': 2, ':4': 4, ':8': 8, ':16': 16 };

const songs = SONGS.filter((s) => !onlyIds.length || onlyIds.includes(s.id));

/** Items of one duration -> full 4/4 bars, the last one padded with rests. */
function bars(duration, items) {
  const perBar = PER_BAR[duration];
  const out = [];
  for (let i = 0; i < items.length; i += perBar) {
    const bar = items.slice(i, i + perBar);
    while (bar.length < perBar) bar.push('r');
    out.push(`${duration} ${bar.join(' ')}`);
  }
  return out;
}

/** Sections of a song: { name, sound, items (what the audio plays) }. The chart always uses song.items. */
function sectionsOf(song) {
  return [
    ...song.sounds.map((sound) => ({ name: sound.name, sound, items: song.items })),
    ...song.negatives.map(([neg, sound]) => ({ name: `NEG ${neg.name} / ${sound.name}`, sound, items: song.items.map(neg.transform) })),
  ];
}

/** alphaTex of the song; `audio` = true writes each section's audio items instead of the chart items. */
function alphaTexFor(song, program, audio) {
  const out = ['r.1'];
  for (const section of sectionsOf(song)) {
    bars(song.duration, audio ? section.items : song.items)
      .forEach((bar, i) => out.push(i === 0 ? `\\section "${section.name}" ${bar}` : bar));
    out.push('r.1'); // decay room: the stem switches sound at the next section start
  }
  return [
    `\\title "${song.title}"`,
    `\\artist "${ARTIST}"`,
    `\\album "${ARTIST}"`,
    `\\tempo ${song.tempo ?? 100}`,
    `\\track "${song.bass ? 'Bass' : 'Guitar'}"`,
    '\\staff {tabs}',
    `\\tuning ${song.tuning ?? '(E4 B3 G3 D3 A2 E2)'}`,
    ...(song.capo ? [`\\capo ${song.capo}`] : []),
    `\\instrument ${program}`,
    out.join(' |\n'),
  ].join('\n');
}

function renderProgram(song, program, settings) {
  const gp = new at.exporter.Gp7Exporter().export(loadAlphaTexString(alphaTexFor(song, program, true)), settings);
  const score = at.importer.ScoreLoader.loadScoreFromBytes(gp, settings);
  const { midiFile } = buildTickLookup(score, settings);
  return renderStem(score, midiFile, { tracks: true, metronome: false });
}

/** Seconds of every bar that starts a section, by section name. */
function sectionStarts(score, tickLookup, extractor) {
  const starts = new Map();
  score.masterBars.forEach((mb, i) => {
    if (mb.section) starts.set(mb.section.text, extractor.ticksToSeconds(tickLookup.masterBars[i].start, tickLookup));
  });
  return starts;
}

/** One stem: section k comes from the render of its sound's program (+ its drive). Interleaved stereo. */
function spliceSections(sections, renders, starts) {
  const length = Math.min(...[...renders.values()].map((r) => r.length));
  const out = new Float32Array(length);
  const first = renders.get(sections[0].sound.program);
  out.set(first.subarray(0, length));
  sections.forEach((section, k) => {
    const from = Math.round(starts.get(section.name) * SAMPLE_RATE) * 2;
    const to = k + 1 < sections.length ? Math.round(starts.get(sections[k + 1].name) * SAMPLE_RATE) * 2 : length;
    const src = renders.get(section.sound.program);
    const drive = section.sound.drive ?? 0;
    const norm = drive ? Math.tanh(drive) : 1;
    for (let i = from; i < Math.min(to, length); i++) {
      const v = drive ? Math.tanh(drive * src[i]) / norm * 0.5 : src[i];
      const fade = i - from < CROSSFADE * 2 ? Math.floor((i - from) / 2) / CROSSFADE : 1;
      out[i] = out[i] * (1 - fade) + v * fade;
    }
  });
  return out;
}

function sectionReport(score, notes) {
  const barSection = [];
  let current = null;
  score.masterBars.forEach((mb, i) => {
    if (mb.section) current = mb.section.text;
    barSection[i] = current;
  });
  const rows = new Map();
  const FIELDS = ['muted', 'palmMuted', 'hopo', 'slide', 'bendValues', 'vibrato', 'harmonic', 'pinchHarmonic', 'tapped', 'tremolo'];
  for (const g of notes) {
    for (const n of g.g ?? []) {
      const name = barSection[n.measure];
      if (!name) continue;
      if (!rows.has(name)) rows.set(name, { notes: 0, fields: new Set() });
      const row = rows.get(name);
      row.notes++;
      for (const f of FIELDS) if (n[f] && !(Array.isArray(n[f]) && n[f].length === 0)) row.fields.add(f);
    }
  }
  return rows;
}

async function main() {
  if (!onlyIds.length && fs.existsSync(outDir)) {
    for (const f of fs.readdirSync(outDir)) if (f.endsWith('.sngzip')) fs.rmSync(path.join(outDir, f));
  }
  const report = [
    '# Detection test songs',
    '',
    `Generated by \`build.mjs\` from \`suite.mjs\`: ${songs.length} songs. NEG sections play wrong audio on purpose (expected 0 %).`,
    '',
    '| Song | Setup | Sections | Notes per section | notes.json fields |',
    '|---|---|---|---|---|',
  ];

  for (const song of songs) {
    const settings = new at.Settings();
    const sections = sectionsOf(song);
    const gpBytes = new at.exporter.Gp7Exporter().export(loadAlphaTexString(alphaTexFor(song, song.sounds[0].program, false)), settings);
    const { score, tickLookup, extractor, tracks } = importIntoStore(gpBytes, {
      title: song.title,
      artist: ARTIST,
      album: ARTIST,
      year: '2026',
      credits: 'Generated by music-editor/tools/detection-test (game T-135)',
    }, [0], { hz: song.a4 ?? 440, capo: song.capo ?? 0 });

    const starts = sectionStarts(score, tickLookup, extractor);
    const renders = new Map();
    for (const program of new Set(sections.map((s) => s.sound.program))) renders.set(program, renderProgram(song, program, settings));
    const stem = spliceSections(sections, renders, starts);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'detection-test-'));
    const wav = path.join(tmp, 'audio0.wav');
    const ogg = path.join(tmp, 'audio0.ogg');
    const preview = path.join(tmp, 'preview.mp3');
    writeWav(wav, stem, SAMPLE_RATE);
    const shift = song.a4 ? song.a4 / 440 : 1;
    const shiftFilter = shift !== 1 ? [`asetrate=${SAMPLE_RATE * shift}`, `aresample=${SAMPLE_RATE}`, `atempo=${1 / shift}`] : [];
    ffmpeg(['-i', wav, ...(shiftFilter.length ? ['-af', shiftFilter.join(',')] : []), '-c:a', 'libvorbis', '-q:a', '6', ogg]);
    ffmpeg(['-i', ogg, '-af', 'atrim=start=3:end=23,afade=t=in:d=1,afade=t=out:st=19:d=1', '-codec:a', 'libmp3lame', '-b:a', '128k', preview]);
    const stems = [{ entry: 'audio0.ogg', name: `${song.bass ? 'Bass' : 'Guitar'} (synth)`, bytes: fs.readFileSync(ogg) }];
    const previewBytes = fs.readFileSync(preview);
    fs.rmSync(tmp, { recursive: true, force: true });

    const out = path.join(outDir, `${ARTIST} - ${song.title}.sngzip`);
    await writeSongZip(out, { stems, previewBytes, scoreFileName: `${song.id}.gp`, scoreBytes: gpBytes });

    const rows = sectionReport(score, tracks[0].notes);
    const counts = [...new Set([...rows.values()].map((r) => r.notes))];
    const fields = new Set([...rows.values()].flatMap((r) => [...r.fields]));
    const setup = [song.bass ? 'bass' : 'guitar', song.tuning ? `tuning ${song.tuning}` : '', song.capo ? `capo ${song.capo}` : '',
      song.a4 ? `A=${song.a4}` : '', `${song.tempo ?? 100} BPM`].filter(Boolean).join(', ');
    report.push(`| ${song.title} | ${setup} | ${sections.length} | ${counts.join(' / ')} | ${[...fields].join(', ') || '—'} |`);
    console.log(`wrote ${out} (${sections.length} sections, ${counts.join('/')} notes each, ${(stem.length / 2 / SAMPLE_RATE).toFixed(0)} s)`);
  }

  fs.writeFileSync(path.join(here, 'report.md'), `${report.join('\n')}\n`);
  console.log(`wrote ${path.join(here, 'report.md')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
