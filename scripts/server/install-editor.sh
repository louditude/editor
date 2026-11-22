#!/usr/bin/env bash
# Installs an editor publish uploaded to /tmp/louditude-editor on the VPS (run with sudo by
# scripts/publish-editor.mjs; docs/architecture/updates.md § Server).
#   install-editor.sh publish|rollback full|test VERSION
#   install-editor.sh light full VERSION      (publish-editor.mjs --light-only: the web editor alone)
# Order: blobs, installers, stable installer links, manifest (atomic), Light site, prune.
set -euo pipefail

ACTION=$1
CHANNEL=$2
VERSION=$3
SRC=/tmp/louditude-editor
DL=/srv/louditude/dl/editor
WEB=/var/www/louditude

[[ "$ACTION" =~ ^(publish|rollback|light)$ ]] || { echo "unknown action $ACTION" >&2; exit 1; }
[[ "$CHANNEL" =~ ^(full|test)$ ]] || { echo "unknown channel $CHANNEL" >&2; exit 1; }
[[ "$VERSION" =~ ^[0-9A-Za-z.+-]+$ ]] || { echo "bad version $VERSION" >&2; exit 1; }

# The new Light build goes live; the one it replaces stays as editor.prev.
swap_light() {
  rm -rf "$WEB/editor.new"
  cp -r "$SRC/light" "$WEB/editor.new"
  chmod -R u=rwX,go=rX "$WEB/editor.new"
  rm -rf "$WEB/editor.prev"
  [ -d "$WEB/editor" ] && mv "$WEB/editor" "$WEB/editor.prev"
  mv "$WEB/editor.new" "$WEB/editor"
}

# Light only: nothing is written under dl. (game ADR 0117: the Full edition has its own host).
if [ "$ACTION" = light ]; then
  [ -d "$SRC/light" ] || { echo "no light/ in the upload" >&2; exit 1; }
  swap_light
  rm -rf "$SRC"
  echo "installed: light $VERSION"
  exit 0
fi

install -d -m 755 "$DL" "$DL/files" "$DL/installers" "$DL/$CHANNEL" "$DL/$CHANNEL/history"

if [ -d "$SRC/files" ]; then
  for f in "$SRC"/files/*; do
    [ -e "$f" ] || continue
    name=$(basename "$f")
    [ -e "$DL/files/$name" ] || install -m 644 "$f" "$DL/files/$name"
  done
fi

if [ -d "$SRC/installers" ]; then
  for f in "$SRC"/installers/*; do
    [ -e "$f" ] || continue
    install -m 644 "$f" "$DL/installers/$(basename "$f")"
  done
fi

# Stable links for friends: dl.louditude.com/editor/Louditude-Editor-Setup.exe and .dmg
# (test channel: /editor/test/…), pointing at this version's installers.
if [ "$CHANNEL" = full ]; then linkdir="$DL"; rel="installers"; else linkdir="$DL/$CHANNEL"; rel="../installers"; fi
point() {
  [ -e "$DL/installers/$1" ] || return 0
  ln -sfn "$rel/$1" "$linkdir/.$2.tmp"
  mv -Tf "$linkdir/.$2.tmp" "$linkdir/$2"
}
point "Louditude-Editor-$VERSION-win-x64.exe" Louditude-Editor-Setup.exe
point "Louditude-Editor-$VERSION-universal.dmg" Louditude-Editor.dmg

install -m 644 "$SRC/manifest.json" "$DL/$CHANNEL/history/$VERSION.json"
install -m 644 "$SRC/manifest.json" "$DL/$CHANNEL/.manifest.json.tmp"
mv -f "$DL/$CHANNEL/.manifest.json.tmp" "$DL/$CHANNEL/manifest.json"

if [ "$ACTION" = publish ] && [ -d "$SRC/light" ]; then
  swap_light
fi
# Rollback: the previous Light build comes back and the bad one is dropped, so a second rollback
# (a retry) leaves Light alone instead of swapping the bad build back in.
if [ "$ACTION" = rollback ] && [ "$CHANNEL" = full ] && [ -d "$WEB/editor.prev" ]; then
  rm -rf "$WEB/editor.bad"
  mv "$WEB/editor" "$WEB/editor.bad"
  mv "$WEB/editor.prev" "$WEB/editor"
  rm -rf "$WEB/editor.bad"
fi

# Keep the 3 newest history manifests per channel, the blobs they and the current manifests
# use, and the installers the stable links point at plus the 4 newest.
python3 - "$DL" <<'PY'
import json, os, sys
dl = sys.argv[1]
keep_manifests = []
for channel in ("full", "test"):
    current = os.path.join(dl, channel, "manifest.json")
    if os.path.exists(current):
        keep_manifests.append(current)
    hist = os.path.join(dl, channel, "history")
    if os.path.isdir(hist):
        files = sorted((os.path.join(hist, n) for n in os.listdir(hist)), key=os.path.getmtime, reverse=True)
        keep_manifests += files[:3]
        for old in files[3:]:
            os.remove(old)
blobs = set()
for m in keep_manifests:
    with open(m, encoding="utf-8") as fh:
        body = json.loads(json.load(fh)["body"])
    blobs.update(f["sha256"] for f in body["files"])
files_dir = os.path.join(dl, "files")
removed = 0
for name in os.listdir(files_dir):
    if name not in blobs:
        os.remove(os.path.join(files_dir, name))
        removed += 1
inst_dir = os.path.join(dl, "installers")
linked = set()
for d in (dl, os.path.join(dl, "test")):
    for name in ("Louditude-Editor-Setup.exe", "Louditude-Editor.dmg"):
        p = os.path.join(d, name)
        if os.path.islink(p):
            linked.add(os.path.basename(os.readlink(p)))
installers = sorted(os.listdir(inst_dir), key=lambda n: os.path.getmtime(os.path.join(inst_dir, n)), reverse=True)
for name in installers[4:]:
    if name not in linked:
        os.remove(os.path.join(inst_dir, name))
print(f"server: {len(blobs)} blobs in use, {removed} removed")
PY

rm -rf "$SRC"
echo "installed: $ACTION $CHANNEL $VERSION"
