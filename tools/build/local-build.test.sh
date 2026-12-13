#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-build-contract.XXXXXX")
pid_a=""
pid_b=""
cleanup() {
  [ -z "$pid_a" ] || kill "$pid_a" 2>/dev/null || true
  [ -z "$pid_b" ] || kill "$pid_b" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT
mkdir "$WORK/repo"
cd "$WORK/repo"
mkdir -p tools/build ios mac/scripts android stub
cp "$ROOT/tools/build/local-build.sh" tools/build/
cp "$ROOT/mac/scripts/fork-build.sh" mac/scripts/
printf '%s\n' 'CURRENT_PROJECT_VERSION = 168' > ios/ForkBuild.xcconfig
printf '#!/bin/bash\nexit 0\n' > stub/java
cat > android/gradlew <<'STUB'
#!/bin/bash
# Record the network cache this run was given, mark it, and optionally hold the run open.
if [ -n "${CACHE_LOG:-}" ]; then
  printf '%s|%s\n' "${HOLD:-none}" "$TWINDESK_NETWORK_CACHE" >> "$CACHE_LOG"
  touch "$TWINDESK_NETWORK_CACHE/owner.$$"
fi
if [ -n "${HOLD:-}" ]; then
  while [ ! -e "$HOLD" ]; do sleep 0.1; done
fi
exit "${FAIL_BUILD:-0}"
STUB
cp stub/java stub/go
chmod +x stub/java stub/go android/gradlew
git init -q
git add .
git -c user.name=fixture -c user.email=fixture@example.invalid commit -qm fixture
head=$(git rev-parse HEAD)
unset TWINDESK_NETWORK_CACHE
export PATH="$WORK/repo/stub:$PATH" TWINDESK_COMPILE_SLOT="$WORK/slot" TWINDESK_COMPILE_WAIT_SECONDS=0
tools/build/local-build.sh android "$head" --check
test ! -e "$TWINDESK_COMPILE_SLOT"
if tools/build/local-build.sh android 0000000000000000000000000000000000000000 --check; then exit 1; fi
mkdir "$TWINDESK_COMPILE_SLOT"
if tools/build/local-build.sh android "$head"; then exit 1; fi
rmdir "$TWINDESK_COMPILE_SLOT"
if FAIL_BUILD=11 tools/build/local-build.sh android "$head"; then exit 1; fi
test ! -e "$TWINDESK_COMPILE_SLOT"
tools/build/local-build.sh android "$head"
test ! -e "$TWINDESK_COMPILE_SLOT"

# Two concurrent candidates get separate caches, and the first to finish removes only its own.
CACHE_LOG="$WORK/cache-log"
HOLD_A="$WORK/hold-a"
HOLD_B="$WORK/hold-b"
HOLD="$HOLD_A" CACHE_LOG="$CACHE_LOG" TWINDESK_COMPILE_SLOT="$WORK/slot-a" \
  tools/build/local-build.sh android "$head" &
pid_a=$!
HOLD="$HOLD_B" CACHE_LOG="$CACHE_LOG" TWINDESK_COMPILE_SLOT="$WORK/slot-b" \
  tools/build/local-build.sh android "$head" &
pid_b=$!
for _ in $(seq 1 100); do
  [ "$(cat "$CACHE_LOG" 2>/dev/null | wc -l)" -ge 2 ] && break
  sleep 0.1
done
cache_a=$(sed -n 's/^.*hold-a|//p' "$CACHE_LOG")
cache_b=$(sed -n 's/^.*hold-b|//p' "$CACHE_LOG")
[ -n "$cache_a" ] && [ -n "$cache_b" ] || { echo 'both candidates must record a cache' >&2; exit 1; }
[ "$cache_a" != "$cache_b" ] || { echo 'concurrent candidates shared a cache' >&2; exit 1; }
for cache in "$cache_a" "$cache_b"; do
  case "$cache" in
    "$WORK"/twindesk-network-cache.*) ;;
    *) echo "default cache is not under the scratch root: $cache" >&2; exit 1 ;;
  esac
done
[ -d "$cache_a" ] && [ -d "$cache_b" ] || { echo 'a candidate lost its cache while both were active' >&2; exit 1; }
touch "$HOLD_A"
wait "$pid_a"
pid_a=""
[ ! -e "$cache_a" ] || { echo 'a finished candidate kept its cache' >&2; exit 1; }
[ -d "$cache_b" ] || { echo 'a finished candidate removed the other cache' >&2; exit 1; }
touch "$HOLD_B"
wait "$pid_b"
pid_b=""
[ ! -e "$cache_b" ] || { echo 'a finished candidate kept its cache' >&2; exit 1; }
test ! -e "$WORK/slot-a" && test ! -e "$WORK/slot-b"

# An explicit cache is honored as given and never removed.
EXPLICIT="$WORK/explicit-cache"
mkdir "$EXPLICIT"
touch "$EXPLICIT/keep"
CACHE_LOG="$WORK/explicit-log" TWINDESK_NETWORK_CACHE="$EXPLICIT" TWINDESK_COMPILE_SLOT="$WORK/slot-c" \
  tools/build/local-build.sh android "$head"
grep -qx "none|$EXPLICIT" "$WORK/explicit-log"
test -f "$EXPLICIT/keep"
test ! -e "$WORK/slot-c"
echo 'local build contract fixtures passed'

# The iOS build links ios/Vendor/CTwinDeskNetwork.xcframework into the cache on purpose: a
# wrapper exit must keep a cache an active link points into, and a second run must leave the
# first run's target alone. Stub tools only; nothing is compiled.
mkdir -p ios/Vendor network
printf '#!/bin/bash\nset -e\ncd "$(dirname "$0")"\n../network/build.sh ios\n' > ios/build.sh
cat > network/build.sh <<'SH'
#!/bin/bash
set -e
[ "${1:-}" = ios ]
root=${TWINDESK_NETWORK_CACHE:?}
mkdir -p "$root/payload" ../ios/Vendor
echo payload > "$root/payload/libCTwinDeskNetwork.a"
[ -e ../ios/Vendor/CTwinDeskNetwork.xcframework ] || ln -s "$root/payload" ../ios/Vendor/CTwinDeskNetwork.xcframework
SH
chmod +x ios/build.sh network/build.sh
printf 'ios/Vendor/\n' >> .git/info/exclude # the link is a build output, not an input
for tool in go xcodebuild xcodegen zip unzip; do cp stub/java "stub/$tool"; done
git add -A && git -c user.name=fixture -c user.email=fixture@example.invalid commit -qm ios
ios_head=$(git rev-parse HEAD)
git update-ref refs/remotes/origin/main "$ios_head"
git update-ref refs/heads/coordinator "$ios_head"
git update-ref refs/fork-main "$ios_head"
export TWINDESK_COORDINATOR_REF=refs/heads/coordinator TWINDESK_FORK_REF=refs/fork-main
tools/build/local-build.sh ios "$ios_head"
test -e ios/Vendor/CTwinDeskNetwork.xcframework || { echo 'the linked cache was removed'; exit 1; }
first_target=$(readlink ios/Vendor/CTwinDeskNetwork.xcframework)
tools/build/local-build.sh ios "$ios_head"
test -e ios/Vendor/CTwinDeskNetwork.xcframework || { echo 'the second run removed the first link target'; exit 1; }
test "$(readlink ios/Vendor/CTwinDeskNetwork.xcframework)" = "$first_target"
echo 'ios cache ownership fixtures passed'
