#!/bin/bash
# Versioned, non-installing entrypoint for local development candidates.
# mac-only is internal: the Mac app alone, pinned local signing, no Android APK, no install.
# --worktree builds another registered worktree of this repository instead of this checkout.
set -euo pipefail
SCRIPT_ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
ROOT=$SCRIPT_ROOT
die() { printf 'local-build: %s\n' "$*" >&2; exit 1; }
usage='usage: local-build.sh (mac|mac-only|android|tv|ios) FULL_COMMIT [--check] [--worktree PATH]'
mode=
worktree=
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --check) [ -z "$mode" ] || die "$usage"; mode=--check ;;
    --worktree)
      [ -z "$worktree" ] && [ -n "${2:-}" ] || die '--worktree takes one path'
      worktree=$2
      shift ;;
    -*) die 'unknown argument' ;;
    *) args+=("$1") ;;
  esac
  shift
done
[[ ${#args[@]} = 2 || ( ${#args[@]} = 3 && -z "${args[2]}" ) ]] || die "$usage"
platform=${args[0]}
expected=${args[1]}

# mac-only and --worktree are strict: no inherited GIT_DIR can redirect a check, a check never
# rewrites the target's index, and no config can hide an untracked file. The older targets keep
# their behaviour when --worktree is absent.
strict=
if [ "$platform" = mac-only ] || [ -n "$worktree" ]; then
  strict=1
  unset $(git rev-parse --local-env-vars)
  export GIT_OPTIONAL_LOCKS=0
fi

common_dir() { (cd "$1" && cd "$(git rev-parse --git-common-dir)" && pwd -P); }
check_worktree() {
  local canon registered ours theirs
  case "$worktree" in
    *$'\n'*) die '--worktree path holds a newline' ;;
    /*) ;;
    *) die '--worktree needs an absolute path' ;;
  esac
  [ -d "$worktree" ] || die "--worktree is not a directory: $worktree"
  canon=$(cd "$worktree" && pwd -P) || die "--worktree cannot be resolved: $worktree"
  [ ! -L "$worktree" ] && [ "$canon" = "$worktree" ] ||
    die "--worktree must be its own canonical path, with no symlink: $worktree"
  registered=$(git -C "$SCRIPT_ROOT" worktree list --porcelain) || die 'cannot list worktrees'
  grep -Fxq -- "worktree $canon" <<< "$registered" ||
    die "--worktree is not a registered worktree of this repository: $canon"
  ours=$(common_dir "$SCRIPT_ROOT") || die 'cannot read this repository'
  theirs=$(common_dir "$canon") || die "cannot read the repository of $canon"
  [ "$ours" = "$theirs" ] || die "--worktree belongs to another repository: $canon"
  ROOT=$canon
}
[ -z "$worktree" ] || check_worktree
cd "$ROOT"

[[ "$expected" =~ ^[0-9a-f]{40}$ ]] || die 'pass the exact full commit SHA'
exact_checkout() {
  local head dirty
  head=$(git rev-parse HEAD) && [ "$head" = "$expected" ] || return 1
  dirty=$(git status --porcelain ${strict:+--untracked-files=normal}) && [ -z "$dirty" ]
}
[ "$(git rev-parse HEAD)" = "$expected" ] || die 'wrong checkout commit'
exact_checkout || die 'commit all build inputs first'

# mac-only runs the target's own mac/build-app.sh, and an older one neither knows
# TWINDESK_SKIP_ANDROID_APK nor limits what it picks up. So everything it could read that changes
# the signature, the release mode or the bundled payload is refused here, not just overridden.
mac_only_guard() {
  local name dir found
  for name in MAC_ADHOC TWINDESK_RELEASE_BUILD TWINDESK_FULL_APK TWINDESK_IOS_DEVELOPER_IPA \
    MAC_IDENTITY MAC_LOCAL_IDENTITY MAC_LOCAL_TEAM_ID MAC_LOCAL_SIGNING_CONFIG MAC_TEAM_ID \
    APPLE_TEAM_ID MAC_APP_PROFILE MAC_CAMERA_PROFILE MAC_SKIP_SIGN CSC_NAME CSC_LINK \
    CSC_KEY_PASSWORD; do
    [ -z "${!name:-}" ] || die "mac-only refuses $name; unset it"
  done
  for dir in mac mac/dist mac/vendor android android/dist; do
    [ ! -L "$dir" ] || die "mac-only refuses a symlinked $dir"
  done
  for dir in android/dist mac/vendor; do
    [ -e "$dir" ] || continue
    found=$(find -L "$dir" -iname '*.apk') || die "cannot scan $dir for APKs"
    [ -z "$found" ] || die "mac-only refuses an APK the build could bundle: $found"
  done
  for found in mac/dist/*.app mac/dist/.*.app; do
    [ ! -e "$found" ] && [ ! -L "$found" ] || die "move the previous build first: $ROOT/$found"
  done
  git check-ignore -q 'mac/dist/TwinDesk Fork.app/x' || die 'mac/dist/ is not ignored by git'
}

case "$platform" in
  android) required=(java go);;
  tv) required=(java);;
  ios) required=(go xcodebuild xcodegen zip unzip);;
  mac) required=(go xcodebuild node cargo java);;
  mac-only) required=(go xcodebuild node cargo);;
  *) die 'unknown platform' ;;
esac
for tool in "${required[@]}"; do command -v "$tool" >/dev/null || die "missing $tool"; done
[ "$platform" != mac-only ] || mac_only_guard
BUILD=$(sh mac/scripts/fork-build.sh .)
printf 'commit=%s fork_build=%s platform=%s\n' "$expected" "$BUILD" "$platform"
if [ "$platform" = mac ] || [ "$platform" = mac-only ]; then
  [ "$(node -p process.versions.node)" = "$(cat .node-version)" ] || die "activate Node $(cat .node-version)"
  [ -f mac/node_modules/electron/package.json ] || die 'run npm ci in mac/ first'
  [ -x mac/node_modules/.bin/electron-packager ] || die "run npm ci in mac/ first"
fi
[ "$mode" != --check ] || exit 0

# The heavy-build locks shared with AppShare and WayPair, the ones tools/build/local-check.py
# takes: kernel flock(2), compatible with `lockf -k`, never unlinked and never preempted. They
# are taken before the compile slot, the Apple lock first. This shell holds them on fd 8 and 9;
# the build runs with both closed, so a daemon it leaves behind cannot keep a lock.
# Exit 3 means the locked file is no longer the one at the path: reopen and lock again.
lock_fd() { # fd, seconds, lockfile
  python3 -c '
import fcntl, os, sys, time
fd, deadline = int(sys.argv[1]), time.monotonic() + int(sys.argv[2])
while True:
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        break
    except BlockingIOError:
        if time.monotonic() >= deadline:
            sys.exit(1)
        time.sleep(0.2)
held = os.fstat(fd)
try:
    named = os.stat(sys.argv[3])
except FileNotFoundError:
    sys.exit(3)
sys.exit(0 if (held.st_dev, held.st_ino) == (named.st_dev, named.st_ino) else 3)
' "$1" "$2" "$3"
}
shared_lock() { # fd, name, lockfile
  local end=$((SECONDS + SHARED_WAIT)) left rc
  mkdir -p "$(dirname "$3")"
  while true; do
    eval "exec $1>>\"\$3\""
    left=$((end - SECONDS))
    [ "$left" -gt 0 ] || left=0
    rc=0
    lock_fd "$1" "$left" "$3" || rc=$?
    [ "$rc" != 0 ] || return 0
    [ "$rc" = 3 ] && [ "$left" -gt 0 ] || die "shared $2 lock busy: $3"
  done
}
SHARED_WAIT=${TWINDESK_SHARED_LOCK_WAIT_SECONDS:-600}
[[ "$SHARED_WAIT" =~ ^[0-9]{1,5}$ ]] || die 'invalid shared lock wait limit'
XCODE_LOCK="${TWINDESK_XCODE_LOCK:-$HOME/orca/tmp/appshare-xcode.lock}"
GRADLE_LOCK="${TWINDESK_GRADLE_LOCK:-$HOME/orca/tmp/appshare-gradle.lock}"
case "$platform" in ios|mac|mac-only) shared_lock 8 xcode "$XCODE_LOCK";; esac
case "$platform" in android|tv|mac) shared_lock 9 gradle "$GRADLE_LOCK";; esac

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
CACHE_LEASE=
CACHE_LOCK=
LEASE_CACHE=
CACHE_OWNER_MARKER=.twindesk-cache-owner
CACHE_LEASE_PREFIX=.twindesk-cache-lease.
CACHE_LOCK_WAIT=${TWINDESK_CACHE_LOCK_WAIT_SECONDS:-300}
[[ "$CACHE_LOCK_WAIT" =~ ^[0-9]{1,5}$ ]] || die 'invalid cache lock wait limit'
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
cache_link_scan() {
  # 0: a link resolves into the cache; 1: a complete scan found none; 2: the scan
  # could not finish. Only 1 proves the cache unlinked: an unreadable directory makes
  # find exit nonzero, and that is not evidence of no reference. A link at the cache
  # itself counts as much as a link into it, and a relative spelling counts like any
  # other: compare canonical targets, never link text.
  local cache link target links
  cache=$(canon_path "$1") || return 2
  links=$(find "$ROOT" -path "$ROOT/.git" -prune -o -path '*/node_modules' -prune \
    -o -type l -print 2>/dev/null) || return 2
  while IFS= read -r link; do
    [ -n "$link" ] || continue
    target=$(link_canonical_target "$link") || continue
    case "$target" in
      "$cache"|"$cache"/*) return 0 ;;
    esac
  done <<< "$links"
  return 1
}
cache_owner() {
  [ -f "$1/$CACHE_OWNER_MARKER" ] || return 0
  head -n 1 "$1/$CACHE_OWNER_MARKER" 2>/dev/null || true
}
cache_has_user() {
  # Any lease keeps the cache: a live one names a run using it right now, and a stale
  # one is not proof nobody is, so it is left rather than guessed away.
  local lease
  for lease in "$1/$CACHE_LEASE_PREFIX"*; do
    [ -f "$lease" ] && return 0
  done
  return 1
}
cache_lock() {
  # One critical section per cache, shared by lease creation and cache removal. The lock
  # is a mkdir beside the cache, never inside the directory removal deletes, and both
  # sides take it, so no lease can appear between removal's last check and its delete.
  local lock="$1.lock" wait=$CACHE_LOCK_WAIT owner
  while ! mkdir "$lock" 2>/dev/null; do
    if [ "$wait" -le 0 ]; then
      owner=$(cat "$lock/owner" 2>/dev/null || true)
      printf 'local-build: cache lock busy%s: %s\n' "${owner:+ (pid $owner)}" "$lock" >&2
      return 1
    fi
    wait=$((wait - 1))
    sleep 1
  done
  printf '%s\n' "$$" > "$lock/owner" 2>/dev/null || true
  CACHE_LOCK=$lock
}
cache_unlock() {
  [ -z "$CACHE_LOCK" ] || rm -rf "$CACHE_LOCK"
  CACHE_LOCK=
}
remove_cache_if_proven_removable() {
  # The one place that decides and deletes, called with the compile slot still held.
  # Every proof is re-checked under the cache lock at that moment: this checkout wrote
  # the cache's owner marker, no lease says another run uses it, and a complete link
  # scan found no reference. Everything else is kept: a caller's explicit cache, another
  # checkout's cache, one with no marker, one another run leased, or one the scan could
  # not read.
  local cache=$1
  [ -n "$cache" ] && [ -d "$cache" ] || return 0
  cache=$(canon_path "$cache") || return 0
  if ! cache_lock "$cache"; then
    printf 'local-build: kept the cache: its lock is busy: %s\n' "$cache" >&2
    return 0
  fi
  remove_cache_under_lock "$cache" || true
  cache_unlock
}
remove_cache_under_lock() {
  local cache=$1 owner scan
  [ -d "$cache" ] || return 0
  owner=$(cache_owner "$cache")
  if [ -z "$owner" ] || [ "$owner" != "$ROOT" ]; then
    printf 'local-build: kept a cache this checkout does not own: %s\n' "$cache" >&2
    return 0
  fi
  if cache_has_user "$cache"; then
    printf 'local-build: kept the cache another run is using: %s\n' "$cache" >&2
    return 0
  fi
  scan=0
  cache_link_scan "$cache" || scan=$?
  if [ "$scan" = 0 ]; then
    printf 'local-build: kept the cache a link still points into: %s\n' "$cache" >&2
    return 0
  fi
  if [ "$scan" != 1 ]; then
    printf 'local-build: kept the cache: the link scan could not prove it unlinked: %s\n' "$cache" >&2
    return 0
  fi
  # A lease created during the scan took the same lock, so this check under the lock is
  # final: no lease can appear between it and the delete.
  if cache_has_user "$cache"; then
    printf 'local-build: kept the cache another run leased during the scan: %s\n' "$cache" >&2
    return 0
  fi
  rm -rf "$cache"
  printf 'local-build: removed the unreferenced cache this checkout owned: %s\n' "$cache" >&2
}
cleanup() {
  # A lease names this run while it uses a cache, so drop it first and let the own-cache
  # check see only other users. Only a cache this checkout provably owns, no other run
  # leases, and a complete scan proves unlinked is removed: the iOS build links
  # ios/Vendor/CTwinDeskNetwork.xcframework into the cache on purpose, and removing a
  # live target would leave a dangling link. An explicit cache is the caller's.
  [ -z "$CACHE_LEASE" ] || rm -f "$CACHE_LEASE"
  if [ -z "$CACHE_LOCK" ]; then
    remove_cache_if_proven_removable "$OWN_CACHE"
  else
    # An interrupted removal still holds the lock: release it and keep the cache rather
    # than re-enter the same critical section.
    cache_unlock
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
[ -z "$worktree" ] || { check_worktree; cd "$ROOT"; }
exact_checkout || die 'checkout changed while waiting for the compile slot'
[ "$platform" != mac-only ] || mac_only_guard

# TV only shares phone sources and web assets. It never uses the embedded network cache.
if [ "$platform" = tv ]; then
  (cd android-tv && ./gradlew assembleDebug) 8>&- 9>&-
  exit 0
fi

# Two concurrent candidates must not share a network cache: they would cross-contaminate and
# could delete each other's on exit. Without an explicit cache, each run gets its own under the
# compile slot's scratch root, keyed by commit and pid, and removes only that one.
if [ -z "${TWINDESK_NETWORK_CACHE:-}" ]; then
  OWN_CACHE=$(mktemp -d "$(dirname "$LOCK")/twindesk-network-cache.$expected.$$.XXXXXX")
  # Record the canonical owner inside the cache. Using a cache explicitly never transfers
  # it: removal is allowed only when this marker names the removing checkout.
  printf '%s\n' "$ROOT" > "$OWN_CACHE/$CACHE_OWNER_MARKER"
  TWINDESK_NETWORK_CACHE=$OWN_CACHE
  export TWINDESK_NETWORK_CACHE
fi

# Lease the cache for as long as this run uses it, explicit ones included: another
# checkout may be its owner, and its exit must not remove a cache a live run is using.
# The lease is taken under the same per-cache lock as removal, so a lease this run
# creates is either seen by removal or arrives after the cache is already gone.
if [ -d "$TWINDESK_NETWORK_CACHE" ]; then
  LEASE_CACHE=$(canon_path "$TWINDESK_NETWORK_CACHE") || LEASE_CACHE=$TWINDESK_NETWORK_CACHE
  cache_lock "$LEASE_CACHE" || die "cache lease lock busy: $LEASE_CACHE.lock"
  if [ -d "$LEASE_CACHE" ]; then
    CACHE_LEASE="$LEASE_CACHE/$CACHE_LEASE_PREFIX$$.$RANDOM"
    printf '%s\n' "$ROOT" > "$CACHE_LEASE" 2>/dev/null || CACHE_LEASE=
  fi
  cache_unlock
fi

case "$platform" in
  android) (cd android && ./gradlew assembleStandardDebug assembleFullDebug) 8>&- 9>&-;;
  ios) (unset BUILD_NUMBER VERSION; bash ios/build.sh) 8>&- 9>&-;;
  mac)
    bash mac/fork-install.sh --no-install 8>&- 9>&-
    ;;
  mac-only)
    (cd "$ROOT/mac" && env -u TWINDESK_FULL_APK -u TWINDESK_RELEASE_BUILD -u MAC_ADHOC -u MAC_IDENTITY \
      TWINDESK_SKIP_ANDROID_APK=1 sh ./build-app.sh) 8>&- 9>&-
    [ -z "$worktree" ] || check_worktree
    exact_checkout || die 'checkout changed during the build; do not use this output'
    app="$ROOT/mac/dist/TwinDesk Fork.app"
    [ -d "$app" ] && [ ! -L "$app" ] && [ ! -L mac/dist ] || die "the build left no app directory: $app"
    leaked=$(find "$app" \( -iname '*.apk' -o -ilname '*.apk' \)) || die "cannot scan $app for APKs"
    [ -z "$leaked" ] || die "do not use this output, it holds an APK: $leaked"
    printf 'local-build: built %s\n' "$app"
    ;;
esac
