/**
 * Shared helpers for the headless test-song builders (tools/technique-test, tools/detection-test):
 * alphaTex -> AlphaTab score, tick lookup, audio render with AlphaSynth + sonivox, WAV / ffmpeg,
 * and the .sngzip packaging through the production ScoreDataExtractor + projectStore.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as at from '@coderline/alphatab';
import JSZip from 'jszip';
import { ScoreDataExtractor } from '../../src/services/ScoreDataExtractor.js';
import { resolveInstrumentTypeFromTrack } from '../../src/services/ScoreImportService.js';
import { projectStore } from '../../src/store/project.js';
import { renderSheetNode } from '../../src/services/sheet/sheetRenderNode.js';
import { rebuildArrangementSheet } from '../../src/services/sheet/sheetRebuild.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const editorRoot = path.join(here, '..', '..');

/** alphaTex source text -> AlphaTab score. Throws with line numbers on errors. */
export function loadAlphaTexString(text) {
  const importer = new at.importer.AlphaTexImporter();
  importer.initFromString(text, new at.Settings());
  let score = null;
  let readError = null;
  try {
    score = importer.readScore();
  } catch (e) {
    readError = e;
  }
  const errors = [];
  for (const bag of [importer.lexerDiagnostics, importer.parserDiagnostics, importer.semanticDiagnostics]) {
    for (const d of bag ?? []) {
      if (d.severity >= 2) errors.push(`line ${d.start?.line}:${d.start?.col} ${d.message}`);
    }
  }
  if (errors.length) throw new Error(`alphaTex errors:\n${errors.join('\n')}`);
  if (readError) throw readError;
  return score;
}

export function loadAlphaTex(file) {
  return loadAlphaTexString(fs.readFileSync(file, 'utf8'));
}

export function buildTickLookup(score, settings) {
  const midiFile = new at.midi.MidiFile();
  const handler = new at.midi.AlphaSynthMidiFileHandler(midiFile);
  const generator = new at.midi.MidiFileGenerator(score, settings, handler);
  generator.generate();
  return { midiFile, tickLookup: generator.tickLookup };
}

/** ScoreService.fixMidiNotes (ScoreService itself imports DOM-only libraries). */
export function fixMidiNotes(groups, tuning) {
  for (const group of groups) {
    for (const note of group.g) {
      if (note.midi === 0 && note.string && note.fret !== undefined) {
        const i = tuning.length - 1 - (note.string - 1);
        if (i >= 0 && i < tuning.length) note.midi = tuning[i] + note.fret;
      }
    }
  }
  return groups;
}

/** Render the score with AlphaSynth + sonivox. Returns interleaved stereo float samples at 44.1 kHz. */
export function renderStem(score, midiFile, { tracks, metronome }) {
  const options = new at.synth.AudioExportOptions();
  options.soundFonts = [new Uint8Array(fs.readFileSync(
    path.join(editorRoot, 'node_modules/@coderline/alphatab/dist/soundfont/sonivox.sf2')))];
  options.sampleRate = 44100;
  options.masterVolume = 0.8;
  options.metronomeVolume = metronome ? 1 : 0;
  for (const track of score.tracks) {
    const volume = tracks ? 1 : 0;
    options.trackVolume.set(track.playbackInfo.primaryChannel, volume);
    options.trackVolume.set(track.playbackInfo.secondaryChannel, volume);
  }
  // AlphaSynthAudioExporter is not exported; AlphaSynth.exportAudio only touches `this`
  // when no soundfont is given, so it can build one without an audio output device.
  const exporter = at.synth.AlphaSynth.prototype.exportAudio.call({}, options, midiFile, [], new Map());
  const chunks = [];
  let total = 0;
  for (;;) {
    const chunk = exporter.render(500);
    if (!chunk) break;
    chunks.push(chunk.samples);
    total += chunk.samples.length;
  }
  const samples = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    samples.set(c, offset);
    offset += c.length;
  }
  return samples; // interleaved stereo
}

export function writeWav(file, samples, sampleRate = 44100) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    data.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
}

export function ffmpeg(argsList) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...argsList]);
}

/**
 * Load the written .gp bytes back (exactly what "Import instrument" gets), extract notes / beats / measures with the
 * production ScoreDataExtractor and fill projectStore (one instrument per track).
 * `audioIndexes`: stems linked to every instrument; `hz` / `capo` go to the manifest instrument. Returns { score, midiFile, tickLookup, extractor, endTime, tracks }.
 */
export function importIntoStore(gpBytes, meta, audioIndexes, { hz = 440, capo = 0 } = {}) {
  const settings = new at.Settings();
  const score = at.importer.ScoreLoader.loadScoreFromBytes(gpBytes, settings);
  const { midiFile, tickLookup } = buildTickLookup(score, settings);
  const extractor = new ScoreDataExtractor();

  const beats = extractor.extractBeats(score, tickLookup);
  const measures = extractor.extractMeasures(score, tickLookup);
  const endTime = extractor.ticksToSeconds(tickLookup.masterBars.at(-1).end, tickLookup);

  projectStore.clear?.();
  projectStore.updateMeta({ ...meta, seconds: String(Math.ceil(endTime)) });

  const tracks = [];
  score.tracks.forEach((track) => {
    const type = resolveInstrumentTypeFromTrack(track);
    const tuning = extractor.extractTuning(track);
    const notes = fixMidiNotes(extractor.extractNotes(track, score, tickLookup, tuning, null), tuning);
    projectStore.addInstrument(type, notes, [], tuning, measures, hz, capo, track.name, [], audioIndexes);
    tracks.push({ track, notes });
  });
  projectStore.initializeBeatsIfEmpty(beats);
  return { score, settings, midiFile, tickLookup, extractor, endTime, tracks };
}

/**
 * Write the .sngzip from projectStore: manifest, stems (entry order = audios[] order), preview, the score file,
 * notes{i}.json, sheet{i}_{j}.png + sheet{i}.json (instrument i = score track i, rendered with src/services/sheet).
 * `stems`: [{ entry: 'audio0.ogg', name, bytes }].
 */
export async function writeSongZip(outFile, { stems, previewBytes, scoreFileName, scoreBytes }) {
  for (const stem of stems) projectStore.addAudio(null, stem.name);
  projectStore.setScoreFile({ name: scoreFileName }, scoreFileName);

  // Sheet music: one score track per instrument (importIntoStore).
  const settings = new at.Settings();
  const score = at.importer.ScoreLoader.loadScoreFromBytes(scoreBytes, settings);
  const { tickLookup } = buildTickLookup(score, settings);
  const extractor = new ScoreDataExtractor();
  const sheetPages = [];
  for (const [index, instrument] of projectStore.getInstruments().entries()) {
    const result = await rebuildArrangementSheet({
      score,
      tickCache: tickLookup,
      ticksToSeconds: (tick, cache) => extractor.ticksToSeconds(tick, cache),
      instrument,
      notes: instrument.notes,
      trackIndexes: [index],
      render: renderSheetNode,
    });
    instrument.sheets = (result.sheets ?? []).map((sheet) => ({ width: sheet.width, height: sheet.height }));
    instrument.sheetLayout = result.layout;
    instrument.scoreTracks = result.trackIndexes;
    sheetPages.push(result.sheets ?? []);
  }

  const manifest = projectStore.getSaveObject();
  // Entry order matters: the game collects audio* stems in zip entry order.
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  for (const stem of stems) zip.file(stem.entry, stem.bytes);
  if (previewBytes) zip.file('preview.mp3', previewBytes);
  zip.file(scoreFileName, scoreBytes);
  projectStore.getInstruments().forEach((instrument, index) => {
    zip.file(`notes${index}.json`, JSON.stringify({
      notes: instrument.notes,
      notesOriginal: instrument.notesOriginal,
      measures: instrument.measures,
    }, null, 2));
    sheetPages[index].forEach((sheet, page) => zip.file(`sheet${index}_${page}.png`, sheet.image));
    if (instrument.sheetLayout) zip.file(`sheet${index}.json`, JSON.stringify(instrument.sheetLayout));
  });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
}
