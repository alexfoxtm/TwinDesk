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
CACHE_OWNER_MARKER=.twindesk-cache-owner
canon_path() {
  # Canonical absolute form of $1, so an absolute and a relative spelling of the same target
  # compare equal. The existing part of the path is resolved physically.
  local path=$1 dir base
  [ -n "$path" ] || return 1
  case "$path" in /*) ;; *) path="$PWD/$path" ;; esac
  if [ -d "$path" ]; then (cd "$path" && pwd -P); return; fi
  dir=$(dirname "$path")
  base=$(basename "$path")
  (cd "$dir" 2>/dev/null && printf '%s/%s\n' "$(pwd -P)" "$base")
}
link_canonical_target() {
  local target
  target=$(readlink "$1" 2>/dev/null) || return 1
  case "$target" in
    /*) ;;
    *) target="$(dirname "$1")/$target" ;;
  esac
  canon_path "$target"
}
cache_is_linked() {
  # A link at the cache itself counts as much as a link into it, and a link spelled
  # relatively counts like any other: compare canonical targets, never link text.
  local cache link target
  cache=$(canon_path "$1") || return 1
  while IFS= read -r link; do
    target=$(link_canonical_target "$link") || continue
    case "$target" in
      "$cache"|"$cache"/*) return 0 ;;
    esac
  done < <(find "$ROOT" -path "$ROOT/.git" -prune -o -path '*/node_modules' -prune -o -type l -print 2>/dev/null)
  return 1
}
cache_owner() {
  [ -f "$1/$CACHE_OWNER_MARKER" ] || return 0
  head -n 1 "$1/$CACHE_OWNER_MARKER" 2>/dev/null || true
}
remove_cache_if_proven_removable() {
  # The one place that decides and deletes, called with the compile slot still held. Both
  # proofs are re-checked at that moment: this checkout wrote the cache's owner marker, and
  # no link resolves into it. Everything else is kept: a caller's explicit cache, another
  # checkout's cache, or one with no marker at all.
  local cache=$1 mode=$2 owner pid
  [ -n "$cache" ] && [ -d "$cache" ] || return 0
  cache=$(canon_path "$cache") || return 0
  owner=$(cache_owner "$cache")
  if [ -z "$owner" ] || [ "$owner" != "$ROOT" ]; then
    printf 'local-build: kept a cache this checkout does not own: %s\n' "$cache" >&2
    return 0
  fi
  if [ "$mode" = predecessor ]; then
    [ "$(dirname "$cache")" = "$(canon_path "$(dirname "$LOCK")")" ] || return 0
    pid=${cache##*/}
    pid=${pid#twindesk-network-cache.}
    pid=${pid#*.}
    pid=${pid%%.*}
    [[ $pid =~ ^[0-9]+$ ]] || return 0
    if kill -0 "$pid" 2>/dev/null; then return 0; fi
  fi
  if cache_is_linked "$cache"; then
    printf 'local-build: kept the cache a link still points into: %s\n' "$cache" >&2
    return 0
  fi
  rm -rf "$cache"
  printf 'local-build: removed the unreferenced cache this checkout owned: %s\n' "$cache" >&2
}
cleanup() {
  # Only a cache this checkout provably owns and nothing points into is removed: the iOS
  # build links ios/Vendor/CTwinDeskNetwork.xcframework into the cache on purpose, and
  # removing a live target would leave a dangling link. An explicit cache is the caller's.
  remove_cache_if_proven_removable "$OWN_CACHE" self
  # The build may have moved that link to this run's cache, orphaning the cache it pointed at
  # when the run started. Sweep that predecessor only through the same guard: it must carry
  # this checkout's owner marker, its owner run must have exited, and no link here may
  # resolve into it. A cache no link here ever pointed at is never swept.
  if [ -n "$PREV_LINK_TARGET" ]; then
    cand=$PREV_LINK_TARGET
    case "$cand" in
      /*) ;;
      *) cand="$ROOT/ios/Vendor/$cand" ;;
    esac
    cand=$(canon_path "$cand" 2>/dev/null || printf '%s' "$cand")
    while [ -n "$cand" ] && [ "$cand" != / ]; do
      if [[ ${cand##*/} =~ ^twindesk-network-cache\.[0-9a-f]{40}\.[0-9]+\.[A-Za-z0-9]+$ ]]; then
        remove_cache_if_proven_removable "$cand" predecessor
        break
      fi
      cand=${cand%/*}
    done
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
  # Record the canonical owner inside the cache. Using a cache explicitly never transfers
  # it: a later run sweeps a predecessor only when this marker names its own checkout.
  printf '%s\n' "$ROOT" > "$OWN_CACHE/$CACHE_OWNER_MARKER"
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
