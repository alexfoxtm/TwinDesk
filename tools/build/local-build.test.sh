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
mkdir android-tv
cat > android-tv/gradlew <<'STUB'
#!/bin/bash
set -eu
test "$*" = assembleDebug
test -d "$TWINDESK_COMPILE_SLOT"
test -z "${TWINDESK_NETWORK_CACHE:-}"
touch "$TV_RAN"
STUB
chmod +x stub/java stub/go android/gradlew android-tv/gradlew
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
TV_RAN="$WORK/tv-ran" tools/build/local-build.sh tv "$head"
test -f "$WORK/tv-ran"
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

# mac-only and --worktree. A separate fixture repository with a linked worktree; every lock and
# the slot are private, and the stand-in build-app.sh only writes a stub bundle.
W=$(cd "$WORK" && pwd -P) # TMPDIR is itself behind a symlink on macOS
unset MAC_ADHOC MAC_IDENTITY MAC_LOCAL_IDENTITY MAC_LOCAL_TEAM_ID MAC_LOCAL_SIGNING_CONFIG \
  MAC_TEAM_ID APPLE_TEAM_ID MAC_APP_PROFILE MAC_CAMERA_PROFILE MAC_SKIP_SIGN CSC_NAME CSC_LINK \
  CSC_KEY_PASSWORD TWINDESK_RELEASE_BUILD TWINDESK_FULL_APK TWINDESK_IOS_DEVELOPER_IPA \
  TWINDESK_SKIP_ANDROID_APK
export TWINDESK_XCODE_LOCK="$W/mo-xcode.lock" TWINDESK_GRADLE_LOCK="$W/mo-gradle.lock"
export TWINDESK_COMPILE_SLOT="$W/mo-slot" MO_LOG="$W/mo-log"
commit() { git -C "$1" -c user.name=fixture -c user.email=fixture@example.invalid commit -qm "$2"; }
mkdir -p "$W/mo/tools/build" "$W/mo/mac/scripts" "$W/mo/ios" "$W/bin"
cd "$W/mo"
cp "$ROOT/tools/build/local-build.sh" tools/build/
cp "$ROOT/mac/scripts/fork-build.sh" mac/scripts/
printf '%s\n' 'CURRENT_PROJECT_VERSION = 168' > ios/ForkBuild.xcconfig
echo 1.2.3 > .node-version
printf '%s\n' 'mac/dist/' 'mac/node_modules/' 'android/dist/' '*.apk' > .gitignore
printf '#!/bin/bash\nexit 0\n' > "$W/bin/go"
cp "$W/bin/go" "$W/bin/xcodebuild"; cp "$W/bin/go" "$W/bin/cargo"
printf '#!/bin/bash\necho 1.2.3\n' > "$W/bin/node"
printf '#!/bin/bash\necho "java must not be needed" >&2; exit 1\n' > "$W/bin/java"
chmod +x "$W/bin/"*
export PATH="$W/bin:$PATH"
cat > mac/build-app.sh <<'SH'
set -e
printf 'built skip=%s pwd=%s\n' "${TWINDESK_SKIP_ANDROID_APK:-}" "$(pwd -P)" >> "$MO_LOG"
# Neither lock fd reaches the build.
if (true >&8) 2>/dev/null; then echo 'lock fd 8 leaked' >&2; exit 13; fi
python3 -c 'import fcntl,sys
try: fcntl.flock(open(sys.argv[1], "a"), fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError: sys.exit(0)
sys.exit(1)' "$TWINDESK_XCODE_LOCK"
test -d "$TWINDESK_COMPILE_SLOT"
res='dist/TwinDesk Fork.app/Contents/Resources'
mkdir -p "$res"
case "${MO_FAULT:-}" in
  leak) mkdir -p "$res/app/mac/vendor"; : > "$res/app/mac/vendor/Leaked.APK" ;;
  linkleak) ln -s /nowhere/x.apk "$res/payload" ;;
  dirty) : > ../untracked ;;
  head) git -c user.name=fixture -c user.email=fixture@example.invalid commit -qm moved --allow-empty ;;
  noapp) rm -rf 'dist/TwinDesk Fork.app' ;;
esac
SH
printf '#!/bin/bash\necho "fork-install $*" >> "$MO_LOG"\n' > mac/fork-install.sh
git init -q; git add -A; commit . fixture
git worktree add -q -b lane "$W/wt"
for d in "$W/mo" "$W/wt"; do
  mkdir -p "$d/mac/node_modules/electron" "$d/mac/node_modules/.bin"
  : > "$d/mac/node_modules/electron/package.json"
  printf '#!/bin/sh\n' > "$d/mac/node_modules/.bin/electron-packager"
  chmod +x "$d/mac/node_modules/.bin/electron-packager"
done
head=$(git rev-parse HEAD)
lb="$W/mo/tools/build/local-build.sh"
app="$W/wt/mac/dist/TwinDesk Fork.app"

# Happy path: --check takes nothing; the build runs beside a held Gradle lock.
out=$("$lb" mac-only "$head" --worktree "$W/wt" --check)
test "$out" = "commit=$head fork_build=168 platform=mac-only"
"$lb" --worktree "$W/wt" --check mac-only "$head" >/dev/null
test ! -e "$TWINDESK_XCODE_LOCK" && test ! -e "$TWINDESK_GRADLE_LOCK" && test ! -e "$TWINDESK_COMPILE_SLOT"
test ! -e "$MO_LOG"
hold_lock "$TWINDESK_GRADLE_LOCK"
"$lb" mac-only "$head" --worktree "$W/wt"
release_lock
grep -qx "built skip=1 pwd=$W/wt/mac" "$MO_LOG"
test -d "$app" && test -z "$(find "$app" -iname '*.apk')"
test ! -e "$TWINDESK_COMPILE_SLOT"
rm -rf "$W/wt/mac/dist"
"$lb" mac-only "$head" >/dev/null # without --worktree it builds this checkout
grep -qx "built skip=1 pwd=$W/mo/mac" "$MO_LOG"
rm -rf "$W/mo/mac/dist"
printf '#!/bin/bash\nexit 0\n' > "$W/bin/java"
: > "$MO_LOG"
"$lb" mac "$head" >/dev/null
grep -qx 'fork-install --no-install' "$MO_LOG"

# Refusals before anything is built: the message names the reason, and the slot stays free.
refuse() { # expected text, command...
  local want=$1 out; shift
  : > "$MO_LOG"
  if out=$("$@" 2>&1); then echo "accepted: $*" >&2; exit 1; fi
  grep -qF -- "$want" <<< "$out" || { echo "wrong refusal of $*: $out" >&2; exit 1; }
  test ! -s "$MO_LOG" && test ! -e "$TWINDESK_COMPILE_SLOT"
}
hold_lock "$TWINDESK_XCODE_LOCK"
refuse 'shared xcode lock busy' "$lb" mac-only "$head" --worktree "$W/wt"
release_lock
ln -s "$W/wt" "$W/wt-link"
ln -s "$W" "$W/parent-link"
mkdir "$W/plain" "$W/wt/sub"
git clone -q "$W/mo" "$W/clone"
for path in "$W/wt-link" "$W/wt-link/" "$W/parent-link/wt"; do
  refuse 'no symlink' "$lb" mac-only "$head" --worktree "$path" --check
done
for path in "$W/plain" "$W/clone" "$W/wt/sub"; do
  refuse 'not a registered worktree' "$lb" mac-only "$head" --worktree "$path" --check
done
rmdir "$W/wt/sub"
refuse 'not a directory' "$lb" mac-only "$head" --worktree "$W/absent" --check
refuse 'absolute path' "$lb" mac-only "$head" --worktree ../wt --check
refuse 'takes one path' "$lb" mac-only "$head" --worktree
refuse 'takes one path' "$lb" mac-only "$head" --worktree ''
# A registered path whose .git now names another repository.
cp "$W/wt/.git" "$W/wt.git"
echo "gitdir: $W/clone/.git" > "$W/wt/.git"
refuse 'another repository' "$lb" mac-only "$head" --worktree "$W/wt" --check
cp "$W/wt.git" "$W/wt/.git"
refuse 'MAC_ADHOC' env MAC_ADHOC=1 "$lb" mac-only "$head" --worktree "$W/wt"
for name in TWINDESK_RELEASE_BUILD TWINDESK_FULL_APK TWINDESK_IOS_DEVELOPER_IPA MAC_IDENTITY \
  MAC_LOCAL_IDENTITY MAC_LOCAL_TEAM_ID MAC_LOCAL_SIGNING_CONFIG MAC_TEAM_ID APPLE_TEAM_ID \
  MAC_APP_PROFILE MAC_CAMERA_PROFILE MAC_SKIP_SIGN CSC_NAME CSC_LINK CSC_KEY_PASSWORD; do
  refuse "refuses $name" env "$name=1" "$lb" mac-only "$head" --worktree "$W/wt"
done
for apk in android/dist/TwinDesk-1-full.apk android/dist/other.APK mac/vendor/twindesk-android-full.apk; do
  mkdir -p "$W/wt/$(dirname "$apk")"; : > "$W/wt/$apk"
  refuse 'an APK the build could bundle' "$lb" mac-only "$head" --worktree "$W/wt"
  rm "$W/wt/$apk"
done
mkdir "$W/apks"; : > "$W/apks/a-full.apk"
rmdir "$W/wt/android/dist"; ln -s "$W/apks" "$W/wt/android/dist"
printf 'android/dist\n' >> "$W/mo/.git/info/exclude"
refuse 'symlinked android/dist' "$lb" mac-only "$head" --worktree "$W/wt"
rm "$W/wt/android/dist"
for stale in 'TwinDesk Fork.app' 'Old.app'; do
  mkdir -p "$W/wt/mac/dist/$stale"
  refuse 'move the previous build first' "$lb" mac-only "$head" --worktree "$W/wt"
  rm -rf "$W/wt/mac/dist"
done
: > "$W/wt/untracked"
git -C "$W/mo" config status.showUntrackedFiles no
refuse 'commit all build inputs first' "$lb" mac-only "$head" --worktree "$W/wt"
git -C "$W/mo" config --unset status.showUntrackedFiles
rm "$W/wt/untracked"

# The checkout or its inputs change while the build waits for the slot.
waiting_change() { # expected text, command that changes the worktree
  local want=$1; shift
  : > "$MO_LOG"
  mkdir "$TWINDESK_COMPILE_SLOT"
  TWINDESK_COMPILE_WAIT_SECONDS=20 "$lb" mac-only "$head" --worktree "$W/wt" > "$W/wait.out" 2>&1 &
  pid_b=$!
  for _ in $(seq 1 100); do grep -q platform=mac-only "$W/wait.out" && break; sleep 0.1; done
  grep -q platform=mac-only "$W/wait.out"
  "$@"
  rmdir "$TWINDESK_COMPILE_SLOT"
  if wait "$pid_b"; then echo "built after: $*" >&2; exit 1; fi
  pid_b=""
  grep -qF -- "$want" "$W/wait.out"
  test ! -s "$MO_LOG" && test ! -e "$TWINDESK_COMPILE_SLOT"
}
waiting_change 'changed while waiting' touch "$W/wt/untracked"
rm "$W/wt/untracked"
waiting_change 'changed while waiting' git -C "$W/wt" -c user.name=fixture \
  -c user.email=fixture@example.invalid commit -qm moved --allow-empty
git -C "$W/wt" reset -q --hard "$head"
waiting_change 'an APK the build could bundle' touch "$W/wt/android-late.apk" "$W/wt/mac/vendor/late.apk"
rm "$W/wt/android-late.apk" "$W/wt/mac/vendor/late.apk"

# A build that leaves a bad result fails after the fact.
for fault in 'leak:Leaked.APK' 'linkleak:Resources/payload' 'dirty:changed during the build' \
  'head:changed during the build' 'noapp:left no app directory'; do
  if out=$(MO_FAULT=${fault%%:*} "$lb" mac-only "$head" --worktree "$W/wt" 2>&1); then
    echo "accepted a build with fault $fault" >&2; exit 1
  fi
  grep -qF -- "${fault#*:}" <<< "$out" || { echo "wrong failure for $fault: $out" >&2; exit 1; }
  test ! -e "$TWINDESK_COMPILE_SLOT"
  rm -rf "$W/wt/mac/dist" "$W/wt/untracked"
  git -C "$W/wt" reset -q --hard "$head"
done

# The real build-app.sh, in a directory where every step it reaches is a stub: with the skip it
# reads no APK, without it the default pick is unchanged, and a release refuses the skip.
B="$W/app"
mkdir -p "$B/mac/scripts" "$B/mac/gmessages" "$B/mac/vendor" "$B/mac/node_modules/electron" \
  "$B/android/dist" "$B/mac-helper/.build/release" "$B/network" "$B/ios-signer" "$B/ios-control"
cp "$ROOT/mac/build-app.sh" "$B/mac/"
: > "$B/android/dist/x-full.apk"; : > "$B/mac/vendor/twindesk-android-full.apk"
echo '{"version":"1"}' > "$B/mac/package.json"
for s in mac/scripts/check-node-version.sh mac/scripts/fork-build.sh mac-helper/build.sh \
  mac/gmessages/build.sh network/build.sh ios-signer/build.sh ios-control/build.sh; do
  printf '#!/bin/sh\nexit 0\n' > "$B/$s"; chmod +x "$B/$s"
done
printf 'echo 168\n' > "$B/mac/scripts/fork-build.sh"
printf '#!/bin/sh\nmkdir -p "$3"; : > "$3/twindesk-network"\n' > "$B/network/build.sh"
printf 'echo "$1" > ../picked; exit 41\n' > "$B/mac/scripts/apk-badging.sh"
printf 'exit 42\n' > "$B/mac/scripts/fetch-adb.sh"
rc=0; TWINDESK_SKIP_ANDROID_APK=1 sh "$B/mac/build-app.sh" arm64 >/dev/null 2>&1 || rc=$?
test "$rc" = 42 && test ! -e "$B/picked" || { echo "the skip still read an APK (rc=$rc)" >&2; exit 1; }
rc=0; sh "$B/mac/build-app.sh" arm64 >/dev/null 2>&1 || rc=$?
test "$rc" = 41
grep -q 'android/dist/x-full.apk' "$B/picked"
if out=$(TWINDESK_SKIP_ANDROID_APK=1 TWINDESK_RELEASE_BUILD=1 sh "$B/mac/build-app.sh" 2>&1); then exit 1; fi
grep -q 'cannot be used for a release build' <<< "$out"
jobs -pr | grep -qx "$sentinel" || { echo 'an unrelated process was stopped' >&2; exit 1; }
echo 'mac-only and worktree fixtures passed'
