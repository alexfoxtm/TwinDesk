#!/bin/bash
# No networking, signing, installation or publication. Use a tiny isolated Git fixture and fake verifier.
set -euo pipefail
GUARD="$(cd "$(dirname "$0")" && pwd)/release-guard.sh"
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-release-guard.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
cd "$WORK"
git init -q
mkdir -p mac/scripts ios
cp "$HERE/mac/scripts/fork-build.sh" mac/scripts/
printf '%s\n' '{"version":"3.3.4"}' > mac/package.json
printf '%s\n' 'CURRENT_PROJECT_VERSION = 168' > ios/ForkBuild.xcconfig
git add .
git -c user.name=fixture -c user.email=fixture@example.invalid commit -qm first
git update-ref refs/remotes/origin/main HEAD
git tag v3.3.4-168
git tag v3.3.4-167
export GITHUB_REPOSITORY=alexfoxtm/TwinDesk
bad() {
  if "$@" >"$WORK.failure" 2>&1; then
    echo "Unexpected success: $*" >&2; rm -f "$WORK.failure"; exit 1
  fi
  rm -f "$WORK.failure"
}
"$GUARD" ref ''
"$GUARD" ref v3.3.4-168
bad env GITHUB_REPOSITORY=InukaAsith/TwinDesk "$GUARD" ref v3.3.4-168
bad "$GUARD" ref v3.3.4-167
bad "$GUARD" ref v3.3.4-169
bad "$GUARD" ref '$(touch BAD)'
test ! -e BAD
echo dirty > local.txt
bad "$GUARD" ref v3.3.4-168
rm -f local.txt
git -c user.name=fixture -c user.email=fixture@example.invalid commit --allow-empty -qm second
bad "$GUARD" ref v3.3.4-168
git tag v3.3.4-168-away
git tag -f v3.3.4-168 HEAD >/dev/null
bad "$GUARD" ref v3.3.4-168
cat > "$WORK/apksigner" <<'STUB'
#!/bin/sh
test "${VERIFY_EXIT:-0}" = 0 || exit 1
printf '%s\n' "${APK_SIGNATURE:-}"
STUB
chmod +x "$WORK/apksigner"
export APKSIGNER="$WORK/apksigner"
export EXPECTED_ANDROID_SIGNER_SHA256=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export APK_SIGNATURE="Signer #1 certificate SHA-256 digest: $EXPECTED_ANDROID_SIGNER_SHA256"
"$GUARD" android fixture.apk
bad env EXPECTED_ANDROID_SIGNER_SHA256= "$GUARD" android fixture.apk
bad env APK_SIGNATURE='Signer #1 certificate SHA-256 digest: bad' "$GUARD" android fixture.apk
bad env VERIFY_EXIT=1 "$GUARD" android fixture.apk
bad env APK_SIGNATURE="$APK_SIGNATURE"$'\n'"Signer #2 certificate SHA-256 digest: $EXPECTED_ANDROID_SIGNER_SHA256" "$GUARD" android fixture.apk
mkdir "$WORK/stubs"
cat > "$WORK/stubs/codesign" <<'STUB'
#!/bin/sh
case "$1" in
  --verify) exit "${MAC_CODE_ERROR:-0}" ;;
  -dvv)
    printf 'Authority=%s\nTeamIdentifier=%s\n' "${MAC_AUTHORITY:-Developer ID Application: Fixture}" "${MAC_SIGNER_TEAM:-ABCDE12345}"
    ;;
  *) exit 1 ;;
esac
STUB
cat > "$WORK/stubs/xcrun" <<'STUB'
#!/bin/sh
[ "$1 $2" = 'stapler validate' ] || exit 1
exit "${MAC_STAPLER_ERROR:-0}"
STUB
chmod +x "$WORK/stubs/codesign" "$WORK/stubs/xcrun"
PATH="$WORK/stubs:$PATH"
export PATH EXPECTED_MAC_TEAM_ID=ABCDE12345
"$GUARD" mac fixture.app fixture.dmg
bad env MAC_AUTHORITY='adhoc' "$GUARD" mac fixture.app fixture.dmg
bad env MAC_SIGNER_TEAM=FGHIJ67890 "$GUARD" mac fixture.app fixture.dmg
bad env MAC_STAPLER_ERROR=1 "$GUARD" mac fixture.app fixture.dmg
bad env MAC_CODE_ERROR=1 "$GUARD" mac fixture.app fixture.dmg
bad env EXPECTED_MAC_TEAM_ID= "$GUARD" mac fixture.app fixture.dmg
echo 'release guard fixtures passed'
