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
#   linked cache kept while still linked; live target kept;
#   unreferenced own predecessor removed once the link moves away from it;
#   an explicit (unknown) cache never removed, even unreferenced;
#   a pattern-shaped directory the link never pointed at never removed;
#   a predecessor whose owner run is still alive never removed.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-cache-retention.XXXXXX")
bg_pid=""
cleanup() {
  [ -z "$bg_pid" ] || kill "$bg_pid" 2>/dev/null || true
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
unset TWINDESK_NETWORK_CACHE HOLD STUB_LABEL STUB_LINK CACHE_LOG FAIL_BUILD
export PATH="$WORK/repo/stub:$PATH" TWINDESK_COMPILE_WAIT_SECONDS=0

run_build() {
  local label=$1 link=$2 slot=$3; shift 3
  env STUB_LABEL="$label" STUB_LINK="$link" CACHE_LOG="$WORK/cache-log" \
    TWINDESK_COMPILE_SLOT="$slot" "$@" \
    tools/build/local-build.sh ios "$head"
}
cache_of() { awk -F'|' -v l="$1" '$1 == l { c = $2 } END { print c }' "$WORK/cache-log" 2>/dev/null; }
link_target() { readlink ios/Vendor/CTwinDeskNetwork.xcframework; }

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

# Run B: the Vendor target changes A -> B. On exit B is the live target and is
# kept; A is unreferenced, ours (this checkout's previous link), and dead.
run_build b replace "$WORK/slot-b"
cache_b=$(cache_of b)
[ -n "$cache_b" ] && [ "$cache_b" != "$cache_a" ] || fail 'run B did not get its own cache'
assert_dir "$cache_b"
assert_live_link
[ "$(link_target)" = "$cache_b/payload-b" ] || fail 'run B target mismatch'
assert_gone "$cache_a"
assert_dir "$TRAP"
echo 'ok: unreferenced own predecessor removed, live target kept'

# Run U: explicit cache is the caller's. The link moves B -> U; B (own) goes,
# U stays as the live target.
UNKNOWN="$WORK/unknown-cache"
mkdir -p "$UNKNOWN"
touch "$UNKNOWN/keep"
run_build u replace "$WORK/slot-u" "TWINDESK_NETWORK_CACHE=$UNKNOWN"
assert_live_link
[ "$(link_target)" = "$UNKNOWN/payload-u" ] || fail 'run U target mismatch'
assert_dir "$UNKNOWN"
[ -f "$UNKNOWN/keep" ] || fail 'explicit cache contents removed'
assert_gone "$cache_b"
echo 'ok: explicit live cache kept, previous own cache removed'

# Run D: the link moves U -> D. D is live and kept; U is now unreferenced but
# unknown, so it is never removed.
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
# exit; the live predecessor D is kept.
run_build e none "$WORK/slot-e"
cache_e=$(cache_of e)
assert_gone "$cache_e"
assert_dir "$cache_d"
assert_live_link
echo 'ok: unreferenced own cache removed, still-linked predecessor kept'

# Run F: link points at the cache root itself. A live target is never removed,
# exact target included; D is now unreferenced and is removed.
run_build f exact "$WORK/slot-f"
cache_f=$(cache_of f)
assert_dir "$cache_f"
assert_live_link
[ "$(link_target)" = "$cache_f" ] || fail 'run F exact target mismatch'
assert_gone "$cache_d"
echo 'ok: exact live target kept'

# Run H (held open) then run I moves the link H -> I. I must not remove H
# while its owner run is still alive. When H exits, H is unreferenced own and
# is removed, and H's own predecessor F (exact target) is swept.
run_build h replace "$WORK/slot-h" "HOLD=$WORK/hold-h" &
bg_pid=$!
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
wait "$bg_pid"
bg_pid=""
assert_gone "$cache_h"
assert_gone "$cache_f"
assert_dir "$cache_i"
echo 'ok: live-owner predecessor kept, then removed with its own exit'

# Run J: the link moves I -> J; I is unreferenced own with a dead owner.
run_build j replace "$WORK/slot-j"
cache_j=$(cache_of j)
assert_dir "$cache_j"
assert_live_link
[ "$(link_target)" = "$cache_j/payload-j" ] || fail 'run J target mismatch'
assert_gone "$cache_i"
assert_dir "$UNKNOWN"
[ -f "$UNKNOWN/keep" ] || fail 'unknown cache removed at the end'
assert_dir "$TRAP"
[ -f "$TRAP/keep" ] || fail 'unlinked pattern-shaped directory was swept'
echo 'ok: final predecessor removed, unknown and unlinked caches kept'
echo 'cache retention fixtures passed'
