/**
 * Detection test suite (game T-135): songs x sounds x negative checks.
 *
 * Every song is one chart played by several synthesized sounds, one \section per sound, plus NEGATIVE sections
 * ("NEG <kind> / <sound>") where the chart stays the same but the audio is wrong (a semitone off, silence, another
 * chord). The game's `DetectTest` expects 100 % in the normal sections and 0 % in NEG sections.
 *
 * alphaTex reminders: string 1 = high e, the last string = lowest; `x.s` = dead note; note effects go right after
 * the note (`5.3{h}`), beat effects after an explicit duration (`12.1.8{tt}`).
 */

/** Sounds: General MIDI programs of the sonivox soundfont (0-based); `drive` adds a tanh fuzz after the synth. */
export const GUITAR_SOUNDS = {
  nylon: { name: 'Nylon', program: 24 },
  steel: { name: 'Steel', program: 25 },
  jazz: { name: 'Jazz', program: 26 },
  clean: { name: 'Clean', program: 27 },
  overdrive: { name: 'Overdrive', program: 29 },
  distortion: { name: 'Distortion', program: 30 },
  fuzz: { name: 'Clean+Fuzz', program: 27, drive: 12 },
};
export const BASS_SOUNDS = {
  acoustic: { name: 'Acoustic bass', program: 32 },
  finger: { name: 'Finger bass', program: 33 },
  pick: { name: 'Pick bass', program: 34 },
  fretless: { name: 'Fretless', program: 35 },
  slap: { name: 'Slap bass', program: 36 },
  synth: { name: 'Synth bass', program: 38 },
  fuzz: { name: 'Bass+Fuzz', program: 33, drive: 8 },
};

const G = GUITAR_SOUNDS;
const B = BASS_SOUNDS;
const ALL_GUITAR = [G.nylon, G.steel, G.jazz, G.clean, G.overdrive, G.distortion, G.fuzz];
const MAIN_GUITAR = [G.nylon, G.steel, G.clean, G.distortion, G.fuzz];
const ALL_BASS = [B.acoustic, B.finger, B.pick, B.fretless, B.slap, B.synth, B.fuzz];

const STANDARD = '(E4 B3 G3 D3 A2 E2)';
const BASS_STANDARD = '(G2 D2 A1 E1)';

const repeat = (pattern, count) => Array.from({ length: count }, (_, i) => pattern[i % pattern.length]);

// ---------------------------------------------------------------- negative audio transforms

/** Every fretted note one fret higher (a semitone off). Dead notes stay dead. */
export const semitoneUp = (item) => item.replace(/(^|[\s(])(\d+)\.(\d+)/g, (m, pre, fret, str) => `${pre}${Number(fret) + 1}.${str}`);
/** Another chord: every fret +5 (a fourth up). */
export const fourthUp = (item) => item.replace(/(^|[\s(])(\d+)\.(\d+)/g, (m, pre, fret, str) => `${pre}${Number(fret) + 5}.${str}`);
/** Nothing played (keeps an explicit beat duration). */
export const silence = (item) => {
  const explicit = item.match(/^\(?[\dx]+\.\d+\.(\d+)/);
  return explicit ? `r.${explicit[1]}` : 'r';
};

export const NEGATIVES = {
  semitone: { name: 'semitone', transform: semitoneUp },
  silence: { name: 'silence', transform: silence },
  chord: { name: 'wrong chord', transform: fourthUp },
};
const NEG_SINGLE = [[NEGATIVES.semitone, G.clean], [NEGATIVES.semitone, G.distortion], [NEGATIVES.silence, G.clean]];
const NEG_CHORD = [...NEG_SINGLE, [NEGATIVES.chord, G.clean], [NEGATIVES.chord, G.distortion]];
const NEG_SILENCE_ONLY = [[NEGATIVES.silence, G.clean]];
const NEG_BASS = [[NEGATIVES.semitone, B.finger], [NEGATIVES.semitone, B.fuzz], [NEGATIVES.silence, B.finger]];

// ---------------------------------------------------------------- chord shapes

const EM = '(0.1 0.2 0.3 2.4 2.5 0.6)';
const C = '(0.1 1.2 0.3 2.4 3.5)';
const GM = '(3.1 0.2 0.3 0.4 2.5 3.6)';
const D = '(2.1 3.2 2.3 0.4)';
const AM = '(0.1 1.2 2.3 2.4 0.5)';
const F_BARRE = '(1.1 1.2 2.3 3.4 3.5 1.6)';
const BM_BARRE = '(2.1 3.2 4.3 4.4 2.5)';
const A_BARRE5 = '(5.1 5.2 6.3 7.4 7.5 5.6)';
const DEAD6 = '(x.1 x.2 x.3 x.4 x.5 x.6)';

/**
 * Songs. id: file name part; title: "Detection Test - <title>"; duration + items: the chart of one section
 * (bars are filled with rests); sounds: one section each; negatives: [transform, sound] pairs.
 * Optional: tuning (alphaTex), capo, a4 (Hz, the audio is pitch-shifted to it), tempo, bass.
 */
export const SONGS = [
  // ---- basics
  { id: 'single-notes', title: 'Single notes', duration: ':4', sounds: ALL_GUITAR, negatives: NEG_SINGLE,
    items: ['3.6', '5.6', '7.6', '5.5', '7.5', '3.5', '5.4', '7.4', '2.4', '5.3', '7.3', '4.3', '5.2', '8.2', '6.2', '5.1'] },
  { id: 'fast-notes', title: 'Fast notes', duration: ':16', tempo: 110, sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['5.3', '7.3', '8.3', '7.3', '5.2', '7.2', '8.2', '7.2'], 32) },
  // very fast lines (owner: 160-220 BPM must hold up, also with input latency: mp.DetectLoopbackDelayMs)
  ...[160, 180, 200, 220].map((bpm) => ({
    id: `very-fast-${bpm}`, title: `Very fast ${bpm}`, duration: ':16', tempo: bpm,
    sounds: [G.nylon, G.clean, G.distortion, G.fuzz], negatives: [[NEGATIVES.semitone, G.clean], [NEGATIVES.silence, G.clean]],
    items: repeat(['5.3', '7.3', '8.3', '5.3', '7.3', '8.3', '5.2', '7.2', '8.2', '7.2', '5.2', '8.3', '7.3', '5.3', '7.4', '5.4'], 48),
  })),
  { id: 'fast-chugs-200', title: 'Fast chugs 200', duration: ':8', tempo: 200,
    sounds: [G.clean, G.overdrive, G.distortion, G.fuzz], negatives: [[NEGATIVES.semitone, G.distortion], [NEGATIVES.silence, G.clean]],
    items: repeat(['(2.4 2.5 0.6)', '(2.4 2.5 0.6)', '0.6', '0.6', '(5.4 5.5 3.6)', '(5.4 5.5 3.6)', '0.6', '(3.4 3.5 1.6)'], 32) },
  { id: 'sustain', title: 'Sustained notes', duration: ':1', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: ['5.3', '7.2', '3.5', '9.4'] },
  { id: 'open-strings', title: 'Open strings', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['0.6', '0.5', '0.4', '0.3', '0.2', '0.1'], 12) },
  { id: 'high-frets', title: 'High frets', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: ['12.1', '15.1', '17.1', '14.2', '17.2', '19.1', '15.3', '17.3', '20.1', '22.1', '19.2', '12.4'] },
  { id: 'low-strings', title: 'Low strings', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: ['0.6', '1.6', '3.6', '5.6', '0.5', '2.5', '3.5', '5.5', '1.6', '2.6', '4.6', '7.6'] },
  // ---- chords
  { id: 'chords', title: 'Chords', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_CHORD,
    items: repeat([EM, EM, C, C, GM, GM, D, D, AM, AM], 12) },
  { id: 'barre-chords', title: 'Barre chords', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_CHORD,
    items: repeat([F_BARRE, F_BARRE, BM_BARRE, BM_BARRE, A_BARRE5, A_BARRE5], 12) },
  { id: 'power-chords', title: 'Power chords', duration: ':8', sounds: ALL_GUITAR, negatives: NEG_CHORD,
    items: repeat(['(2.4 2.5 0.6)', '(2.4 2.5 0.6)', '(2.3 2.4 0.5)', '(2.3 2.4 0.5)', '(5.4 5.5 3.6)', '(5.4 5.5 3.6)', '(7.4 7.5 5.6)', '(7.4 7.5 5.6)'], 16) },
  { id: 'double-stops', title: 'Double stops', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_CHORD,
    items: repeat(['(5.2 5.1)', '(7.2 7.1)', '(8.3 7.2)', '(10.3 10.2)'], 12) },
  // ---- mutes
  { id: 'dead-notes', title: 'Dead notes', duration: ':8', sounds: MAIN_GUITAR, negatives: NEG_SILENCE_ONLY,
    items: repeat(['x.6', 'x.6', 'x.5', 'x.5', 'x.4', 'x.4', 'x.3', 'x.3'], 16) },
  { id: 'dead-chords', title: 'Dead chords', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_SILENCE_ONLY,
    items: repeat([DEAD6, EM, DEAD6, DEAD6], 12) },
  { id: 'palm-mute', title: 'Palm mute', duration: ':8', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['0.6{pm}', '0.6{pm}', '0.6{pm}', '0.6{pm}', '2.5{pm}', '2.5{pm}', '3.5{pm}', '3.5{pm}'], 16) },
  // ---- legato
  { id: 'hammer-on', title: 'Hammer-on', duration: ':8', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['5.3{h}', '7.3', '5.2{h}', '8.2', '7.4{h}', '9.4', '5.3{h}', '7.3'], 16) },
  { id: 'pull-off', title: 'Pull-off', duration: ':8', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['7.3{h}', '5.3', '8.2{h}', '5.2', '9.4{h}', '7.4', '8.3{h}', '7.3'], 16) },
  { id: 'slide', title: 'Legato slide', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['5.3{sl}', '7.3', '7.2{sl}', '5.2', '3.4{sl}', '5.4'], 12) },
  { id: 'shift-slide', title: 'Shift slide', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['5.3{ss}', '7.3', '7.2{ss}', '5.2', '3.4{ss}', '5.4'], 12) },
  { id: 'slide-out', title: 'Slide out', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['12.3{sod}', '12.2{sou}', '9.4{sod}', '10.3{sou}'], 12) },
  // ---- pitch techniques
  { id: 'bend', title: 'Bends', duration: ':2', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['7.3{b (0 2)}', '7.3{b (0 4)}', '8.2{b (0 4)}', '5.2{b (0 2)}'], 8) },
  { id: 'bend-release', title: 'Bend release', duration: ':2', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['7.3{b (0 4 4 0)}', '8.2{b (0 4 0)}', '7.3{b (4 4)}', '7.3{b (4 0)}'], 8) },
  { id: 'vibrato', title: 'Vibrato', duration: ':2', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['7.2{v}', '9.3{v}', '5.1{vw}', '7.4{vw}'], 8) },
  { id: 'natural-harmonic', title: 'Natural harmonics', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_SILENCE_ONLY,
    items: repeat(['12.1{nh}', '12.2{nh}', '12.3{nh}', '7.3{nh}', '5.4{nh}', '7.2{nh}'], 12) },
  { id: 'pinch-harmonic', title: 'Pinch harmonics', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_SILENCE_ONLY,
    items: repeat(['5.3{ph}', '7.4{ph}', '5.2{ph}', '7.3{ph}'], 12) },
  { id: 'tapping', title: 'Tapping', duration: ':8', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['12.1.8{tt}', '8.1.8{tt}', '12.2.8{tt}', '10.2.8{tt}'], 16) },
  { id: 'tremolo', title: 'Tremolo picking', duration: ':4', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: repeat(['7.2{tp 16}', '5.2{tp 16}', '7.3{tp 16}', '5.3{tp 16}'], 12) },
  // ---- tunings, capo, detune
  { id: 'drop-d', title: 'Drop D riff', duration: ':8', tuning: '(E4 B3 G3 D3 A2 D2)', sounds: MAIN_GUITAR, negatives: NEG_CHORD,
    items: repeat(['(0.4 0.5 0.6)', '(0.4 0.5 0.6)', '(3.4 3.5 3.6)', '(3.4 3.5 3.6)', '(5.4 5.5 5.6)', '(5.4 5.5 5.6)', '0.6', '0.6'], 16) },
  { id: 'eb-standard', title: 'Eb standard', duration: ':4', tuning: '(D#4 A#3 F#3 C#3 G#2 D#2)', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: ['0.6', '3.6', '5.6', '3.5', '5.5', '7.5', '5.4', '7.4', EM, C, GM, D] },
  { id: 'd-standard', title: 'D standard', duration: ':4', tuning: '(D4 A3 F3 C3 G2 D2)', sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: ['0.6', '2.6', '3.6', '5.6', '0.5', '2.5', '3.5', '5.5', '(0.4 0.5 0.6)', '(2.4 2.5 0.6)', '(0.4 0.5 0.6)', '(2.4 2.5 0.6)'] },
  { id: 'capo-2', title: 'Capo 2', duration: ':4', capo: 2, sounds: MAIN_GUITAR, negatives: NEG_CHORD,
    items: [EM, EM, C, C, GM, D, '0.6', '2.5', '0.4', '2.4', '3.2', '0.1'] },
  { id: 'capo-5', title: 'Capo 5', duration: ':4', capo: 5, sounds: MAIN_GUITAR, negatives: NEG_CHORD,
    items: [AM, AM, EM, D, '0.3', '2.3', '0.2', '1.2', '3.2', '0.1', '5.3{sl}', '7.3'] },
  { id: 'a432', title: 'Tuned to A432', duration: ':4', a4: 432, sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: ['3.6', '5.6', '7.6', '5.5', '7.5', '5.4', '7.4', '5.3', EM, C, GM, D] },
  { id: 'a446', title: 'Tuned to A446', duration: ':4', a4: 446, sounds: MAIN_GUITAR, negatives: NEG_SINGLE,
    items: ['3.6', '5.6', '7.6', '5.5', '7.5', '5.4', '7.4', '5.3', EM, C, GM, D] },
  // ---- combinations
  { id: 'mixed-riff', title: 'Mixed riff', duration: ':8', tempo: 100, sounds: ALL_GUITAR, negatives: NEG_SINGLE,
    items: ['0.6{pm}', '0.6{pm}', '3.6', '5.6{h}', '7.6', '0.6{pm}', '5.5{sl}', '7.5', '(2.4 2.5 0.6)', '(2.4 2.5 0.6)', 'x.6', '7.3{b (0 4)}', '5.3', '7.2{v}', '(0.1 0.2 0.3 2.4 2.5 0.6)', 'r'] },
  // ---- bass
  { id: 'bass-notes', title: 'Bass notes', bass: true, duration: ':4', tuning: BASS_STANDARD, sounds: ALL_BASS, negatives: NEG_BASS,
    items: ['0.4', '3.4', '5.4', '7.4', '0.3', '2.3', '5.3', '7.3', '0.2', '2.2', '4.2', '5.1'] },
  { id: 'bass-fast', title: 'Bass eighths', bass: true, duration: ':8', tuning: BASS_STANDARD, sounds: ALL_BASS, negatives: NEG_BASS,
    items: repeat(['0.4', '0.4', '12.4', '0.4', '3.4', '3.4', '5.3', '3.4'], 16) },
  { id: 'bass-techniques', title: 'Bass techniques', bass: true, duration: ':8', tuning: BASS_STANDARD, sounds: ALL_BASS, negatives: NEG_BASS,
    items: ['5.3{h}', '7.3', '7.2{h}', '5.2', '3.4{sl}', '5.4', 'x.4', 'x.3', '0.4{pm}', '0.4{pm}', '5.3{v}', '7.2', '(5.4 7.3)', '(5.4 7.3)', '0.4', 'r'] },
];
