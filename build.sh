#!/bin/sh
set -eu

DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

rm -rf "$DIR/dist"
mkdir -p "$DIR/dist/server"

cp "$DIR/index.html" "$DIR/dist/index.html"
cp "$DIR/package.json" "$DIR/dist/package.json"
cp "$DIR/server/index.js" "$DIR/server/ai.js" "$DIR/server/models.js" "$DIR/server/routes.js" "$DIR/dist/server/"
cp "$DIR/run.sh" "$DIR/dist/run.sh"
chmod 755 "$DIR/dist/run.sh"

test -f "$DIR/dist/index.html" || { echo "build: missing dist/index.html" >&2; exit 1; }
test -f "$DIR/dist/server/index.js" || { echo "build: missing dist/server/index.js" >&2; exit 1; }
test -x "$DIR/dist/run.sh" || { echo "build: dist/run.sh is not executable" >&2; exit 1; }

echo "build: dist ready"
if [ -n "${AI_API_KEY:-}" ]; then
  echo "build: AI_API_KEY visible in build environment"
else
  echo "build: AI_API_KEY not visible in build environment"
fi
