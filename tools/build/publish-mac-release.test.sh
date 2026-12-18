#!/bin/bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# tools/build/publish-mac-release.sh with stub gh and codesign: no network, signing or
# publication. A missing, empty or unsigned archive, and an upload that fails, exit non-zero and
# never reach the publish step; a real archive uploads with its checksum, is read back, and only a
# draft is then marked published (an already published release is left as it is).
set -euo pipefail
SCRIPT="$(cd "$(dirname "$0")" && pwd)/publish-mac-release.sh"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-publish-test.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/stubs"
cat > "$WORK/stubs/gh" <<'STUB'
#!/bin/bash
# Every call is recorded; the release's state and assets are files the test owns.
printf '%s\n' "$*" >> "$GH_LOG"
case "$1 $2" in
  'release view')
    case "$*" in
      *'--json isDraft'*) printf '%s\n' "${GH_DRAFT:-true}" ;;
      *'--json assets'*) cat "$GH_ASSETS" 2>/dev/null || true ;;
      *) exit 1 ;;
    esac ;;
  'release upload')
    [ "${GH_UPLOAD_FAIL:-0}" = 0 ] || exit 1
    for a in "${@:4}"; do
      case "$a" in
        --*) ;;
        *.sha256) cat "$a" >> "$GH_SUMS"; basename "$a" >> "$GH_ASSETS" ;;
        *) basename "$a" >> "$GH_ASSETS" ;;
      esac
    done ;;
  'release edit') [ "${GH_EDIT_FAIL:-0}" = 0 ] || exit 1 ;;
  *) exit 1 ;;
esac
STUB
cat > "$WORK/stubs/codesign" <<'STUB'
#!/bin/bash
exit "${CODESIGN_FAIL:-0}"
STUB
chmod +x "$WORK/stubs/gh" "$WORK/stubs/codesign"
export PATH="$WORK/stubs:$PATH"
export GH_LOG="$WORK/gh.log" GH_ASSETS="$WORK/assets" GH_SUMS="$WORK/sums" GH_REPO=alexfoxtm/TwinDesk
: > "$GH_LOG"; : > "$GH_ASSETS"; : > "$GH_SUMS"

archive="$WORK/TwinDesk-Fork-3.3.4-203-arm64.dmg"
printf 'a signed disk image\n' > "$archive"

# Run an expected failure and forget the calls it made, so the next assertion sees only its own.
fail() {
  : > "$GH_LOG"
  if "$@" >"$WORK/out" 2>&1; then
    echo "Unexpected success: $*" >&2; cat "$WORK/out"; exit 1
  fi
}
calls() { cat "$GH_LOG"; }

# A missing archive is refused before anything is uploaded.
fail "$SCRIPT" v3.3.4-203 "$WORK/missing.dmg"
! calls | grep -q 'release upload' || { echo 'a missing archive was uploaded' >&2; exit 1; }

# An empty file is not an archive.
: > "$WORK/empty.dmg"
fail "$SCRIPT" v3.3.4-203 "$WORK/empty.dmg"
! calls | grep -q 'release upload' || { echo 'an empty archive was uploaded' >&2; exit 1; }

# An unsigned archive is refused.
fail env CODESIGN_FAIL=1 "$SCRIPT" v3.3.4-203 "$archive"
! calls | grep -q 'release upload' || { echo 'an unsigned archive was uploaded' >&2; exit 1; }

# A wrong tag or a non-Mac file is refused.
fail "$SCRIPT" 3.3.4-203 "$archive"
fail "$SCRIPT" v3.3.4-203 "$WORK/notes.txt"

# An upload that fails leaves the release unpublished.
fail env GH_UPLOAD_FAIL=1 "$SCRIPT" v3.3.4-203 "$archive"
! calls | grep -q 'release edit' || { echo 'a failed upload was published' >&2; exit 1; }

# The real archive: uploaded with its checksum, read back, and the draft then published.
"$SCRIPT" v3.3.4-203 "$archive" >"$WORK/out"
grep -q "release upload v3.3.4-203 $archive .*TwinDesk-Fork-3.3.4-203-arm64.dmg.sha256" <(calls) ||
  { echo 'the archive and its checksum were not uploaded together' >&2; cat "$WORK/out"; exit 1; }
grep -q 'release edit v3.3.4-203 .*--draft=false' <(calls) || { echo 'the draft was not published' >&2; exit 1; }

# The checksum names the file and its SHA-256, as the release publishes it.
sum=$(shasum -a 256 "$archive" | awk '{print $1}')
grep -qx "$sum  TwinDesk-Fork-3.3.4-203-arm64.dmg" "$GH_SUMS" || { echo 'the uploaded checksum is not the archive’s sha256' >&2; exit 1; }

# An already published release is not marked published again.
: > "$GH_LOG"
GH_DRAFT=false "$SCRIPT" v3.3.4-203 "$archive" >"$WORK/out"
! calls | grep -q 'release edit' || { echo 'a published release was edited again' >&2; exit 1; }

# A draft that cannot be published fails, and it is not reported as published.
fail env GH_EDIT_FAIL=1 "$SCRIPT" v3.3.4-203 "$archive"

echo 'publish-mac-release fixtures passed'
