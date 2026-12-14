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
PREV_LINK_TARGET=
cache_is_linked() {
  # A link at the cache itself counts as much as a link into it.
  find "$ROOT" -path "$ROOT/.git" -prune -o -path '*/node_modules' -prune -o -type l \( -lname "$1" -o -lname "$1/*" \) -print -quit 2>/dev/null | grep -q .
}
cleanup() {
  # Only the cache this run created is removed, and only when nothing points into it any more:
  # the iOS build links ios/Vendor/CTwinDeskNetwork.xcframework into the cache on purpose, and
  # removing a live target would leave a dangling link. An explicit cache is the caller's.
  if [ -n "$OWN_CACHE" ] && [ -d "$OWN_CACHE" ]; then
    if cache_is_linked "$OWN_CACHE"; then
      printf 'local-build: kept the cache a link still points into: %s\n' "$OWN_CACHE" >&2
    else
      rm -rf "$OWN_CACHE"
    fi
  fi
  # The build may have moved that link to this run's cache, orphaning the cache it pointed at
  # when the run started. Remove that predecessor only when this checkout's own link proves it
  # ours: our mktemp naming under this slot's scratch root, its owner run exited, and no link
  # here points into it any more. A cache no link here ever pointed at is never swept.
  if [ -n "$PREV_LINK_TARGET" ]; then
    cand=$PREV_LINK_TARGET
    case "$cand" in
      /*) ;;
      *) cand="$ROOT/ios/Vendor/$cand" ;;
    esac
    found=
    while [ -n "$cand" ] && [ "$cand" != / ]; do
      if [[ ${cand##*/} =~ ^twindesk-network-cache\.[0-9a-f]{40}\.[0-9]+\.[A-Za-z0-9]+$ ]]; then
        found=$cand
        break
      fi
      cand=${cand%/*}
    done
    if [ -n "$found" ] && [ -d "$found" ] && [ "$found" != "$OWN_CACHE" ]; then
      cand_rest=${found##*/}
      cand_rest=${cand_rest#twindesk-network-cache.}
      cand_rest=${cand_rest#*.}
      owner_pid=${cand_rest%%.*}
      cand_phys=$(cd "$(dirname "$found")" 2>/dev/null && pwd -P || true)
      scratch_phys=$(cd "$(dirname "$LOCK")" 2>/dev/null && pwd -P || true)
      own_phys=$(cd "$OWN_CACHE" 2>/dev/null && pwd -P || true)
      same_as_own=
      if [ -n "$own_phys" ] && [ "$cand_phys/${found##*/}" = "$own_phys" ]; then
        same_as_own=1
      fi
      if [ -n "$cand_phys" ] && [ "$cand_phys" = "$scratch_phys" ] && [ -z "$same_as_own" ] &&
        [[ $owner_pid =~ ^[0-9]+$ ]] &&
        ! kill -0 "$owner_pid" 2>/dev/null &&
        ! cache_is_linked "$found"; then
        printf 'local-build: removed the unreferenced cache the Vendor link moved away from: %s\n' "$found" >&2
        rm -rf "$found"
      fi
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

# Remember where the Vendor link pointed before this run's build may move it.
if [ "$platform" = ios ] && [ -L ios/Vendor/CTwinDeskNetwork.xcframework ]; then
  PREV_LINK_TARGET=$(readlink ios/Vendor/CTwinDeskNetwork.xcframework || true)
fi

case "$platform" in
  android) (cd android && ./gradlew assembleStandardDebug assembleFullDebug);;
  tv) (cd android-tv && ./gradlew assembleDebug);;
  ios) (unset BUILD_NUMBER VERSION; bash ios/build.sh);;
  mac)
    bash mac/fork-install.sh --no-install
    ;;
esac
