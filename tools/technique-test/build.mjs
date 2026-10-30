/**
 * Technique test song builder (game TODO T-102).
 *
 * all-techniques.atex (alphaTex source, one technique per \section)
 *   -> all-techniques.gp            Guitar Pro 7 file (AlphaTab Gp7Exporter), importable in the editor
 *   -> "Louditude Test - All Techniques.sngzip"  in ../../../Mods (game song library) by default
 *   -> report.md                    which techniques survive: .gp model -> notes.json fields
 *
 * The note data goes through the same code the editor runs on "Import instrument"
 * (AlphaTab loads the .gp bytes, ScoreDataExtractor builds notes/measures/beats,
 * projectStore builds the manifest). Like tools/psarc-verify, AlphaTab runs through its
 * headless API (ScoreLoader + MidiFileGenerator -> tickLookup) instead of AlphaTabApi.
 * Headless differences vs the editor: no sheet PNGs (no renderer, so no left/top cursor
 * boxes), no loudness curve, no volumes, no cover.
 * Stems are synthesized from the score with AlphaTab's synth + sonivox soundfont:
 * audio0 = the tab tracks (linked to the instruments, auto-muted in shows), audio1 = click.
 *
 * Run from music-editor/:
 *   node --import ./tests/alias-register.mjs tools/technique-test/build.mjs [--out <dir>] [--no-audio]
 * Needs ffmpeg on PATH (WAV -> MP3).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import * as at from '@coderline/alphatab';
import {
  editorRoot, loadAlphaTex, renderStem, writeWav, ffmpeg, importIntoStore, writeSongZip,
} from './song-builder.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const outDir = path.resolve(argValue('--out', path.join(editorRoot, '..', 'Mods')));
const withAudio = !args.includes('--no-audio');

const SONG_FILE = 'Louditude Test - All Techniques.sngzip';
const GP_FILE = 'all-techniques.gp';

// ---------------------------------------------------------------- report

const SLIDE_IN = ['', 'from below', 'from above'];
const SLIDE_OUT = ['', 'shift', 'legato', 'out up', 'out down', 'pick slide down', 'pick slide up'];
const HARMONIC = ['', 'natural', 'artificial', 'pinch', 'tap', 'semi', 'feedback'];
const ACCENT = ['', 'accent', 'heavy accent', 'tenuto'];
const BRUSH = ['', 'brush up', 'brush down', 'arpeggio up', 'arpeggio down'];

/** Techniques present in the AlphaTab model (what the editor sees after loading the .gp). */
function modelTechniques(beat, note) {
  const t = new Set();
  if (note.hasBend) t.add(`bend (${at.model.BendType[note.bendType] ?? note.bendType})`);
  if (note.vibrato) t.add(note.vibrato === 2 ? 'wide vibrato' : 'vibrato');
  if (note.slideInType) t.add(`slide in ${SLIDE_IN[note.slideInType]}`);
  if (note.slideOutType) t.add(`slide ${SLIDE_OUT[note.slideOutType]}`);
  if (note.isHammerPullOrigin) t.add('hammer/pull origin');
  if (note.hammerPullOrigin) t.add('hammer/pull destination');
  if (note.isLeftHandTapped) t.add('left-hand tap');
  if (note.isDead) t.add('dead note');
  if (note.isGhost) t.add('ghost note');
  if (note.isPalmMute) t.add('palm mute');
  if (note.isStaccato) t.add('staccato');
  if (note.isLetRing) t.add('let ring');
  if (note.harmonicType) t.add(`${HARMONIC[note.harmonicType]} harmonic`);
  if (note.accentuated) t.add(ACCENT[note.accentuated]);
  if (note.isTrill) t.add('trill');
  if (note.leftHandFinger >= 0) t.add('left fingering');
  if (note.rightHandFinger >= 0) t.add('right fingering');
  if (note.isTieDestination) t.add('tie');
  if (note.fret === 0 && !note.isDead) t.add('open string');
  if (beat.isTremolo) t.add('tremolo picking');
  if (beat.pickStroke) t.add(beat.pickStroke === 1 ? 'pick up' : 'pick down');
  if (beat.brushType) t.add(BRUSH[beat.brushType]);
  if (beat.tap) t.add('tap (beat)');
  if (beat.slap) t.add('slap');
  if (beat.pop) t.add('pop');
  if (beat.graceType) t.add('grace note');
  if (beat.hasWhammyBar) t.add('whammy bar');
  if (beat.fade) t.add(`fade (${at.model.FadeType?.[beat.fade] ?? beat.fade})`);
  if (beat.vibrato) t.add('beat vibrato');
  if (beat.hasTuplet) t.add(`tuplet ${beat.tupletNumerator}:${beat.tupletDenominator}`);
  if (beat.hasChord) t.add('chord diagram');
  if (beat.notes.length > 1) t.add(`${beat.notes.length}-note chord`);
  return t;
}

const NOTE_FIELDS = ['bendValues', 'maxBend', 'vibrato', 'slide', 'slideType', 'slideTarget', 'slidePosition',
  'tremolo', 'hopo', 'harmonic', 'pinchHarmonic', 'palmMuted', 'tapped', 'slapped', 'popped', 'accent',
  'muted', 'leftFingering', 'rightFingering', 'pickDirection'];

/** notes.json fields present on the notes (truthy only, like the extractor writes them). */
function jsonFields(groups) {
  const f = new Map();
  const add = (k, v) => {
    if (!f.has(k)) f.set(k, new Set());
    f.get(k).add(v);
  };
  for (const g of groups) {
    if (g.chordName) add('chordName', g.chordName);
    if (g.hidden) add('group hidden', true);
    if (g.fretMute) add('group fretMute', true);
    if (g.g.length > 1) add('chord', g.g.length);
    for (const n of g.g) {
      for (const k of NOTE_FIELDS) {
        const v = n[k];
        if (v === undefined || v === false || v === 0 || v === null || v === '') continue;
        if (k === 'bendValues') add(k, v.map((p) => `${+p.position.toFixed(2)}:${p.step}`).join(' '));
        else add(k, v);
      }
    }
  }
  return f;
}

function sectionRows(score, track, groups) {
  const rows = [];
  let current = null;
  score.masterBars.forEach((mb, barIndex) => {
    if (mb.section) {
      current = { name: mb.section.text, bars: [], model: new Set(), groups: [] };
      rows.push(current);
    }
    current.bars.push(barIndex);
    for (const staff of track.staves) {
      for (const voice of staff.bars[barIndex].voices) {
        for (const beat of voice.beats) {
          for (const note of beat.notes) modelTechniques(beat, note).forEach((x) => current.model.add(x));
        }
      }
    }
  });
  for (const row of rows) {
    const bars = new Set(row.bars);
    row.groups = groups.filter((g) => !g.cursorOnly && g.g.length && bars.has(g.g[0].measure));
    row.noteCount = row.groups.reduce((n, g) => n + g.g.length, 0);
  }
  return rows;
}

function formatFields(fields) {
  return [...fields].map(([k, vals]) => {
    const list = [...vals].filter((v) => v !== true);
    return list.length ? `${k}=${list.join(', ')}` : k;
  }).join('; ');
}

// ---------------------------------------------------------------- main

async function main() {
  const settings = new at.Settings();
  const source = loadAlphaTex(path.join(here, 'all-techniques.atex'));

  const gpBytes = new at.exporter.Gp7Exporter().export(source, settings);
  fs.writeFileSync(path.join(here, GP_FILE), gpBytes);

  // Re-load the written file: this is exactly what "Import instrument" gets.
  const { score, midiFile, endTime, tracks } = importIntoStore(gpBytes, {
    title: 'All Techniques',
    artist: 'Louditude Test',
    album: 'Technique Test',
    year: '2026',
    credits: 'Generated by music-editor/tools/technique-test (T-102)',
  }, withAudio ? [0] : []);

  const report = [];
  for (const { track, notes } of tracks) {
    report.push({ track, notes, rows: sectionRows(score, track, notes) });
    console.log(`${track.name}: ${notes.filter((g) => !g.cursorOnly).length} groups`);
  }

  if (withAudio) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'technique-test-'));
    const stemDefs = [
      { name: 'Guitar (synth)', tracks: true, metronome: false },
      { name: 'Click', tracks: false, metronome: true },
    ];
    const stems = [];
    for (const [i, stem] of stemDefs.entries()) {
      const wav = path.join(tmp, `audio${i}.wav`);
      const mp3 = path.join(tmp, `audio${i}.mp3`);
      writeWav(wav, renderStem(score, midiFile, stem));
      ffmpeg(['-i', wav, '-codec:a', 'libmp3lame', '-b:a', '192k', mp3]);
      stems.push({ entry: `audio${i}.mp3`, name: stem.name, bytes: fs.readFileSync(mp3) });
    }
    const preview = path.join(tmp, 'preview.mp3');
    ffmpeg(['-i', path.join(tmp, 'audio0.wav'), '-i', path.join(tmp, 'audio1.wav'), '-filter_complex',
      'amix=inputs=2:normalize=0,atrim=start=10:end=30,afade=t=in:d=1,afade=t=out:st=19:d=1',
      '-codec:a', 'libmp3lame', '-b:a', '128k', preview]);
    const previewBytes = fs.readFileSync(preview);
    fs.rmSync(tmp, { recursive: true, force: true });

    const out = path.join(outDir, SONG_FILE);
    await writeSongZip(out, { stems, previewBytes, scoreFileName: GP_FILE, scoreBytes: gpBytes });
    console.log(`wrote ${out}`);
  }

  // Report
  const lines = [
    '# Technique test: what survives the import',
    '',
    `Generated by \`build.mjs\` from \`all-techniques.atex\` (${score.masterBars.length} bars, ${Math.round(endTime)} s at ${score.tempo} BPM).`,
    'Columns: techniques in the AlphaTab model after loading the written `.gp` (what "Import instrument" sees) and',
    'the `notes.json` fields the editor writes for the notes of that section.',
    '',
  ];
  for (const { track, rows } of report) {
    lines.push(`## ${track.name}`, '', '| Section | Bars | Notes | .gp model | notes.json |', '|---|---|---|---|---|');
    for (const row of rows) {
      const model = [...row.model].filter((x) => !/-note chord$/.test(x)).join(', ');
      lines.push(`| ${row.name} | ${row.bars[0] + 1}${row.bars.length > 1 ? `–${row.bars.at(-1) + 1}` : ''} | ${row.noteCount} | ${model || '—'} | ${formatFields(jsonFields(row.groups)) || '—'} |`);
    }
    lines.push('');
  }
  fs.writeFileSync(path.join(here, 'report.md'), lines.join('\n'));
  console.log(`wrote ${path.join(here, 'report.md')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
