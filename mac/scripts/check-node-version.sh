#!/bin/sh
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# The Mac build path's Node pin. `npm run dist` runs mac/build-app.sh directly, so this
# guard has to live here as well as in tools/build/local-build.sh: the running Node must
# equal .node-version exactly, the same comparison local-build.sh makes.
set -e
ROOT=$(cd "$(dirname "$0")/../.." && pwd -P)
PINNED=$(cat "$ROOT/.node-version")
RUNNING=$(node -p 'process.versions.node')
if [ "$RUNNING" != "$PINNED" ]; then
  printf 'build-app: activate Node %s\n' "$PINNED" >&2
  exit 1
fi
