#!/bin/bash
# TwinDesk release verification: read the version and the signer from the artifact itself.
#
# Read-only. It opens a package that already exists on disk, displays its metadata and
# signature, and writes only a temporary extraction directory. It builds nothing, signs
# nothing, installs nothing, stages nothing, tags nothing and publishes nothing.
#
# This is the package-verification half of the release check. tools/build/release-matrix.sh
# is a DRAFT MATRIX GATE: it checks the DECLARED signer in the record and hashes the
# SUPPLIED bytes. It never opens a package. This script opens the package and refuses when:
#   - the embedded version metadata is missing;
#   - the embedded version or build differs from the declared one;
#   - a claimed signer has no actual signer that can be read from the artifact, or the
#     actual signer differs from the claim.
#
#   tools/build/release-verify.sh ipa <TwinDesk.ipa> --version 3.3.4 --build 168 [--signer CLAIM]
#   tools/build/release-verify.sh app <TwinDesk.app> --version 3.3.4 --build 168 [--signer CLAIM]
#   tools/build/release-verify.sh apk <TwinDesk.apk> --version 3.3.4 --build 100168 [--signer CLAIM]
#
# Signer claims that can be verified from an artifact:
#   apple-development:<CERTID>:<TEAMID>  codesign display: Authority=Apple Development: ... (CERTID)
#                                        and TeamIdentifier=TEAMID
#   developer-id:<CERTID>:<TEAMID>        Authority=Developer ID Application: ... (CERTID)
#   android-sha256:<64 hex>               apksigner verify --print-certs certificate SHA-256
# Any other claim (android-debug, a keystore name) is not an identity the artifact carries,
# so it is refused rather than trusted.
set -euo pipefail

die() { printf '%s\n' "release-verify: $*" >&2; exit 1; }

kind=${1:-}
artifact=${2:-}
case $kind in
  ipa | app | apk) ;;
  *) die 'usage: release-verify.sh ipa|app|apk <artifact> --version V --build N [--signer CLAIM]' ;;
esac
[ -n "$artifact" ] || die 'usage: release-verify.sh ipa|app|apk <artifact> --version V --build N [--signer CLAIM]'
shift 2

version=''
build=''
claim=''
has_claim=0
while [ $# -gt 0 ]; do
  case $1 in
    --version)
      [ $# -ge 2 ] || die '--version needs a value'
      version=$2
      shift 2
      ;;
    --build)
      [ $# -ge 2 ] || die '--build needs a value'
      build=$2
      shift 2
      ;;
    --signer)
      [ $# -ge 2 ] || die '--signer needs a value'
      claim=$2
      has_claim=1
      shift 2
      ;;
    *) die "unknown option: $1" ;;
  esac
done
[ -n "$version" ] || die '--version is required'
[ -n "$build" ] || die '--build is required'
[ -e "$artifact" ] || die "artifact missing: $artifact"

WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-release-verify.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

plist_value() { plutil -extract "$1" raw -o - "$2" 2>/dev/null; }

embedded_version=''
embedded_build=''
sign_target=''
case $kind in
  ipa)
    appdir=$(unzip -Z1 "$artifact" 2>/dev/null |
      sed -n 's#^\(Payload/[^/]*\.app\)/.*#\1#p' | head -n 1) || true
    [ -n "$appdir" ] || die "$artifact: no Payload/*.app: missing version metadata"
    unzip -q "$artifact" -d "$WORK" "$appdir/*" || die "$artifact: could not be read"
    plist="$WORK/$appdir/Info.plist"
    [ -f "$plist" ] || die "$artifact: no Info.plist: missing version metadata"
    sign_target="$WORK/$appdir"
    ;;
  app)
    plist="$artifact/Contents/Info.plist"
    [ -f "$plist" ] || die "$artifact: no Contents/Info.plist: missing version metadata"
    sign_target=$artifact
    ;;
  apk)
    command -v aapt >/dev/null 2>&1 || die 'aapt is required to read APK metadata'
    badging=$(aapt dump badging "$artifact" 2>/dev/null) || die "$artifact: aapt could not read it"
    embedded_version=$(printf '%s\n' "$badging" |
      sed -n "s/.*versionName='\([^']*\)'.*/\1/p" | head -n 1)
    embedded_build=$(printf '%s\n' "$badging" |
      sed -n "s/.*versionCode='\([^']*\)'.*/\1/p" | head -n 1)
    sign_target=$artifact
    ;;
esac

if [ "$kind" != apk ]; then
  embedded_version=$(plist_value CFBundleShortVersionString "$plist" || true)
  embedded_build=$(plist_value CFBundleVersion "$plist" || true)
fi

[ -n "$embedded_version" ] || die "$artifact: missing version metadata"
[ -n "$embedded_build" ] || die "$artifact: missing build metadata"
[ "$embedded_version" = "$version" ] ||
  die "$artifact: embedded version $embedded_version does not match declared $version"
[ "$embedded_build" = "$build" ] ||
  die "$artifact: embedded build $embedded_build does not match declared $build"

# The ACTUAL signer, read from the artifact. Empty output means it could not be read.
actual_signer() {
  case $1 in
    ipa | app)
      command -v codesign >/dev/null 2>&1 || return 1
      meta=$(codesign -dvv "$2" 2>&1) || return 1
      authority=$(printf '%s\n' "$meta" | sed -n 's/^Authority=//p' | head -n 1)
      team=$(printf '%s\n' "$meta" | sed -n 's/^TeamIdentifier=//p' | head -n 1)
      [ -n "$authority" ] && [ -n "$team" ] && [ "$team" != 'not set' ] || return 1
      certid=$(printf '%s\n' "$authority" | sed -n 's/.*(\([A-Z0-9][A-Z0-9]*\))$/\1/p')
      [ -n "$certid" ] || return 1
      case $authority in
        'Apple Development:'*) printf 'apple-development:%s:%s\n' "$certid" "$team" ;;
        'Developer ID Application:'*) printf 'developer-id:%s:%s\n' "$certid" "$team" ;;
        *) return 1 ;;
      esac
      ;;
    apk)
      command -v apksigner >/dev/null 2>&1 || return 1
      certs=$(apksigner verify --print-certs "$2" 2>/dev/null) || return 1
      digests=$(printf '%s\n' "$certs" |
        sed -n 's/^Signer #[0-9][0-9]* certificate SHA-256 digest: //p')
      count=$(printf '%s\n' "$digests" | sed '/^$/d' | wc -l | tr -d ' ')
      [ "$count" = 1 ] || return 1
      printf 'android-sha256:%s\n' "$digests"
      ;;
  esac
}

if [ "$has_claim" = 1 ]; then
  actual=$(actual_signer "$kind" "$sign_target" 2>/dev/null) || actual=''
  [ -n "$actual" ] ||
    die "$artifact: claimed signer $claim but no actual signer could be read from the artifact"
  [ "$actual" = "$claim" ] ||
    die "$artifact: claimed signer $claim does not match actual $actual"
fi

printf 'release verify OK: %s version %s (%s)' "$artifact" "$embedded_version" "$embedded_build"
if [ "$has_claim" = 1 ]; then printf ' signer %s' "$claim"; fi
printf '\n'
