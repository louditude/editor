#!/usr/bin/env bash
# Installs the Light web editor on the VPS (run with sudo by scripts/publish-editor.mjs;
# docs/architecture/updates.md § Host). The Full edition is not on this server: it has its
# own host (game ADR 0117).
#   install-editor.sh light VERSION        the build uploaded to /tmp/louditude-editor/light goes live
#   install-editor.sh light-rollback X     the build before it comes back (X is only logged)
set -euo pipefail

ACTION=$1
VERSION=$2
SRC=/tmp/louditude-editor
WEB=/var/www/louditude

[[ "$ACTION" =~ ^(light|light-rollback)$ ]] || { echo "unknown action $ACTION" >&2; exit 1; }
[[ "$VERSION" =~ ^[0-9A-Za-z.+-]+$ ]] || { echo "bad version $VERSION" >&2; exit 1; }

if [ "$ACTION" = light ]; then
  # The new build goes live; the one it replaces stays as editor.prev.
  [ -d "$SRC/light" ] || { echo "no light/ in the upload" >&2; exit 1; }
  rm -rf "$WEB/editor.new"
  cp -r "$SRC/light" "$WEB/editor.new"
  chmod -R u=rwX,go=rX "$WEB/editor.new"
  rm -rf "$WEB/editor.prev"
  [ -d "$WEB/editor" ] && mv "$WEB/editor" "$WEB/editor.prev"
  mv "$WEB/editor.new" "$WEB/editor"
  echo "installed: light $VERSION"
else
  # The previous build comes back and the bad one is dropped, so a second rollback (a retry) leaves
  # Light alone instead of swapping the bad build back in.
  if [ -d "$WEB/editor.prev" ]; then
    rm -rf "$WEB/editor.bad"
    mv "$WEB/editor" "$WEB/editor.bad"
    mv "$WEB/editor.prev" "$WEB/editor"
    rm -rf "$WEB/editor.bad"
    echo "installed: the Light build before the last publish ($VERSION)"
  else
    echo "no previous Light build on the server: Light unchanged"
  fi
fi
rm -rf "$SRC"
