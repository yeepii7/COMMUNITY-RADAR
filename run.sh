#!/bin/sh
set -eu

cd "$(dirname "$0")"
PORT="${PORT:-8000}"
export PORT
exec node server/index.js
