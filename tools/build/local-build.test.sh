#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-build-contract.XXXXXX")
pid_a=""
pid_b=""
pid_c=""
sentinel=""
# Signal only a job this shell started and still lists as running, then confirm it ended.
end_job() {
  [ -n "$1" ] && jobs -pr | grep -qx "$1" || return 0
  kill "$1" 2>/dev/null || true
  local n=0
  while jobs -pr | grep -qx "$1"; do
    n=$((n + 1))
    [ "$n" -lt 100 ] || { echo "cleanup failed: job $1 is still running" >&2; return 1; }
    sleep 0.1
  done
}
cleanup() {
  local status=$?
  end_job "$pid_a" || status=1
  end_job "$pid_b" || status=1
  end_job "$pid_c" || status=1
  end_job "$sentinel" || status=1
  rm -rf "$WORK"
  exit "$status"
}
trap cleanup EXIT
# An unrelated process of the same name the fixtures use. Nothing below may stop it.
sleep 300 &
sentinel=$!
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
# Never the real shared locks: these fixtures compile nothing and must not wait on AppShare.
export TWINDESK_XCODE_LOCK="$WORK/xcode.lock" TWINDESK_GRADLE_LOCK="$WORK/gradle.lock"
export TWINDESK_SHARED_LOCK_WAIT_SECONDS=0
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

# A held shared lock refuses the build before the slot is taken, and the lock file stays.
hold_lock() { # lockfile: holds it until $WORK/release exists
  rm -f "$WORK/held" "$WORK/release"
  python3 -c 'import fcntl,os,sys,time
f = open(sys.argv[1], "a"); fcntl.flock(f, fcntl.LOCK_EX); open(sys.argv[2], "w").close()
while not os.path.exists(sys.argv[3]): time.sleep(0.05)' "$1" "$WORK/held" "$WORK/release" &
  pid_a=$!
  for _ in $(seq 1 100); do [ -e "$WORK/held" ] && return 0; sleep 0.05; done
  echo 'the lock holder never started' >&2; exit 1
}
release_lock() { touch "$WORK/release"; wait "$pid_a"; pid_a=""; }
hold_lock "$TWINDESK_GRADLE_LOCK"
for platform in android tv; do
  if out=$(tools/build/local-build.sh "$platform" "$head" 2>&1); then exit 1; fi
  grep -q 'shared gradle lock busy' <<< "$out"
done
test ! -e "$TWINDESK_COMPILE_SLOT"
test -f "$TWINDESK_GRADLE_LOCK"
release_lock

# A lock file replaced while a build waits on the old one: the build must lock the new one.
hold_lock "$TWINDESK_GRADLE_LOCK"
TWINDESK_SHARED_LOCK_WAIT_SECONDS=6 tools/build/local-build.sh android "$head" \
  > "$WORK/replaced.out" 2>&1 &
pid_b=$!
sleep 2 # let it open the old file and start waiting
rm "$TWINDESK_GRADLE_LOCK"
python3 -c 'import fcntl,os,sys,time
f = open(sys.argv[1], "a"); fcntl.flock(f, fcntl.LOCK_EX); open(sys.argv[2], "w").close()
while not os.path.exists(sys.argv[3]): time.sleep(0.05)' \
  "$TWINDESK_GRADLE_LOCK" "$WORK/held-new" "$WORK/release-new" &
pid_c=$!
for _ in $(seq 1 100); do [ -e "$WORK/held-new" ] && break; sleep 0.05; done
test -e "$WORK/held-new"
release_lock
if wait "$pid_b"; then echo 'the build ran on a replaced lock file' >&2; exit 1; fi
pid_b=""
grep -q 'shared gradle lock busy' "$WORK/replaced.out"
touch "$WORK/release-new"
wait "$pid_c"
pid_c=""

# The lock is held for the build, and a process the build leaves behind does not keep it.
cp android/gradlew "$WORK/gradlew.fixture"
cat > android/gradlew <<'STUB'
#!/bin/bash
python3 -c 'import fcntl,sys
try:
    fcntl.flock(open(sys.argv[1], "a"), fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(0)
sys.exit(1)' "$TWINDESK_GRADLE_LOCK" || exit 12
# The stand-in daemon ends when asked, or on its own; nothing signals it.
( n=0
  while [ ! -e "$DAEMON_STOP" ] && [ "$n" -lt 300 ]; do sleep 0.1; n=$((n + 1)); done
  : > "$DAEMON_STOP.done" ) >/dev/null 2>&1 &
STUB
git -c user.name=fixture -c user.email=fixture@example.invalid commit -qam daemon
DAEMON_STOP="$WORK/daemon.stop" tools/build/local-build.sh android "$(git rev-parse HEAD)"
test ! -e "$WORK/daemon.stop.done" # still running, so the next check means something
python3 -c 'import fcntl,sys; fcntl.flock(open(sys.argv[1], "a"), fcntl.LOCK_EX | fcntl.LOCK_NB)' \
  "$TWINDESK_GRADLE_LOCK" || { echo 'a leftover daemon kept the shared lock' >&2; exit 1; }
touch "$WORK/daemon.stop"
for _ in $(seq 1 100); do [ -e "$WORK/daemon.stop.done" ] && break; sleep 0.1; done
test -e "$WORK/daemon.stop.done" || { echo 'the stand-in daemon did not end' >&2; exit 1; }
cp "$WORK/gradlew.fixture" android/gradlew
git -c user.name=fixture -c user.email=fixture@example.invalid commit -qam restore
head=$(git rev-parse HEAD)

# Two concurrent candidates get separate caches, and the first to finish removes only its own.
CACHE_LOG="$WORK/cache-log"
HOLD_A="$WORK/hold-a"
HOLD_B="$WORK/hold-b"
HOLD="$HOLD_A" CACHE_LOG="$CACHE_LOG" TWINDESK_COMPILE_SLOT="$WORK/slot-a" \
  TWINDESK_GRADLE_LOCK="$WORK/gradle-a.lock" \
  tools/build/local-build.sh android "$head" &
pid_a=$!
HOLD="$HOLD_B" CACHE_LOG="$CACHE_LOG" TWINDESK_COMPILE_SLOT="$WORK/slot-b" \
  TWINDESK_GRADLE_LOCK="$WORK/gradle-b.lock" \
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
hold_lock "$TWINDESK_XCODE_LOCK"
if out=$(tools/build/local-build.sh ios "$ios_head" 2>&1); then exit 1; fi
grep -q 'shared xcode lock busy' <<< "$out"
release_lock
tools/build/local-build.sh ios "$ios_head"
test -e ios/Vendor/CTwinDeskNetwork.xcframework || { echo 'the linked cache was removed'; exit 1; }
first_target=$(readlink ios/Vendor/CTwinDeskNetwork.xcframework)
tools/build/local-build.sh ios "$ios_head"
test -e ios/Vendor/CTwinDeskNetwork.xcframework || { echo 'the second run removed the first link target'; exit 1; }
test "$(readlink ios/Vendor/CTwinDeskNetwork.xcframework)" = "$first_target"
jobs -pr | grep -qx "$sentinel" || { echo 'an unrelated process was stopped' >&2; exit 1; }
echo 'ios cache ownership fixtures passed'
