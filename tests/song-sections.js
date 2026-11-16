/**
 * Song sections, lights from sections, preset blocks, and the sync-point warp of lights and preset switches
 * (src/utils/songSections.js, src/utils/presetBlocks.js, lightsFromSections in src/utils/lights.js;
 * docs/flows/lighting-authoring.md, docs/flows/preset-lanes.md).
 * Run: npm run test:song-sections
 */
import { isChorusSection, mapLightTimes, mapPresetTimes, songSections, unsyncMap } from '../src/utils/songSections.js';
import { LIGHT_CHANNELS, createDefaultLights, lightsFromSections } from '../src/utils/lights.js';
import {
  movePresetSwitch,
  presetBlocks,
  presetBlocksAtSections,
  presetsFromBlocks,
  removePresetBlocks,
  setPresetOfBlocks,
  splitPresetBlock,
} from '../src/utils/presetBlocks.js';
import { rescaleTime } from '../src/utils/timeScaling.js';

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}: ${error.message}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const json = (value) => JSON.stringify(value);

const group = (time, section) => ({ time, originalTime: time, g: [], ...(section ? { section } : {}) });

check('chorus names', () => {
  assert(isChorusSection('[C] Chorus') && isChorusSection('Refrain 2'), 'chorus');
  assert(!isChorusSection('Pre-Chorus') && !isChorusSection('Post Chorus') && !isChorusSection('Verse'), 'not chorus');
});

check('sections: a marked bar is one start, all parts together', () => {
  // The score marks every group of the first bar; the lead comes in at the chorus, the rhythm part plays from the top
  const lead = { notes: [group(20, 'Chorus'), group(20.5, 'Chorus'), group(22), group(30, 'Outro')] };
  const rhythm = { notes: [group(2, 'Intro'), group(2.4, 'Intro'), group(5), group(10, 'Verse'), group(10.3, 'Verse'), group(15), group(20.02, 'Chorus'), group(25), group(30, 'Outro')] };
  const sections = songSections([lead, rhythm]);
  assert(json(sections.map((s) => [s.start, s.end, s.name, s.chorus])) === json([[0, 10, 'Intro', false], [10, 20, 'Verse', false], [20, 30, 'Chorus', true], [30, null, 'Outro', false]]), json(sections));
  // Two sections back to back with different names, and a name again after an unmarked group
  const back = songSections([{ notes: [group(0, 'A'), group(1, 'B'), group(2), group(3, 'B')] }]);
  assert(json(back.map((s) => s.start)) === json([0, 1, 3]), json(back));
  assert(songSections([{ notes: [group(1), group(2)] }]).length === 0, 'no markers');
});

check('lights from sections: a block per section, primary and secondary swap in a chorus', () => {
  const sections = [
    { start: 0, end: 10, chorus: false },
    { start: 10, end: 20, chorus: true },
    { start: 20, end: null, chorus: false },
  ];
  const lights = lightsFromSections(createDefaultLights(), sections);
  const colors = (channel) => lights[channel].blocks.map((b) => b.color);
  LIGHT_CHANNELS.forEach((channel) => assert(lights[channel].blocks.length === 3, `${channel} blocks`));
  assert(json(colors('primary')) === json(['#F6C68D', '#FFFFFF', '#F6C68D']), json(colors('primary')));
  assert(json(colors('secondary')) === json(['#FFFFFF', '#F6C68D', '#FFFFFF']), json(colors('secondary')));
  assert(json(colors('accent')) === json(['#CF0031', '#CF0031', '#CF0031']), json(colors('accent')));
  assert(lights.primary.blocks[2].end === null && lights.primary.blocks[1].start === 10, 'times');
  assert(lights.primary.blocks.every((b) => b.fade === 0 && b.source === 'puls'), 'source kept, cuts');
  // Twice gives the same: the chorus swaps the colours of the section before it, not its own
  const again = lightsFromSections(lights, sections);
  assert(json(again) === json(lights), 'stable');
});

check('preset blocks from timestamps and back', () => {
  const presets = [{ name: 'Clean', timestamps: [0, 40] }, { name: 'Drive', timestamps: [20] }];
  const blocks = presetBlocks(presets);
  assert(json(blocks) === json([{ start: 0, end: 20, preset: 0 }, { start: 20, end: 40, preset: 1 }, { start: 40, end: null, preset: 0 }]), json(blocks));
  assert(json(presetsFromBlocks(presets, blocks).map((p) => p.timestamps)) === json([[0, 40], [20]]), 'round trip');
  assert(json(presetBlocks([{ name: 'A', timestamps: [] }])) === json([{ start: 0, end: null, preset: 0 }]), 'no switch = first preset from 0');
  assert(presetBlocks([]).length === 0, 'no presets');
});

check('preset block edits', () => {
  const blocks = presetBlocks([{ timestamps: [0, 40] }, { timestamps: [20] }]);
  const split = splitPresetBlock(blocks, 10, 60);
  assert(split.index === 1 && split.blocks.length === 4 && split.blocks[1].preset === 0 && split.blocks[0].end === 10, json(split));
  const moved = movePresetSwitch(blocks, 1, 50, 60);
  assert(near(moved[1].start, 40 - 0.05) && moved[0].end === moved[1].start, 'kept before the next switch');
  const removed = removePresetBlocks(blocks, [1]);
  assert(json(removed) === json([{ start: 0, end: 40, preset: 0 }, { start: 40, end: null, preset: 0 }]), json(removed));
  const firstGone = removePresetBlocks(blocks, [0]);
  assert(firstGone[0].start === 0 && firstGone[0].preset === 1, 'the next block takes the start');
  assert(removePresetBlocks(blocks, [0, 1, 2]).length === 1, 'one block stays');
  assert(setPresetOfBlocks(blocks, [0, 2], 1).every((b) => b.preset === 1), 'set preset');
});

check('preset switches at the song sections', () => {
  const blocks = presetBlocks([{ timestamps: [0] }, { timestamps: [20] }]);
  const out = presetBlocksAtSections(blocks, [{ start: 0 }, { start: 10 }, { start: 20 }, { start: 30 }]);
  assert(json(out.map((b) => [b.start, b.preset])) === json([[0, 0], [10, 0], [20, 1], [30, 1]]), json(out));
});

check('a sync-point move warps lights and preset switches like the notes', () => {
  const borders = { leftBorder: 10, rightBorder: 30, oldStart: 20, newStart: 22 };
  const move = (time) => (time <= 0.001 ? time : rescaleTime(time, borders, -9999999, 9999999));
  const lights = { primary: { blocks: [{ start: 0, end: 15, color: '#FFFFFF', fade: 3 }, { start: 15, end: null, color: '#000000', fade: 0 }] } };
  const out = mapLightTimes(lights, ['primary'], move);
  assert(out.primary.blocks[0].start === 0 && near(out.primary.blocks[0].end, 16), json(out));
  assert(out.primary.blocks[1].end === null && near(out.primary.blocks[1].start, 16), 'open end stays');
  const presets = mapPresetTimes([{ name: 'A', timestamps: [0, 20, 25, 40] }], move);
  assert(json(presets[0].timestamps) === json([0, 22, 26, 40]), json(presets[0].timestamps));
});

check('clear sync: the way back through the notes', () => {
  const instruments = [{ notes: [{ time: 1, originalTime: 0 }, { time: 12, originalTime: 10 }, { time: 22, originalTime: 20 }] }];
  const back = unsyncMap(instruments);
  assert(near(back(12), 10) && near(back(17), 15) && near(back(30), 28) && near(back(0.5), 0), 'piecewise linear, shift outside');
  assert(unsyncMap([{ notes: [] }]) === null, 'no notes');
});

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log('all passed');
