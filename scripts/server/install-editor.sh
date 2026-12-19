#!/usr/bin/env bash
# Installs the Music Editor on the VPS (run with sudo by scripts/editor-host.mjs; docs/architecture/updates.md § Host).
#   install-editor.sh light VERSION        the Light build uploaded to /tmp/louditude-editor/light goes live
#   install-editor.sh light-rollback X     the Light build before it comes back (X is only logged)
#   install-editor.sh full FOLDER          the files in /tmp/louditude-editor/full go into FOLDER, each one whole
#   install-editor.sh full-remove FOLDER   the files named in /tmp/louditude-editor/remove.txt leave FOLDER
set -euo pipefail

ACTION=$1
VERSION=$2
SRC=/tmp/louditude-editor
WEB=/var/www/louditude

case "$ACTION" in
  light | light-rollback) [[ "$VERSION" =~ ^[0-9A-Za-z.+-]+$ ]] || { echo "bad version $VERSION" >&2; exit 1; } ;;
  full | full-remove)
    FOLDER=$2
    [[ "$FOLDER" =~ ^/[0-9A-Za-z._/-]+/editor$ && "$FOLDER" != *..* ]] || { echo "bad folder $FOLDER" >&2; exit 1; }
    ;;
  *) echo "unknown action $ACTION" >&2; exit 1 ;;
esac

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
elif [ "$ACTION" = light-rollback ]; then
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
elif [ "$ACTION" = full ]; then
  # Copied beside its place and then renamed: nobody downloads half a file.
  [ -d "$SRC/full" ] || { echo "no full/ in the upload" >&2; exit 1; }
  COUNT=0
  while IFS= read -r -d '' FILE; do
    install -D -m 644 "$SRC/full/$FILE" "$FOLDER/$FILE.part"
    mv -f "$FOLDER/$FILE.part" "$FOLDER/$FILE"
    COUNT=$((COUNT + 1))
  done < <(find "$SRC/full" -type f -printf '%P\0')
  echo "installed: $COUNT file(s) in $FOLDER"
else
  COUNT=0
  while IFS= read -r FILE; do
    [[ "$FILE" =~ ^(files|installers|full/history|test/history)/[^/]+$ ]] || { echo "not removed: $FILE" >&2; exit 1; }
    rm -f "$FOLDER/$FILE"
    COUNT=$((COUNT + 1))
  done < <(tr -d '\r' < "$SRC/remove.txt")
  echo "removed: $COUNT file(s) from $FOLDER"
fi
rm -rf "$SRC"
