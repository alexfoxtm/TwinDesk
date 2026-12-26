#!/bin/bash
# TwinDesk iOS/iPadOS unsigned IPA. A failed build leaves the previous IPA untouched.
set -euo pipefail
cd "$(dirname "$0")"
for tool in xcodegen xcodebuild zip; do command -v "$tool" >/dev/null || { echo "Install $tool" >&2; exit 1; }; done
BUILD=${BUILD_NUMBER:-$(sed -n 's/^CURRENT_PROJECT_VERSION = \([1-9][0-9]\{0,3\}\)$/\1/p' ForkBuild.xcconfig)}
[[ "$BUILD" =~ ^[1-9][0-9]{0,3}$ ]] || { echo "Invalid iOS build number" >&2; exit 1; }
[[ -z "${VERSION:-}" || "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid iOS version" >&2; exit 1; }
mkdir -p dist
# In the same filesystem as the output so the final move is atomic.
WORK=$(mktemp -d "$PWD/dist/.ios-build.XXXXXX")
cleanup() { rm -rf "$WORK"; rmdir "$LOCK" 2>/dev/null || true; }
LOCK="$PWD/dist/.ios-build.lock"
if ! mkdir "$LOCK" 2>/dev/null; then rmdir "$WORK"; echo "Another build owns $LOCK" >&2; exit 1; fi
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

../network/build.sh ios
xcodegen generate --quiet
build=(xcodebuild -project TwinDesk.xcodeproj -scheme TwinDesk -configuration Release -sdk iphoneos
  -destination 'generic/platform=iOS' -derivedDataPath "$WORK/build"
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=""
  "CURRENT_PROJECT_VERSION=$BUILD")
if [ -n "${VERSION:-}" ]; then build+=("MARKETING_VERSION=$VERSION"); fi
if command -v xcbeautify >/dev/null; then "${build[@]}" build | xcbeautify; else "${build[@]}" build; fi
APP="$WORK/build/Build/Products/Release-iphoneos/TwinDesk.app"
plist() { /usr/bin/plutil -extract "$1" raw "$2/Info.plist"; }
EXPECTED_VERSION=${VERSION:-$(plist CFBundleShortVersionString "$APP")}
[[ "$EXPECTED_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid built version" >&2; exit 1; }
check() {
  local path="$1" id="$2"
  [ "$(plist CFBundleIdentifier "$path")" = "$id" ] &&
  [ "$(plist CFBundleVersion "$path")" = "$BUILD" ] &&
  [ "$(plist CFBundleShortVersionString "$path")" = "$EXPECTED_VERSION" ] ||
    { echo "Bad build metadata in $path" >&2; return 1; }
}
check "$APP" io.github.alexfoxtm.twindesk.ios
check "$APP/PlugIns/Share.appex" io.github.alexfoxtm.twindesk.ios.share
check "$APP/PlugIns/Broadcast.appex" io.github.alexfoxtm.twindesk.ios.broadcast
mkdir "$WORK/Payload"
# Both paths are in this run's disposable derived data and staging tree.
mv "$APP" "$WORK/Payload/"
(cd "$WORK" && zip -qry TwinDesk.ipa Payload && unzip -tq TwinDesk.ipa)
mv -f "$WORK/TwinDesk.ipa" dist/TwinDesk.ipa
ls -lh dist/TwinDesk.ipa
