/**
 * Light blocks (src/utils/lights.js, docs/formats/lighting.md): the lookup, the fade from the block before, the
 * normalize, the song's colours. The same numbers as the game's tests Louditude.Lighting.Blocks.* (game repo,
 * Source/Louditude/Private/Tests/LightBlockTests.cpp): the LIGHTS lanes draw what the lamps will do.
 * Run: npm run test:lights
 */
import {
  createDefaultLights,
  evalLightTrack,
  findLightBlock,
  flattenBeats,
  blockModulation,
  lightBlockFadeIn,
  normalizeLights,
  recolorLights,
  replaceLightColor,
  usedLightColors,
  trimLightBlocks,
} from '../src/utils/lights.js';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
const nearRgb = (a, b) => a.length === 3 && a.every((c, i) => near(c, b[i]));
const block = (start, end, color, brightness = 1, fade = 0) => ({ start, end, color, source: 'constant', source_param: '0', brightness, fade });

// Find
{
  const blocks = [block(2, 5, '#FF0000'), block(5, 8, '#00FF00'), block(10, null, '#0000FF')];
  assert(findLightBlock(blocks, 1) === -1, 'before the first block: dark');
  assert(findLightBlock(blocks, 2) === 0, 'a block starts at its start');
  assert(findLightBlock(blocks, 5) === 1, 'its end belongs to the next block');
  assert(findLightBlock(blocks, 9) === -1, 'in a gap: dark');
  assert(findLightBlock(blocks, 500) === 2, 'a block without an end lasts');
  assert(findLightBlock([], 1) === -1, 'no blocks');
}

// Fade
{
  const blocks = [block(0, 4, '#FF0000'), block(4, 8, '#0000FF', 1, 2), block(10, 12, '#FF0000', 0.5, 1)];
  const half = lightBlockFadeIn(blocks, 1, 5);
  assert(near(half.amount, 0.5) && half.from === 0, `halfway, from the block before: ${JSON.stringify(half)}`);
  assert(lightBlockFadeIn(blocks, 1, 6.5).amount === 1, 'after the fade');
  assert(lightBlockFadeIn(blocks, 2, 10.25).from === -1, 'after a gap it fades from dark');
  assert(lightBlockFadeIn(blocks, 0, 0).amount === 1, 'no fade: at once');

  assert(nearRgb(evalLightTrack(blocks, 1), [1, 0, 0]), 'red block');
  assert(nearRgb(evalLightTrack(blocks, 4.5), [0.75, 0, 0.25]), `a quarter into red -> blue: ${evalLightTrack(blocks, 4.5)}`);
  assert(nearRgb(evalLightTrack(blocks, 7), [0, 0, 1]), 'blue after the fade');
  assert(nearRgb(evalLightTrack(blocks, 9), [0, 0, 0]), 'dark in the gap');
  assert(nearRgb(evalLightTrack(blocks, 10.5), [0.25, 0, 0]), 'from dark: half of the fade, half of 0.5');
  assert(nearRgb(evalLightTrack(blocks, 12), [0, 0, 0]), 'dark after the last block');
  assert(nearRgb(evalLightTrack(blocks, -1), [0, 0, 0]), 'dark in the count-in');
}

// Normalize (the game's parse does the same)
{
  const lights = normalizeLights({
    primary: { blocks: [
      { start: 6, end: 9, color: '#0000ff', source: 'puls_bpm', source_param: '3', brightness: 1, fade: 5 },
      { start: 0, end: 8, color: '#FF0000', source: 'constant', source_param: '0', brightness: 2 },
      { start: 9, end: 9, color: '#00FF00' },
      { start: 12, color: '#00FF00', source: 'puls' },
    ] },
    secondary: { blocks: [] },
  });
  const p = lights.primary.blocks;
  assert(p.length === 3, `an empty block is dropped: ${p.length}`);
  assert(p[0].start === 0 && p[0].end === 6, 'sorted; an overlap ends at the next start');
  assert(p[0].brightness === 1 && p[0].color === '#FF0000', 'brightness clamped, colour upper case');
  assert(p[1].fade === 3 && p[1].source === 'puls_bpm' && p[1].source_param === '3', 'fade no longer than the block');
  assert(p[2].end === null && p[2].brightness === 0.75, 'no end: to the end of the song; default brightness');
  assert(lights.secondary.blocks.length === 0, 'an empty channel stays dark');
  assert(lights.accent.blocks.length === 1, 'a channel without blocks gets the default');
  assert(!('palette' in lights), 'no stored palette');
  const old = normalizeLights({ primary: { color: '#FF0000', color_timeline: [{ time: 0 }] } });
  assert(old.primary.blocks.length === 1, 'the old cue format becomes the defaults');
}

// puls_bpm on the beat grid: full right after the attack, gated to the downbeat
{
  const beats = flattenBeats([{ data: [0, 1, 2, 3] }, { data: [4, 5, 6, 7] }]);
  const onBeat = { source: 'puls_bpm', source_param: '0' };
  const downbeat = { source: 'puls_bpm', source_param: '3' };
  assert(near(blockModulation(onBeat, 1.06, beats), 0.94), `every beat: ${blockModulation(onBeat, 1.06, beats)}`);
  assert(blockModulation(downbeat, 1.5, beats) === 0, 'beat 2 is not a downbeat');
  assert(near(blockModulation(downbeat, 4.5, beats), 0.5), 'the downbeat of bar 2, halfway');
  assert(blockModulation(onBeat, -0.5, beats) === 0, 'before the grid');
}

// The song's colours are the blocks' colours; recolour by place; replace one colour everywhere
{
  const lights = createDefaultLights(['#111111', '#222222', '#333333']);
  lights.primary.blocks.push({ ...lights.primary.blocks[0], start: 30, color: '#ABCDEF' });
  lights.primary.blocks[0].end = 30;
  lights.accent.blocks[0].color = '#111111';
  assert(JSON.stringify(usedLightColors(lights)) === '["#111111","#ABCDEF","#222222"]', `used colours: ${usedLightColors(lights)}`);
  const recolored = recolorLights(lights, ['#AA0000', '#00AA00']);
  assert(recolored.primary.blocks[0].color === '#AA0000' && recolored.accent.blocks[0].color === '#AA0000', 'the first colour follows everywhere');
  assert(recolored.primary.blocks[1].color === '#00AA00', 'the second colour follows');
  assert(recolored.secondary.blocks[0].color === '#222222', 'a colour past the new list stays');
  const replaced = replaceLightColor(lights, '#111111', '#fedcba');
  assert(replaced.primary.blocks[0].color === '#FEDCBA' && replaced.accent.blocks[0].color === '#FEDCBA', 'replaced in every lane');
  assert(replaced.primary.blocks[1].color === '#ABCDEF' && !usedLightColors(replaced).includes('#111111'), 'other colours stay; the old one is gone');
}

// Trim
{
  const { lights, blocks } = trimLightBlocks({ primary: { blocks: [block(0, 20, '#FF0000', 1, 15), block(20, null, '#FF0000')] } }, 10);
  assert(blocks === 1 && lights.primary.blocks[0].end === 10 && lights.primary.blocks[0].fade === 10, `trim: ${JSON.stringify(lights)}`);
}

console.log('lights: all checks passed');

// Editing on the lanes
import('../src/utils/lights.js').then(({ splitLightBlock, moveLightBlock, resizeLightBlock, addLightBlock, lightGapAround }) => {
  const blocks = [block(0, 10, '#FF0000', 1, 2), block(10, 20, '#00FF00'), block(30, null, '#0000FF')];
  const split = splitLightBlock(blocks, 5);
  assert(split.index === 1 && split.blocks.length === 4 && split.blocks[0].end === 5 && split.blocks[1].start === 5 && split.blocks[1].fade === 0, 'split');
  assert(splitLightBlock(blocks, 25) === null, 'no split in a gap');
  const moved = moveLightBlock(blocks, 1, 25);
  assert(moved[1].start === 20 && moved[1].end === 30, `a move stops at the next block: ${JSON.stringify(moved[1])}`);
  const open = moveLightBlock(blocks, 2, 25);
  assert(open[2].start === 25 && open[2].end === null, 'an open block keeps no end');
  const wider = resizeLightBlock(blocks, 1, 'end', 40);
  assert(wider[1].end === 30, 'an end stops at the next block');
  const shorter = resizeLightBlock(blocks, 0, 'end', 1);
  assert(shorter[0].end === 1 && shorter[0].fade === 1, 'a fade fits the shorter block');
  const added = addLightBlock(blocks, 28, 22, blocks[1]);
  assert(added.index === 2 && added.blocks[2].start === 22 && added.blocks[2].end === 28 && added.blocks[2].color === '#00FF00', 'add in a gap');
  assert(addLightBlock(blocks, 5, 8) === null, 'no add inside a block');
  assert(JSON.stringify(lightGapAround(blocks, 25)) === '{"from":20,"to":30}', 'the gap');
  console.log('lights: editing checks passed');
});
import('../src/utils/lights.js').then(({ moveLightBoundary, lightBlocksTouch }) => {
  const blocks = [block(0, 10, '#FF0000', 1, 8), block(10, 20, '#00FF00', 1, 9)];
  assert(lightBlocksTouch(blocks, 0) && !lightBlocksTouch(blocks, 1), 'touching blocks');
  const moved = moveLightBoundary(blocks, 0, 4);
  assert(moved[0].end === 4 && moved[1].start === 4 && moved[0].fade === 4 && moved[1].fade === 9, `boundary: ${JSON.stringify(moved)}`);
  console.log('lights: boundary checks passed');
});
