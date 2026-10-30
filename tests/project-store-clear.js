/**
 * Regression: projectStore.clear() must reset beat grid and sync points so a
 * second import in the same session does not reuse the previous song's _beats.
 */
import { projectStore } from '../src/store/project.js';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function makeBeats(count) {
  return Array.from({ length: count }, (_, i) => ({
    data: [i * 2.5, i * 2.5 + 0.625, i * 2.5 + 1.25, i * 2.5 + 1.875],
  }));
}

function run() {
  projectStore.setBeats(makeBeats(78));
  projectStore.setBeatsOriginal(makeBeats(78));
  projectStore.addInstrument(1, [{ time: 0, g: [] }], [], [64, 59, 55, 50, 45, 40], [0, 2.5]);
  projectStore.setMultiSyncPoints([{ start: 0, reg: null }, { start: 195, reg: null }]);

  assert(projectStore.getBeats().length === 78, 'setup: expected 78 beats');
  assert(projectStore.getMultiSyncPoints().length === 2, 'setup: expected 2 sync points');

  projectStore.clear();

  assert(projectStore.getBeats().length === 0, 'clear() must empty _beats');
  assert(projectStore.getBeatsOriginal().length === 0, 'clear() must empty _beatsOriginal');
  assert(projectStore.getMultiSyncPoints().length === 0, 'clear() must empty _multiSyncPoints');
  assert(projectStore.getInstruments().length === 0, 'clear() must empty instruments');

  const newBeats = makeBeats(97);
  const initialized = projectStore.initializeBeatsIfEmpty(newBeats);
  assert(initialized === true, 'initializeBeatsIfEmpty must succeed after clear()');
  assert(projectStore.getBeats().length === 97, 'initializeBeatsIfEmpty must accept new beat grid');

  projectStore.clear();
  console.log('project-store-clear: OK');
}

run();
