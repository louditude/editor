/**
 * macOS package: one universal app (Intel + Apple silicon), ad-hoc signed, in a DMG.
 *
 * electron-builder 25 cannot ad-hoc sign (identity "-" is looked up in the keychain), and its
 * universal merge leaves the main executable unsigned, which Apple silicon refuses to run. So:
 * build the app, `codesign --sign -` it, then make the DMG from that app (`--prepackaged`).
 * Run on a Mac with the app pack staged in .pack/app-pack (`npm run electron:pack:mac` stages it;
 * scripts/publish-editor.mjs sends a staged pack to MacBook Pro 2019 and runs only this).
 * EDITOR_VERSION overrides the package.json version. Docs: docs/architecture/updates.md.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { productName } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).build;
const out = path.join(root, 'release', 'mac');
const builder = path.join(root, 'node_modules', '.bin', 'electron-builder');
const run = (command, args) => execFileSync(command, args, { cwd: root, stdio: 'inherit' });
const common = ['--universal', '--publish', 'never', `-c.directories.output=${out}`];
if (process.env.EDITOR_VERSION) common.push(`-c.extraMetadata.version=${process.env.EDITOR_VERSION}`);

if (process.platform !== 'darwin') {
  console.error('pack-mac: run this on a Mac');
  process.exit(1);
}
if (!fs.existsSync(path.join(root, '.pack', 'app-pack', 'electron', 'main.cjs'))) {
  console.error('pack-mac: no app pack in .pack/app-pack (npm run pack:stage)');
  process.exit(1);
}
const ffmpeg = path.join(root, 'third-party', 'ffmpeg', 'darwin-universal', 'ffmpeg');
if (!fs.existsSync(ffmpeg)) {
  console.error('pack-mac: no bundled FFmpeg (third-party/ffmpeg/build-ffmpeg.sh)');
  process.exit(1);
}
// The publish tar comes from Windows, which keeps no executable bit.
fs.chmodSync(ffmpeg, 0o755);

fs.rmSync(out, { recursive: true, force: true });
run(builder, ['--mac', 'dir', ...common]);
const app = path.join(out, 'mac-universal', `${productName}.app`);
run('codesign', ['--force', '--deep', '--sign', '-', app]);
run('codesign', ['--verify', '--deep', '--strict', app]);
run(builder, ['--mac', 'dmg', ...common, '--prepackaged', app]);
