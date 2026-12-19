/**
 * Mac and Linux: the bundled FFmpeg becomes executable, also from a checkout that lost the bit (Windows keeps none).
 *
 * Windows: puts the app icon into the exe. electron-builder's own way (signAndEditExecutable) needs its
 * winCodeSign archive, and unpacking that fails without the symlink right (Developer Mode), so it stays off.
 */
const fs = require('fs');
const path = require('path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') {
    const contents = context.electronPlatformName === 'darwin' ? `${context.packager.appInfo.productFilename}.app/Contents/Resources` : 'resources';
    const ffmpeg = path.join(context.appOutDir, contents, 'ffmpeg', 'ffmpeg');
    if (fs.existsSync(ffmpeg)) fs.chmodSync(ffmpeg, 0o755);
    return;
  }
  const { Data, NtExecutable, NtExecutableResource, Resource } = require('resedit');
  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const iconFile = Data.IconFile.from(fs.readFileSync(path.join(__dirname, '..', 'build', 'icon.ico')));

  const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const resources = NtExecutableResource.from(exe);
  const [group] = Resource.IconGroupEntry.fromEntries(resources.entries);
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, iconFile.icons.map((icon) => icon.data));
  resources.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
};
