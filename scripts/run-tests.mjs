/** `npm test`: every tests/*.js in plain Node, one after the other. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tests = fs.readdirSync(path.join(root, 'tests')).filter((name) => name.endsWith('.js')).sort();
const failed = [];
for (const name of tests) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', './tests/alias-register.mjs', `tests/${name}`], { cwd: root, encoding: 'utf8' });
  console.log(`${status === 0 ? 'ok    ' : 'FAILED'} ${name}`);
  if (status !== 0) {
    failed.push(name);
    console.error(`${stdout}${stderr}`.trimEnd());
  }
}
console.log(failed.length ? `${failed.length} of ${tests.length} failed: ${failed.join(', ')}` : `${tests.length} tests passed`);
process.exit(failed.length ? 1 : 0);
