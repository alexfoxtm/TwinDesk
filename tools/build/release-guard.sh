#!/bin/bash
# Fail closed before signing or publishing from CI. Tag and ref are untrusted inputs.
set -euo pipefail
die() { printf '%s\n' "release-guard: $*" >&2; exit 1; }
lower() { LC_ALL=C tr '[:upper:]' '[:lower:]'; }
case "${1:-}" in
  ref)
    tag=${2:-}
    [ -n "$tag" ] || exit 0
    [ "$(printf '%s' "${GITHUB_REPOSITORY:-}" | lower)" = alexfoxtm/twindesk ] || die 'not the maintained fork'
    [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+-[1-9][0-9]{0,3}$ ]] || die 'expected version/build tag'
    head=$(git rev-parse --verify HEAD)
    target=$(git rev-parse --verify "refs/tags/$tag^{commit}") || die 'tag does not exist'
    [ "$head" = "$target" ] || die 'checked-out commit does not match tag'
    git merge-base --is-ancestor "$head" refs/remotes/origin/main || die 'commit is not in fork main'
    [ -z "$(git status --porcelain)" ] || die 'checkout is not clean'
    build=$(sh mac/scripts/fork-build.sh .)
    version=$(node -p "require('./mac/package.json').version")
    [ "$tag" = "v$version-$build" ] || die 'tag does not match source version and build'
    ;;
  android)
    apk=${2:?APK required}
    expected=${EXPECTED_ANDROID_SIGNER_SHA256:-}
    [[ "$expected" =~ ^[0-9a-fA-F]{64}$ ]] || die 'missing or invalid trusted Android signing fingerprint'
    : "${APKSIGNER:?absolute apksigner executable required}"
    actual=$("$APKSIGNER" verify --print-certs "$apk" | sed -n 's/^Signer #[0-9][0-9]* certificate SHA-256 digest: //p') || die 'APK signature verification failed'
    [ "$(printf '%s' "${actual:-}" | lower)" = "$(printf '%s' "${expected:-}" | lower)" ] || die 'APK does not have exactly the expected signer'
    ;;
  mac)
    app=${2:?APP required}
    dmg=${3:?DMG required}
    team=${EXPECTED_MAC_TEAM_ID:-}
    [[ "$team" =~ ^[A-Z0-9]{10}$ ]] || die 'missing trusted Mac signing team'
    for file in "$app" "$dmg"; do
      codesign --verify --strict "$file" || die 'signature verification failed'
      meta=$(codesign -dvv "$file" 2>&1)
      grep -q '^Authority=Developer ID Application:' <<<"$meta" || die 'not Developer ID signed'
      grep -Fxq "TeamIdentifier=$team" <<<"$meta" || die 'wrong signing team'
      xcrun stapler validate "$file" || die 'missing valid notarization ticket'
    done
    codesign --verify --deep --strict "$app" || die 'invalid nested Mac code'
    ;;
  *) die 'usage: release-guard.sh ref TAG | android APK | mac APP DMG' ;;
esac
