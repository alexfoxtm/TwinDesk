#!/bin/bash
# Cache retention when the iOS Vendor target moves to another cache.
#
# The real network build replaces ios/Vendor/CTwinDeskNetwork.xcframework on
# every build, so a later run can orphan the per-run cache an earlier run was
# kept alive for. This fixture runs the real local-build.sh wrapper in a
# disposable checkout with stub tools only; nothing is compiled and no real
# cache, slot, or checkout is touched.
#
# Matrix:
#   linked cache kept while still linked;
#   a predecessor cache never swept: no run removes another run's cache;
#   an explicit (unknown) cache never removed, even unreferenced;
#   a pattern-shaped directory the link never pointed at never removed;
#   a cache another live run leased (reverse borrower) never removed by its owner;
#   a cache whose link scan fails (find exits nonzero) never removed;
#   a lease created during the link scan keeps the cache;
#   the run's own unlinked cache removed while its owner marker proves it ours;
#   a relative spelling of a link protects its target like an absolute one.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-cache-retention.XXXXXX")
bg_pids=()
cleanup() {
  local pid
  # The + guard: macOS bash 3.2 treats an empty array as unbound under set -u.
  # Only a job this shell started and still lists as running.
  for pid in ${bg_pids[@]+"${bg_pids[@]}"}; do
    if jobs -pr | grep -qx "$pid"; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  chmod -R u+rwX "$WORK" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
assert_dir() { [ -d "$1" ] || fail "expected directory to exist: $1"; }
assert_gone() { [ ! -e "$1" ] || fail "expected removed: $1"; }
assert_live_link() { [ -e ios/Vendor/CTwinDeskNetwork.xcframework ] || fail "Vendor link does not resolve"; }

mkdir -p "$WORK/repo"
cd "$WORK/repo"
mkdir -p tools/build ios/Vendor mac/scripts stub network
cp "$ROOT/tools/build/local-build.sh" tools/build/
cp "$ROOT/mac/scripts/fork-build.sh" mac/scripts/
printf '%s\n' 'CURRENT_PROJECT_VERSION = 168' > ios/ForkBuild.xcconfig
printf '#!/bin/bash\nexit 0\n' > stub/java
for tool in go xcodebuild xcodegen zip unzip; do cp stub/java "stub/$tool"; done
cat > ios/build.sh <<'SH'
#!/bin/bash
set -e
cd "$(dirname "$0")"
../network/build.sh ios
SH
cat > network/build.sh <<'SH'
#!/bin/bash
set -euo pipefail
[ "${1:-}" = ios ]
label=${STUB_LABEL:?}
root=${TWINDESK_NETWORK_CACHE:?}
mkdir -p "$root/payload-$label"
printf '%s\n' "$label" > "$root/payload-$label/marker"
if [ -n "${CACHE_LOG:-}" ]; then printf '%s|%s\n' "$label" "$root" >> "$CACHE_LOG"; fi
case "${STUB_LINK:-replace}" in
  replace) rm -f ../ios/Vendor/CTwinDeskNetwork.xcframework
           ln -s "$root/payload-$label" ../ios/Vendor/CTwinDeskNetwork.xcframework ;;
  exact)   rm -f ../ios/Vendor/CTwinDeskNetwork.xcframework
           ln -s "$root" ../ios/Vendor/CTwinDeskNetwork.xcframework ;;
  none)    ;;
  *) echo "unknown STUB_LINK" >&2; exit 1 ;;
esac
if [ -n "${SCAN_TRAP:-}" ]; then mkdir -p ../blocked; chmod 000 ../blocked; fi
if [ -n "${HOLD:-}" ]; then
  while [ ! -e "$HOLD" ]; do sleep 0.1; done
fi
exit "${FAIL_BUILD:-0}"
SH
chmod +x stub/java stub/go stub/xcodebuild stub/xcodegen stub/zip stub/unzip ios/build.sh network/build.sh
git init -q
printf 'ios/Vendor/\n' >> .git/info/exclude
git add .
git -c user.name=fixture -c user.email=fixture@example.invalid commit -qm fixture
head=$(git rev-parse HEAD)
unset TWINDESK_NETWORK_CACHE HOLD STUB_LABEL STUB_LINK CACHE_LOG FAIL_BUILD SCAN_TRAP
export PATH="$WORK/repo/stub:$PATH" TWINDESK_COMPILE_WAIT_SECONDS=0

run_build() {
  local label=$1 link=$2 slot=$3; shift 3
  env STUB_LABEL="$label" STUB_LINK="$link" CACHE_LOG="$WORK/cache-log" \
    TWINDESK_COMPILE_SLOT="$slot" TWINDESK_XCODE_LOCK="$slot.xcode.lock" "$@" \
    tools/build/local-build.sh ios "$head"
}
cache_of() { awk -F'|' -v l="$1" '$1 == l { c = $2 } END { print c }' "$WORK/cache-log" 2>/dev/null; }
link_target() { readlink ios/Vendor/CTwinDeskNetwork.xcframework; }
relpath() {
  # Relative path from directory $2 to target $1, both absolute.
  local target=$1 base=$2 i=0 j out=
  local -a t b
  IFS=/ read -r -a t <<< "${target#/}"
  IFS=/ read -r -a b <<< "${base#/}"
  while [ "$i" -lt "${#b[@]}" ] && [ "$i" -lt "${#t[@]}" ] && [ "${b[$i]}" = "${t[$i]}" ]; do
    i=$((i + 1))
  done
  for ((j = i; j < ${#b[@]}; j++)); do out+="../"; done
  for ((j = i; j < ${#t[@]}; j++)); do out+="${t[$j]}/"; done
  printf '%s\n' "${out%/}"
}

# A pattern-shaped directory under the scratch root that no link ever pointed
# at: not proven ours by this checkout's link, so it must never be swept.
TRAP="$WORK/twindesk-network-cache.$head.999999.planted"
mkdir -p "$TRAP"
touch "$TRAP/keep"

# Run A: link lands in A; on exit A is kept because the link still points into it.
run_build a replace "$WORK/slot-a"
cache_a=$(cache_of a)
[ -n "$cache_a" ] || fail 'run A recorded no cache'
assert_dir "$cache_a"
assert_live_link
[ "$(link_target)" = "$cache_a/payload-a" ] || fail 'run A target mismatch'
echo 'ok: linked cache kept while still linked'

# Run B: the Vendor target changes A -> B. B is live and kept. A is now
# unreferenced but is another run's cache, so it is never swept.
run_build b replace "$WORK/slot-b"
cache_b=$(cache_of b)
[ -n "$cache_b" ] && [ "$cache_b" != "$cache_a" ] || fail 'run B did not get its own cache'
assert_dir "$cache_b"
assert_live_link
[ "$(link_target)" = "$cache_b/payload-b" ] || fail 'run B target mismatch'
assert_dir "$cache_a"
assert_dir "$TRAP"
echo 'ok: predecessor kept, live target kept'

# Run U: explicit cache is the caller's. The link moves B -> U; B (another
# run's) stays, U stays as the live target.
UNKNOWN="$WORK/unknown-cache"
mkdir -p "$UNKNOWN"
touch "$UNKNOWN/keep"
run_build u replace "$WORK/slot-u" "TWINDESK_NETWORK_CACHE=$UNKNOWN"
assert_live_link
[ "$(link_target)" = "$UNKNOWN/payload-u" ] || fail 'run U target mismatch'
assert_dir "$UNKNOWN"
[ -f "$UNKNOWN/keep" ] || fail 'explicit cache contents removed'
assert_dir "$cache_b"
echo 'ok: explicit live cache kept, previous cache never swept'

# Run D: the link moves U -> D. D is live and kept; U is now unreferenced but
# caller-owned, so it is never removed.
run_build d replace "$WORK/slot-d"
cache_d=$(cache_of d)
assert_dir "$cache_d"
assert_live_link
[ "$(link_target)" = "$cache_d/payload-d" ] || fail 'run D target mismatch'
assert_dir "$UNKNOWN"
[ -f "$UNKNOWN/keep" ] || fail 'unknown unreferenced cache was removed'
assert_dir "$TRAP"
echo 'ok: unknown cache kept even when unreferenced'

# Run E: no link change. This run's own cache is unreferenced and removed on
# exit; the still-linked predecessor D is kept.
run_build e none "$WORK/slot-e"
cache_e=$(cache_of e)
assert_gone "$cache_e"
assert_dir "$cache_d"
assert_live_link
echo 'ok: own unlinked cache removed, still-linked cache kept'

# Run F: link points at the cache root itself. A live target is never removed,
# exact target included; D is now unreferenced and is never swept.
run_build f exact "$WORK/slot-f"
cache_f=$(cache_of f)
assert_dir "$cache_f"
assert_live_link
[ "$(link_target)" = "$cache_f" ] || fail 'run F exact target mismatch'
assert_dir "$cache_d"
echo 'ok: exact live target kept'

# Run H (held open) then run I moves the link H -> I. H keeps its own cache
# while it runs; when H exits its cache is unreferenced and its own cleanup
# removes it. F, the previous target, is never swept.
run_build h replace "$WORK/slot-h" "HOLD=$WORK/hold-h" &
bg_pids+=("$!")
for _ in $(seq 1 100); do
  [ -n "$(cache_of h)" ] && break
  sleep 0.1
done
cache_h=$(cache_of h)
[ -n "$cache_h" ] || fail 'held run recorded no cache'
assert_dir "$cache_h"
run_build i replace "$WORK/slot-i"
cache_i=$(cache_of i)
assert_dir "$cache_i"
assert_live_link
[ "$(link_target)" = "$cache_i/payload-i" ] || fail 'run I target mismatch'
assert_dir "$cache_h"
touch "$WORK/hold-h"
wait "${bg_pids[0]}"
bg_pids=()
assert_gone "$cache_h"
assert_dir "$cache_f"
assert_dir "$cache_i"
echo 'ok: held cache removed only by its own exit, predecessor kept'

# Run J: the link moves I -> J; I is unreferenced but never swept.
run_build j replace "$WORK/slot-j"
cache_j=$(cache_of j)
assert_dir "$cache_j"
assert_live_link
[ "$(link_target)" = "$cache_j/payload-j" ] || fail 'run J target mismatch'
assert_dir "$cache_i"
assert_dir "$UNKNOWN"
[ -f "$UNKNOWN/keep" ] || fail 'unknown cache removed at the end'
assert_dir "$TRAP"
[ -f "$TRAP/keep" ] || fail 'unlinked pattern-shaped directory was swept'
echo 'ok: final predecessor kept, unknown and unlinked caches kept'

# Reverse borrower: B explicitly uses A's cache through another compile slot
# while A is still running, and A's own link never points into it. On exit A
# must keep it: B's lease proves a live run is using it.
rm -f ios/Vendor/CTwinDeskNetwork.xcframework
run_build a4 none "$WORK/slot-a4" "HOLD=$WORK/hold-a4" &
bg_pids+=("$!")
for _ in $(seq 1 100); do
  [ -n "$(cache_of a4)" ] && break
  sleep 0.1
done
cache_a4=$(cache_of a4)
[ -n "$cache_a4" ] || fail 'reverse borrower: A recorded no cache'
run_build b4 replace "$WORK/slot-b4" "TWINDESK_NETWORK_CACHE=$cache_a4" "HOLD=$WORK/hold-b4" &
bg_pids+=("$!")
for _ in $(seq 1 100); do
  [ -n "$(cache_of b4)" ] && break
  sleep 0.1
done
[ "$(cache_of b4)" = "$cache_a4" ] || fail 'reverse borrower: B did not use A cache'
touch "$WORK/hold-a4"
wait "${bg_pids[0]}"
bg_pids=("${bg_pids[1]}")
assert_dir "$cache_a4"
[ -e ios/Vendor/CTwinDeskNetwork.xcframework ] || fail 'reverse borrower: B link broke when A exited'
touch "$WORK/hold-b4"
wait "${bg_pids[0]}"
bg_pids=()
assert_dir "$cache_a4"
echo 'ok: reverse borrower cache kept when its owner exits'

# A scan that errors is not proof of "no reference": the stub leaves an
# unreadable directory in the checkout, so find exits nonzero and the cache
# stays instead of being read as unlinked.
run_build s none "$WORK/slot-s" "SCAN_TRAP=1"
cache_s=$(cache_of s)
[ -n "$cache_s" ] || fail 'failed-scan run recorded no cache'
assert_dir "$cache_s"
chmod 755 blocked
rm -rf blocked
echo 'ok: failed link scan keeps the cache'

# A lease that lands while removal scans must survive: lease acquisition and
# removal share one per-cache lock, and the lease check runs again under it
# after the scan. The stub find writes the lease on its first call, then runs
# the real find, so the lease appears exactly in the scan window.
REAL_FIND=$(command -v find)
cat > stub/find <<SH
#!/bin/bash
if [ -n "\${SCAN_LEASE_MARKER:-}" ] && [ ! -e "\$SCAN_LEASE_MARKER" ]; then
  : > "\$SCAN_LEASE_MARKER"
  cache=\$(cd "\$TWINDESK_NETWORK_CACHE" && pwd -P)
  [ -d "\$cache.lock" ] || { echo 'scan ran outside the cache lock' >&2; exit 3; }
  printf '%s\n' stub > "\$cache/.twindesk-cache-lease.stub.\$\$"
fi
exec "$REAL_FIND" "\$@"
SH
chmod +x stub/find
printf 'stub/find\n' >> .git/info/exclude
run_build l none "$WORK/slot-l" "SCAN_LEASE_MARKER=$WORK/scan-lease-marker"
cache_l=$(cache_of l)
[ -n "$cache_l" ] || fail 'scan-lease run recorded no cache'
assert_dir "$cache_l"
ls "$cache_l"/.twindesk-cache-lease.stub.* >/dev/null 2>&1 ||
  fail 'lease written during the scan was removed with the cache'
echo 'ok: lease written during the scan keeps the cache'
rm -f stub/find

# Two checkouts sharing one scratch root. Ownership is recorded inside the cache,
# so A using B's cache explicitly does not make it A's: when A moves its link
# away, B's cache and B's link must survive.
git clone -q "$WORK/repo" "$WORK/repo-b"
mkdir -p "$WORK/repo-b/ios/Vendor"
printf 'ios/Vendor/\n' >> "$WORK/repo-b/.git/info/exclude"
run_build_b() {
  local label=$1 link=$2 slot=$3; shift 3
  ( cd "$WORK/repo-b" && env STUB_LABEL="$label" STUB_LINK="$link" CACHE_LOG="$WORK/cache-log" \
      TWINDESK_COMPILE_SLOT="$slot" TWINDESK_XCODE_LOCK="$slot.xcode.lock" "$@" \
      tools/build/local-build.sh ios "$head" )
}
run_build_b b1 replace "$WORK/slot-shared"
cache_b1=$(cache_of b1)
[ -n "$cache_b1" ] || fail 'checkout B recorded no cache'
assert_dir "$cache_b1"
[ "$(readlink "$WORK/repo-b/ios/Vendor/CTwinDeskNetwork.xcframework")" = "$cache_b1/payload-b1" ] ||
  fail 'checkout B link mismatch'

# A explicitly uses B's cache, then A moves to its own.
run_build a2 replace "$WORK/slot-shared" "TWINDESK_NETWORK_CACHE=$cache_b1"
[ "$(link_target)" = "$cache_b1/payload-a2" ] || fail 'checkout A did not use B cache'
run_build a3 replace "$WORK/slot-shared"
cache_a3=$(cache_of a3)
assert_dir "$cache_a3"
assert_dir "$cache_b1"
[ -e "$WORK/repo-b/ios/Vendor/CTwinDeskNetwork.xcframework" ] ||
  fail 'checkout A removed a cache checkout B still links into'
[ "$(readlink "$WORK/repo-b/ios/Vendor/CTwinDeskNetwork.xcframework")" = "$cache_b1/payload-b1" ] ||
  fail 'checkout B link was retargeted'
echo 'ok: another checkout cache kept even after explicit use'

# An equivalent relative spelling of the link is a live reference, not a
# replacement: the cache it resolves into must be kept, and stays kept once
# the link moves away.
run_build r1 replace "$WORK/slot-rel"
cache_r1=$(cache_of r1)
assert_dir "$cache_r1"
ln -sfn "$(relpath "$cache_r1/payload-r1" "$WORK/repo/ios/Vendor")" ios/Vendor/CTwinDeskNetwork.xcframework
[ -e ios/Vendor/CTwinDeskNetwork.xcframework ] || fail 'relative link does not resolve'
run_build r2 none "$WORK/slot-rel"
cache_r2=$(cache_of r2)
assert_gone "$cache_r2"
assert_dir "$cache_r1"
[ -e ios/Vendor/CTwinDeskNetwork.xcframework ] || fail 'relative link target was removed'
echo 'ok: equivalent relative link counted as a reference'
run_build r3 replace "$WORK/slot-rel"
assert_dir "$cache_r1"
assert_live_link
echo 'ok: relative-link target kept once the link moves'
echo 'cache retention fixtures passed'
