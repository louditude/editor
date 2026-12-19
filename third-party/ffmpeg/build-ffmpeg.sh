#!/bin/bash
# The audio-only FFmpeg inside the Full installers: one universal Mac binary and one Windows exe.
# LGPL by construction: no --enable-gpl, --enable-version3 or --enable-nonfree, and LAME is the only
# outside library. Video is left out on purpose: the editor only reads audio and writes MP3 and PCM.
# Run on a Mac with Xcode; llvm-mingw (portable, downloaded here) builds the Windows exe, so nothing
# is installed. The results replace darwin-universal/ffmpeg and win32-x64/ffmpeg.exe next to this file.
# Docs: docs/reference/third-party-licences.md.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
# FFmpeg writes the folder it was built in into the program: a neutral one, not somebody's home folder.
work="${FFMPEG_BUILD_DIR:-/tmp/ffmpeg-build}"
jobs="$(sysctl -n hw.ncpu)"

FFMPEG_VERSION=7.1.2
FFMPEG_SHA=089bc60fb59d6aecc5d994ff530fd0dcb3ee39aa55867849a2bbc4e555f9c304
LAME_VERSION=3.100
LAME_SHA=ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e
MINGW_VERSION=20261020
MINGW_SHA=e9c13e4ede38e715003ffc674d4d00a1088df8235439d1f0c16188ff0704c17e

fetch() { # url sha256
  local file="$work/dl/${1##*/}"
  mkdir -p "$work/dl"
  [ -f "$file" ] || curl -fsSL -o "$file" "$1"
  echo "$2  $file" | shasum -a 256 -c - >/dev/null
}

fetch "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz" "$FFMPEG_SHA"
fetch "https://downloads.sourceforge.net/project/lame/lame/$LAME_VERSION/lame-$LAME_VERSION.tar.gz" "$LAME_SHA"
fetch "https://github.com/mstorsjo/llvm-mingw/releases/download/$MINGW_VERSION/llvm-mingw-$MINGW_VERSION-ucrt-macos-universal.tar.xz" "$MINGW_SHA"

mkdir -p "$here/source"
cp "$work/dl/ffmpeg-$FFMPEG_VERSION.tar.xz" "$work/dl/lame-$LAME_VERSION.tar.gz" "$here/source/"

mingw="$work/llvm-mingw-$MINGW_VERSION-ucrt-macos-universal"
[ -d "$mingw" ] || tar xf "$work/dl/${mingw##*/}.tar.xz" -C "$work"

FEATURES=(
  --disable-everything --disable-autodetect --disable-doc --disable-debug --disable-network
  --disable-ffplay --disable-ffprobe --disable-avdevice --disable-postproc --disable-swscale
  --enable-static --disable-shared --enable-libmp3lame
  --enable-protocol=fd,file,pipe
  --enable-demuxer=aac,ac3,aiff,ape,asf,caf,dts,eac3,flac,matroska,mov,mp3,ogg,pcm_f32le,tta,w64,wav,wv
  --enable-decoder=aac,aac_fixed,aac_latm,ac3,alac,ape,dca,eac3,flac,mp1,mp1float,mp2,mp2float,mp3,mp3float,opus,tta,vorbis,wavpack,wmalossless,wmapro,wmav1,wmav2
  --enable-decoder=adpcm_ima_wav,adpcm_ms,pcm_alaw,pcm_f32be,pcm_f32le,pcm_f64be,pcm_f64le,pcm_mulaw,pcm_s16be,pcm_s16le,pcm_s24be,pcm_s24le,pcm_s32be,pcm_s32le,pcm_s8,pcm_u8
  --enable-parser=aac,aac_latm,ac3,dca,flac,mpegaudio,opus,vorbis
  --enable-bsf=aac_adtstoasc,mp3_header_decompress
  --enable-encoder=libmp3lame,pcm_f32le,pcm_s16le
  --enable-muxer=adts,matroska,mp3,mp4,null,ogg,opus,pcm_f32le,wav,webm
  --enable-filter=aformat,afade,anull,aresample,atrim,volume,volumedetect
)

build() { # name lame-configure-args -- ffmpeg-configure-args
  local name="$1" prefix="$work/$1/prefix" lame_args=()
  shift
  while [ "$1" != "--" ]; do lame_args+=("$1"); shift; done
  shift

  rm -rf "$work/$name"
  mkdir -p "$work/$name"
  tar xf "$work/dl/lame-$LAME_VERSION.tar.gz" -C "$work/$name"
  tar xf "$work/dl/ffmpeg-$FFMPEG_VERSION.tar.xz" -C "$work/$name"

  (cd "$work/$name/lame-$LAME_VERSION"
    ./configure --prefix="$prefix" --enable-static --disable-shared --disable-frontend --disable-decoder --disable-gtktest "${lame_args[@]}"
    make -j"$jobs" install)

  (cd "$work/$name/ffmpeg-$FFMPEG_VERSION"
    ./configure --prefix="$prefix" "${FEATURES[@]}" \
      --extra-cflags="-I$prefix/include" --extra-ldflags="-L$prefix/lib" "$@"
    make -j"$jobs")
}

MAC_MIN=-mmacosx-version-min=11.0

CC="clang -arch x86_64 $MAC_MIN" build mac-x64 --host=x86_64-apple-darwin -- \
  --arch=x86_64 --cc="clang -arch x86_64" --extra-cflags="$MAC_MIN" --extra-ldflags="$MAC_MIN" --disable-x86asm

CC="clang -arch arm64 $MAC_MIN" build mac-arm64 --host=aarch64-apple-darwin -- \
  --enable-cross-compile --arch=aarch64 --target-os=darwin --cc="clang -arch arm64" \
  --extra-cflags="$MAC_MIN" --extra-ldflags="$MAC_MIN"

PATH="$mingw/bin:$PATH" CC=x86_64-w64-mingw32-clang build win-x64 --host=x86_64-w64-mingw32 -- \
  --enable-cross-compile --arch=x86_64 --target-os=mingw32 --cross-prefix=x86_64-w64-mingw32- \
  --cc=x86_64-w64-mingw32-clang --disable-x86asm --extra-ldflags=-static

mkdir -p "$here/darwin-universal" "$here/win32-x64"
strip -x "$work/mac-x64/ffmpeg-$FFMPEG_VERSION/ffmpeg" "$work/mac-arm64/ffmpeg-$FFMPEG_VERSION/ffmpeg"
lipo -create -output "$here/darwin-universal/ffmpeg" \
  "$work/mac-x64/ffmpeg-$FFMPEG_VERSION/ffmpeg" "$work/mac-arm64/ffmpeg-$FFMPEG_VERSION/ffmpeg"
codesign --force --sign - "$here/darwin-universal/ffmpeg"
"$mingw/bin/llvm-strip" -o "$here/win32-x64/ffmpeg.exe" "$work/win-x64/ffmpeg-$FFMPEG_VERSION/ffmpeg.exe"
cp "$work/mac-x64/ffmpeg-$FFMPEG_VERSION/COPYING.LGPLv2.1" "$here/"
cp "$work/mac-x64/lame-$LAME_VERSION/COPYING" "$here/LAME-COPYING"

ls -la "$here/darwin-universal/ffmpeg" "$here/win32-x64/ffmpeg.exe"
"$here/darwin-universal/ffmpeg" -hide_banner -L | head -3
