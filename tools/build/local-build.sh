#!/bin/bash
# Versioned, non-installing entrypoint for local development candidates.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
cd "$ROOT"
die() { printf 'local-build: %s\n' "$*" >&2; exit 1; }
[[ $# = 2 || $# = 3 ]] || die 'usage: local-build.sh (mac|android|tv|ios) FULL_COMMIT [--check]'
platform=$1
expected=$2
mode=${3:-}
case "$mode" in ''|--check) ;; *) die 'unknown argument';; esac
[[ "$expected" =~ ^[0-9a-f]{40}$ ]] || die 'pass the exact full commit SHA'
[ "$(git rev-parse HEAD)" = "$expected" ] || die 'wrong checkout commit'
[ -z "$(git status --porcelain)" ] || die 'commit all build inputs first'
case "$platform" in
  android) required=(java go);;
  tv) required=(java);;
  ios) required=(go xcodebuild xcodegen zip unzip);;
  mac) required=(go xcodebuild node cargo java);;
  *) die 'unknown platform' ;;
esac
for tool in "${required[@]}"; do command -v "$tool" >/dev/null || die "missing $tool"; done
BUILD=$(sh mac/scripts/fork-build.sh .)
printf 'commit=%s fork_build=%s platform=%s\n' "$expected" "$BUILD" "$platform"
if [ "$platform" = mac ]; then
  [ "$(node -p process.versions.node)" = "$(cat .node-version)" ] || die "activate Node $(cat .node-version)"
  [ -f mac/node_modules/electron/package.json ] || die 'run npm ci in mac/ first'
  [ -x mac/node_modules/.bin/electron-packager ] || die "run npm ci in mac/ first"
fi
[ "$mode" != --check ] || exit 0

# Existing release adapters use this same directory. Never clear a stale-looking lock blindly.
LOCK="${TWINDESK_COMPILE_SLOT:-$HOME/orca/tmp/twindesk-compile-slot}"
[ -n "$LOCK" ] && [[ "$LOCK" = /* ]] || die 'compile slot requires an absolute path'
mkdir -p "$(dirname "$LOCK")"
timeout=${TWINDESK_COMPILE_WAIT_SECONDS:-300}
[[ "$timeout" =~ ^[0-9]{1,5}$ ]] || die 'invalid compile wait limit'
until mkdir "$LOCK" 2>/dev/null; do
  [ "$timeout" -gt 0 ] || die "compile slot busy: $LOCK"
  timeout=$((timeout - 1))
  sleep 1
done
TOKEN="twindesk-local-build.$$.$RANDOM"
printf '%s\n' "$TOKEN" > "$LOCK/$TOKEN"
OWN_CACHE=
cleanup() {
  # Only the cache this run created is removed, and only when nothing points into it any more:
  # the iOS build links ios/Vendor/CTwinDeskNetwork.xcframework into the cache on purpose, and
  # removing a live target would leave a dangling link. An explicit cache is the caller's.
  if [ -n "$OWN_CACHE" ] && [ -d "$OWN_CACHE" ]; then
    if find "$ROOT" -path "$ROOT/.git" -prune -o -path '*/node_modules' -prune -o -type l -lname "$OWN_CACHE/*" -print -quit 2>/dev/null | grep -q .; then
      printf 'local-build: kept the cache a link still points into: %s\n' "$OWN_CACHE" >&2
    else
      rm -rf "$OWN_CACHE"
    fi
  fi
  if [ "$(cat "$LOCK/$TOKEN" 2>/dev/null || true)" = "$TOKEN" ]; then
    rm -f "$LOCK/$TOKEN"
    rmdir "$LOCK" || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
[ "$(git rev-parse HEAD)" = "$expected" ] &&
  [ -z "$(git status --porcelain)" ] || die 'checkout changed while waiting for the compile slot'

# Two concurrent candidates must not share a network cache: they would cross-contaminate and
# could delete each other's on exit. Without an explicit cache, each run gets its own under the
# compile slot's scratch root, keyed by commit and pid, and removes only that one.
if [ -z "${TWINDESK_NETWORK_CACHE:-}" ]; then
  OWN_CACHE=$(mktemp -d "$(dirname "$LOCK")/twindesk-network-cache.$expected.$$.XXXXXX")
  TWINDESK_NETWORK_CACHE=$OWN_CACHE
  export TWINDESK_NETWORK_CACHE
fi

case "$platform" in
  android) (cd android && ./gradlew assembleStandardDebug assembleFullDebug);;
  tv) (cd android-tv && ./gradlew assembleDebug);;
  ios) (unset BUILD_NUMBER VERSION; bash ios/build.sh);;
  mac)
    bash mac/fork-install.sh --no-install
    ;;
esac
