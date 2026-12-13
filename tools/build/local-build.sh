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
verify_inputs() {
  [ "$(git rev-parse HEAD)" = "$expected" ] || die 'wrong checkout commit'
  state=$(git status --porcelain) || die 'cannot inspect checkout'
  [ -z "$state" ] || die 'commit all build inputs first'
  # The route is for the fork only, whatever the refs say and whichever entrypoint runs it (the
  # release guard checks this in CI): never build a checkout whose origin is another repository.
  if ! origin=$(git remote get-url origin 2>/dev/null); then
    die 'origin is not the canonical fork (alexfoxtm/TwinDesk): no origin remote'
  fi
  case "$origin" in
    https://github.com/alexfoxtm/TwinDesk|https://github.com/alexfoxtm/TwinDesk.git|git@github.com:alexfoxtm/TwinDesk|git@github.com:alexfoxtm/TwinDesk.git) ;;
    *) die "origin is not the canonical fork (alexfoxtm/TwinDesk): ${origin:-missing}" ;;
  esac
  # A local integration may follow a coordinator branch as well as fork main.
  if [ -n "${TWINDESK_COORDINATOR_REF:-}" ]; then
    for ref in "$TWINDESK_COORDINATOR_REF" refs/remotes/origin/main "${TWINDESK_FORK_REF:-refs/remotes/origin/main}"; do
      git merge-base --is-ancestor "$ref" "$expected" || die "missing or stale input: $ref; integrate and retest"
    done
  fi
}
verify_inputs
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
cleanup() {
  if [ "$(cat "$LOCK/$TOKEN" 2>/dev/null || true)" = "$TOKEN" ]; then
    rm -f "$LOCK/$TOKEN"
    rmdir "$LOCK" || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
verify_inputs
case "$platform" in
  android) (cd android && ./gradlew assembleStandardDebug assembleFullDebug);;
  tv) (cd android-tv && ./gradlew assembleDebug);;
  ios) (unset BUILD_NUMBER VERSION; bash ios/build.sh);;
  mac)
    bash mac/fork-install.sh --no-install
    ;;
esac
