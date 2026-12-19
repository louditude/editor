#!/bin/bash
# The audio-only FFmpeg inside the Linux Full build (deb, AppImage): the same FFmpeg, LAME and feature list as
# build-ffmpeg.sh (read from it, so the two cannot drift), built natively on an x86_64 Linux with gcc and
# linked fully static: no libc version to match on the user's distro. LGPL as there (no --enable-gpl).
# Run on Linux, from the repository's root: third-party/ffmpeg/build-ffmpeg-linux.sh.
# Needs gcc, make, nasm. The result replaces linux-x64/ffmpeg next to this file.
# Docs: docs/reference/third-party-licences.md.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
# FFmpeg writes the folder it was built in into the program: a neutral one, not somebody's home folder.
work="${FFMPEG_BUILD_DIR:-/tmp/ffmpeg-build}"
jobs="$(nproc)"

eval "$(grep -E '^(FFMPEG|LAME)_(VERSION|SHA)=' "$here/build-ffmpeg.sh")"
eval "$(sed -n '/^FEATURES=(/,/^)/p' "$here/build-ffmpeg.sh")"

# The sources build-ffmpeg.sh keeps next to it (source/), checked against its hashes
echo "$FFMPEG_SHA  $here/source/ffmpeg-$FFMPEG_VERSION.tar.xz" | sha256sum -c - >/dev/null
echo "$LAME_SHA  $here/source/lame-$LAME_VERSION.tar.gz" | sha256sum -c - >/dev/null

prefix="$work/linux-x64/prefix"
rm -rf "$work/linux-x64"
mkdir -p "$work/linux-x64"
tar xf "$here/source/lame-$LAME_VERSION.tar.gz" -C "$work/linux-x64"
tar xf "$here/source/ffmpeg-$FFMPEG_VERSION.tar.xz" -C "$work/linux-x64"

(cd "$work/linux-x64/lame-$LAME_VERSION"
  ./configure --prefix="$prefix" --enable-static --disable-shared --disable-frontend --disable-decoder --disable-gtktest
  make -j"$jobs" install)

(cd "$work/linux-x64/ffmpeg-$FFMPEG_VERSION"
  ./configure --prefix="$prefix" "${FEATURES[@]}" \
    --extra-cflags="-I$prefix/include" --extra-ldflags="-L$prefix/lib -static" --pkg-config-flags=--static
  make -j"$jobs")

mkdir -p "$here/linux-x64"
strip -o "$here/linux-x64/ffmpeg" "$work/linux-x64/ffmpeg-$FFMPEG_VERSION/ffmpeg"
ls -la "$here/linux-x64/ffmpeg"
file "$here/linux-x64/ffmpeg"
"$here/linux-x64/ffmpeg" -hide_banner -L | head -3
