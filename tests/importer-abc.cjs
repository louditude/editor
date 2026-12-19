/**
 * The example importer's reading of ABC (importers/abc).
 *
 *   node tests/importer-abc.cjs
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

// The script as the frame runs it, only with `module` in reach; it is no file of this package's module system.
const scope = { module: {} }
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../importers/abc/importer.js'), 'utf8'), scope)
const { parse, timeline, toMusicXml } = scope.module.exports
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`)

const tune = parse(fs.readFileSync(path.join(__dirname, '../importers/abc/example.abc'), 'utf8'))
assert.equal(tune.title, 'Scale and Turn')
assert.equal(tune.fifths, 1)
assert.equal(tune.bars.length, 8, 'four bars, repeated')
assert.deepEqual([...tune.bars[0]].map((n) => n.midi), [67, 69, 71, 72])
assert.equal(tune.bars[1][2].midi, 78, 'F is sharp in G')
for (const bar of tune.bars) near(bar.reduce((sum, note) => sum + note.ticks, 0), 4 * 480)
const { barStarts, notes, end } = timeline(tune, 120)
assert.equal(barStarts.length, 8)
near(barStarts[1], 2)
near(end, 16)
assert.equal(notes.length, 2 * (4 + 4 + 8 + 5))

const accidentals = parse('X:1\nL:1/4\nK:Dm\n^c c =B B | c B, b\' z |]')
assert.equal(accidentals.fifths, -1)
assert.deepEqual([...accidentals.bars[0]].map((n) => n.midi), [73, 73, 71, 71], 'an accidental holds to the end of the bar')
assert.deepEqual([...accidentals.bars[1]].map((n) => n.midi), [72, 58, 94, undefined])
assert.equal(parse('X:1\nK:C\n').bars.length, 0)
assert.match(toMusicXml({ ...tune, title: '<b>&' }, 120), /&#60;b&#62;&#38;/)
console.log('importer-abc: all checks passed')
