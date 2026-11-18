/**
 * The preset editor's effect registry (docs/effects.json) against what it has to show:
 * - every effect and parameter of the guitar / bass templates (src/songsterr/tones.js) is a known effect and knob, so
 *   the Part dialog never shows "Unknown effect" for a factory preset;
 * - with the game checked out around this repo, every effect the game registers
 *   (../Source/Louditude/Private/UI/GameControllerEffectRegistration.cpp) is in the registry and none is extra.
 *
 *   node tests/effects-registry.js
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTemplateCode, toneTemplatesFor } from '../src/songsterr/tones.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const effects = JSON.parse(fs.readFileSync(path.join(root, 'docs/effects.json'), 'utf8'));
const knobsById = new Map(effects.map((e) => [e.Key.replace(/^Effect_/, 'DspEffect_'), e.Knobs.map((k) => k.Key.split('_').pop())]));

// Knob keys are Effect_<Name>_<Param>, indices run 0..n-1
for (const effect of effects) {
  effect.Knobs.forEach((knob, index) => {
    assert.ok(knob.Key.startsWith(`${effect.Key}_`), `${knob.Key} belongs to ${effect.Key}`);
    assert.equal(knob.Index, index, `${knob.Key} index`);
  });
}

// The templates
for (const kind of ['guitar', 'bass']) {
  const templates = toneTemplatesFor(kind);
  assert.ok(templates.length > 0, `${kind} has templates`);
  for (const template of templates) {
    for (const element of JSON.parse(buildTemplateCode(template.key)).Elements) {
      const knobs = knobsById.get(element.ID);
      assert.ok(knobs, `${template.name}: ${element.ID} is in effects.json`);
      for (const param of Object.keys(element.EffectsParams.DSPParams)) {
        assert.ok(knobs.includes(param), `${template.name}: ${element.ID} has the knob ${param}`);
      }
    }
  }
}
assert.deepEqual(toneTemplatesFor('guitar').map((t) => t.name),
  ['Clean', 'Clean (neck)', 'Drive', 'Distortion', 'Fuzz', 'Acoustic', 'Ambient', 'Tremolo']);
assert.deepEqual(toneTemplatesFor('bass').map((t) => t.name), ['Bass', 'Bass (pick)', 'Bass (drive)']);

// The game's registry, when the game repo is around (the editor repo alone skips it)
const registration = path.join(root, '..', 'Source/Louditude/Private/UI/GameControllerEffectRegistration.cpp');
if (fs.existsSync(registration)) {
  const game = [...fs.readFileSync(registration, 'utf8').matchAll(/\.(DspEffect_\w+)"\)/g)].map((m) => m[1]);
  assert.ok(game.length > 50, 'the game registration file still lists the effects this way');
  assert.deepEqual(game.filter((id) => !knobsById.has(id)), [], 'game effects missing from effects.json');
  assert.deepEqual([...knobsById.keys()].filter((id) => !game.includes(id)), [], 'effects.json effects the game does not register');
  console.log(`effects-registry: ${effects.length} effects, the game registers the same ${game.length}`);
} else {
  console.log(`effects-registry: ${effects.length} effects (game repo not found, its registry not compared)`);
}
console.log('effects-registry: ok');
