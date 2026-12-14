#!/bin/bash
# Readable reference status for the exact artifact in the local launcher.
# Runs the preflight only (--check, stub tools, no build) through the real
# tools/build/local-build.sh entrypoint in a synthetic repo, and asserts the
# printed status line names the exact commit given, the fork build read from
# ios/ForkBuild.xcconfig, and the platform. A wrong commit is refused with
# no status line. The line must stay human-readable (one line, key=value
# pairs) so an operator can cite it as the reference status.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-launcher-status.XXXXXX")
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT
mkdir "$WORK/repo"
cd "$WORK/repo"
mkdir -p tools/build ios mac/scripts stub
cp "$ROOT/tools/build/local-build.sh" tools/build/
cp "$ROOT/mac/scripts/fork-build.sh" mac/scripts/
# Distinctive number: proves fork_build is read from this file, not hardcoded.
printf '%s\n' 'CURRENT_PROJECT_VERSION = 317' > ios/ForkBuild.xcconfig
printf '#!/bin/bash\nexit 0\n' > stub/java
cp stub/java stub/go
chmod +x tools/build/local-build.sh stub/java stub/go
git init -q
git add .
git -c user.name=fixture -c user.email=fixture@example.invalid commit -qm fixture
head=$(git rev-parse HEAD)
expected_build=$(sed -n 's/^CURRENT_PROJECT_VERSION = \([1-9][0-9]*\)$/\1/p' ios/ForkBuild.xcconfig)
[ "$expected_build" = 317 ] || { echo 'fixture ForkBuild.xcconfig parse failed' >&2; exit 1; }
unset TWINDESK_NETWORK_CACHE
export PATH="$WORK/repo/stub:$PATH" TWINDESK_COMPILE_SLOT="$WORK/slot" TWINDESK_COMPILE_WAIT_SECONDS=0

fail() { echo "launcher-status: $*" >&2; exit 1; }

# Correct commit: --check prints exactly one status line and builds nothing.
tools/build/local-build.sh android "$head" --check > "$WORK/status.out" 2> "$WORK/status.err" \
  || fail 'preflight with the exact commit must exit 0'
test ! -e "$TWINDESK_COMPILE_SLOT" || fail '--check must not take the compile slot (no build)'
[ ! -s "$WORK/status.err" ] || fail "preflight must be quiet on stderr, got: $(cat "$WORK/status.err")"

lines=$(wc -l < "$WORK/status.out" | tr -d ' ')
[ "$lines" = 1 ] || fail "status must be exactly one line, got $lines: $(cat "$WORK/status.out")"

status=$(cat "$WORK/status.out")
expected="commit=$head fork_build=$expected_build platform=android"
[ "$status" = "$expected" ] || fail "status mismatch:
  got:      $status
  expected: $expected"

# Human-readable: one line of space-separated key=value pairs, no quoting
# or separators an operator would have to decode.
case "$status" in
  *\"*|*\'*|*","*|*";"*|*"{"*|*"}"*|*"["*|*"]"*) fail "status is not plain key=value text: $status";;
esac
[[ "$status" =~ ^commit=[0-9a-f]{40}\ fork_build=[1-9][0-9]*\ platform=[a-z]+$ ]] \
  || fail "status is not 'commit=<40 hex> fork_build=<n> platform=<word>': $status"
tokens=$(printf '%s\n' "$status" | awk '{print NF}')
[ "$tokens" = 3 ] || fail "status must be three key=value pairs, got $tokens: $status"
for pair in $status; do
  case "$pair" in =*) fail "not a key=value pair: $pair";; esac
  case "$pair" in *=?*) ;; *) fail "empty value in pair: $pair";; esac
done
case "$status" in
  "commit=$head "* ) ;;
  *) fail "status does not name the exact commit given: $status";;
esac
case "$status" in
  *" fork_build=$expected_build "* ) ;;
  *) fail "status does not name the ForkBuild.xcconfig build $expected_build: $status";;
esac
case "$status" in
  *" platform=android") ;;
  *) fail "status does not name the platform asked for: $status";;
esac

# Same commit/build on another platform: only the platform word follows the ask.
tools/build/local-build.sh tv "$head" --check > "$WORK/status-tv.out" 2>/dev/null \
  || fail 'preflight for tv with the exact commit must exit 0'
tv_status=$(cat "$WORK/status-tv.out")
[ "$tv_status" = "commit=$head fork_build=$expected_build platform=tv" ] \
  || fail "tv status mismatch: $tv_status"

# Wrong commit: refused, non-zero, and no status line on stdout.
if tools/build/local-build.sh android 0000000000000000000000000000000000000000 --check \
     > "$WORK/wrong.out" 2> "$WORK/wrong.err"; then
  fail 'wrong commit must be refused'
fi
[ ! -s "$WORK/wrong.out" ] || fail "wrong commit printed a status line: $(cat "$WORK/wrong.out")"
if grep -q '^commit=' "$WORK/wrong.out"; then fail 'wrong commit printed a commit= status'; fi
grep -q 'wrong checkout commit' "$WORK/wrong.err" \
  || fail "wrong commit refusal must say why, got: $(cat "$WORK/wrong.err")"
test ! -e "$TWINDESK_COMPILE_SLOT" || fail 'refused preflight must not take the compile slot'

echo "launcher status fixtures passed: $status"
