/**
 * The preset editor's effect registry (docs/effects.json) against what it has to show:
 * - every effect and parameter of the guitar / bass templates (src/tones/templates.js) is a known effect and knob, so
 *   the Part dialog never shows "Unknown effect" for a factory preset;
 * - with the game checked out around this repo, every effect the game registers
 *   (../Source/Louditude/Private/UI/GameControllerEffectRegistration.cpp) is in the registry and none is extra, and the
 *   folded cabinets' aliases ("Aliases", game T-450) are the game's (../tools/ir-prep/generic_cabs.json).
 *
 *   npm run test:effects   (node --import ./tests/alias-register.mjs tests/effects-registry.js: the registry's "@/" import)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTemplateCode, toneTemplatesFor } from '../src/tones/templates.js';
import { resolveEffectAlias } from '../src/utils/effectsRegistry.js';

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
      // An old cabinet ID plays its Studio family (the templates keep the IDs they were tuned with)
      const id = resolveEffectAlias(element.ID)?.chainId ?? element.ID;
      const knobs = knobsById.get(id);
      assert.ok(knobs, `${template.name}: ${element.ID} is in effects.json`);
      for (const param of Object.keys(element.EffectsParams.DSPParams)) {
        assert.ok(knobs.includes(param), `${template.name}: ${element.ID} has the knob ${param}`);
      }
    }
  }
}
assert.deepEqual(toneTemplatesFor('guitar').map((t) => t.name),
  ['Clean', 'Clean (neck)', 'Drive', 'Distortion', 'Fuzz', 'Acoustic', 'Ambient', 'Tremolo', 'Lead']);
assert.deepEqual(toneTemplatesFor('bass').map((t) => t.name), ['Bass', 'Bass (pick)', 'Bass (drive)']);

// The game's registry, when the game repo is around (the editor repo alone skips it)
const registration = path.join(root, '..', 'Source/Louditude/Private/UI/GameControllerEffectRegistration.cpp');
if (fs.existsSync(registration)) {
  const game = [...fs.readFileSync(registration, 'utf8').matchAll(/\.(DspEffect_\w+)"\)/g)].map((m) => m[1]);
  assert.ok(game.length > 50, 'the game registration file still lists the effects this way');
  assert.deepEqual(game.filter((id) => !knobsById.has(id)), [], 'game effects missing from effects.json');
  assert.deepEqual([...knobsById.keys()].filter((id) => !game.includes(id)), [], 'effects.json effects the game does not register');
  console.log(`effects-registry: ${effects.length} effects, the game registers the same ${game.length}`);
  const cabs = JSON.parse(fs.readFileSync(path.join(root, '..', 'tools/ir-prep/generic_cabs.json'), 'utf8'));
  let aliasCount = 0;
  for (const family of Object.values(cabs.families)) {
    for (const [model, recorded] of (family.recorded || []).entries()) {
      assert.deepEqual(resolveEffectAlias(recorded.alias), { chainId: family.class, model }, `${recorded.alias} plays ${family.class} model ${model}`);
      assert.ok(!knobsById.has(recorded.alias), `${recorded.alias} is no effect of its own any more`);
      aliasCount += 1;
    }
  }
  console.log(`effects-registry: ${aliasCount} old cabinet IDs resolve to their Studio family, as in the game`);
} else {
  console.log(`effects-registry: ${effects.length} effects (game repo not found, its registry not compared)`);
}
console.log('effects-registry: ok');
