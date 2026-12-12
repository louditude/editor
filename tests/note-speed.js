/**
 * A part's note speed on the game's 3D highway (src/utils/noteSpeed.js, game ADR 0121): 30..300 %, whole percents,
 * 100 % when missing, and the manifest field left out at 100 %.
 * Run: node tests/note-speed.js
 */
import assert from 'node:assert/strict';
import { NOTE_SPEED, normalizeNoteSpeed, serializeNoteSpeed } from '../src/utils/noteSpeed.js';

assert.equal(normalizeNoteSpeed(undefined), 1, 'an older package has no field: 100 %');
assert.equal(normalizeNoteSpeed(null), 1);
assert.equal(normalizeNoteSpeed('x'), 1, 'broken = 100 %');
assert.equal(normalizeNoteSpeed(0), 1, 'not positive = 100 %');
assert.equal(normalizeNoteSpeed(0.1), NOTE_SPEED.min, 'clamped to 30 %');
assert.equal(normalizeNoteSpeed(9), NOTE_SPEED.max, 'clamped to 300 %');
assert.equal(normalizeNoteSpeed(1.234), 1.23, 'whole percents');
assert.equal(normalizeNoteSpeed(1.3), 1.3);

assert.deepEqual(serializeNoteSpeed(1), {}, 'left out at 100 %');
assert.deepEqual(serializeNoteSpeed(undefined), {});
assert.deepEqual(serializeNoteSpeed(3), { noteSpeed: 3 });
assert.deepEqual(serializeNoteSpeed(0.3), { noteSpeed: 0.3 });

console.log('note-speed: all passed');
