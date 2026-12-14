#!/bin/bash
# Synthetic fixtures only: no real artifacts, devices, signing, installation,
# network or build route writes. codesign and apkanalyzer are stubs; the IPA is
# a real zip around an Info.plist so unzip and plutil run for real.
set -euo pipefail

CHECK="$(cd "$(dirname "$0")" && pwd)/rollback-check.sh"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-rollback-check-test.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/stubs" "$WORK/records" "$WORK/mac/TwinDesk Fork.app/Contents" \
  "$WORK/ios/TwinDesk.app" "$WORK/galaxy" "$WORK/ipasrc/Payload/TwinDesk.app"
cd "$WORK"

cat >"$WORK/stubs/codesign" <<'STUB'
#!/bin/sh
[ "$1" = -dvvv ] || exit 1
[ -f "$2/.cdhash" ] || exit 1
printf 'CDHash=%s\n' "$(cat "$2/.cdhash")"
STUB
cat >"$WORK/stubs/apkanalyzer" <<'STUB'
#!/bin/sh
[ "$1" = manifest ] || exit 1
case "$2" in
  version-code) cat "$3.version-code" ;;
  version-name) cat "$3.version-name" ;;
  *) exit 1 ;;
esac
STUB
chmod +x "$WORK/stubs/codesign" "$WORK/stubs/apkanalyzer"
PATH="$WORK/stubs:$PATH"
export PATH

plist() { # file version build
  cat >"$1" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleShortVersionString</key><string>$2</string>
  <key>CFBundleVersion</key><string>$3</string>
</dict>
</plist>
EOF
}

plist "$WORK/mac/TwinDesk Fork.app/Contents/Info.plist" 3.3.4 168
plist "$WORK/ios/TwinDesk.app/Info.plist" 3.3.4 168
printf '%s\n' cdhash-mac >"$WORK/mac/TwinDesk Fork.app/.cdhash"
printf '%s\n' cdhash-ios >"$WORK/ios/TwinDesk.app/.cdhash"

APK="$WORK/galaxy/twindesk-android-full-100168.apk"
printf 'not a real apk\n' >"$APK"
printf '100168\n' >"$APK.version-code"
printf '3.3.4\n' >"$APK.version-name"

mk_ipa() { # out build
  plist "$WORK/ipasrc/Payload/TwinDesk.app/Info.plist" 3.3.4 "$2"
  rm -f "$1"
  (cd "$WORK/ipasrc" && zip -qry "$1" Payload)
}
IPA="$WORK/TwinDesk-170.ipa"
mk_ipa "$IPA" 170
mk_ipa "$WORK/TwinDesk-169.ipa" 169

sha() { shasum -a 256 "$1" | awk '{print $1}'; }

record() { # file device kind version build hashkind hash artifact
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$2" "$3" "$4" "$5" "$6" "$7" "$8" >>"$1"
}

pass() { # record description
  local out
  out=$("$CHECK" "$1" 2>&1) || { printf 'expected OK (%s), got: %s\n' "$2" "$out" >&2; exit 1; }
  grep -q '^OK ' <<<"$out" || { printf 'expected an OK line (%s): %s\n' "$2" "$out" >&2; exit 1; }
}

refuse() { # record expected-text
  local out status=0
  out=$("$CHECK" "$1" 2>&1) || status=$?
  [ "$status" -eq 1 ] || { printf 'expected exit 1, got %s: %s\n' "$status" "$out" >&2; exit 1; }
  grep -q '^REFUSED ' <<<"$out" || { printf 'expected a REFUSED line: %s\n' "$out" >&2; exit 1; }
  grep -qF -- "$2" <<<"$out" || { printf 'expected "%s", got: %s\n' "$2" "$out" >&2; exit 1; }
}

# Mac app: CDHash.
record "$WORK/records/mac-ok" mac app 3.3.4 168 cdhash cdhash-mac "mac/TwinDesk Fork.app"
record "$WORK/records/mac-missing" mac app 3.3.4 168 cdhash cdhash-mac "mac/Gone.app"
record "$WORK/records/mac-version" mac app 3.3.4 167 cdhash cdhash-mac "mac/TwinDesk Fork.app"
record "$WORK/records/mac-hash" mac app 3.3.4 168 cdhash deadbeef "mac/TwinDesk Fork.app"
pass "$WORK/records/mac-ok" 'mac app matches'
refuse "$WORK/records/mac-missing" 'missing artifact'
refuse "$WORK/records/mac-version" 'version 3.3.4 (168), recorded 3.3.4 (167)'
refuse "$WORK/records/mac-hash" 'hash mismatch'

# Galaxy APK: versionCode/versionName and sha256.
APK_SHA=$(sha "$APK")
record "$WORK/records/apk-ok" galaxy apk 3.3.4 100168 sha256 "$APK_SHA" "galaxy/twindesk-android-full-100168.apk"
record "$WORK/records/apk-missing" galaxy apk 3.3.4 100168 sha256 "$APK_SHA" "galaxy/Gone.apk"
record "$WORK/records/apk-version" galaxy apk 3.3.4 100169 sha256 "$APK_SHA" "galaxy/twindesk-android-full-100168.apk"
record "$WORK/records/apk-hash" galaxy apk 3.3.4 100168 sha256 "$(printf '0%.0s' {1..64})" "galaxy/twindesk-android-full-100168.apk"
pass "$WORK/records/apk-ok" 'galaxy apk matches'
refuse "$WORK/records/apk-missing" 'missing artifact'
refuse "$WORK/records/apk-version" 'version 3.3.4 (100168), recorded 3.3.4 (100169)'
refuse "$WORK/records/apk-hash" 'hash mismatch'

# iOS 168 product: CDHash.
record "$WORK/records/ios-app-ok" ios app 3.3.4 168 cdhash cdhash-ios "ios/TwinDesk.app"
record "$WORK/records/ios-app-missing" ios app 3.3.4 168 cdhash cdhash-ios "ios/Gone.app"
record "$WORK/records/ios-app-version" ios app 3.3.3 168 cdhash cdhash-ios "ios/TwinDesk.app"
record "$WORK/records/ios-app-hash" ios app 3.3.4 168 cdhash deadbeef "ios/TwinDesk.app"
pass "$WORK/records/ios-app-ok" 'ios app matches'
refuse "$WORK/records/ios-app-missing" 'missing artifact'
refuse "$WORK/records/ios-app-version" 'version 3.3.4 (168), recorded 3.3.3 (168)'
refuse "$WORK/records/ios-app-hash" 'hash mismatch'

# iOS IPA: Info.plist inside the zip and sha256 of the IPA itself.
IPA_SHA=$(sha "$IPA")
record "$WORK/records/ipa-ok" ios ipa 3.3.4 170 sha256 "$IPA_SHA" "TwinDesk-170.ipa"
record "$WORK/records/ipa-missing" ios ipa 3.3.4 170 sha256 "$IPA_SHA" "TwinDesk-Gone.ipa"
record "$WORK/records/ipa-version" ios ipa 3.3.4 169 sha256 "$IPA_SHA" "TwinDesk-170.ipa"
record "$WORK/records/ipa-hash" ios ipa 3.3.4 170 sha256 "$(printf '0%.0s' {1..64})" "TwinDesk-170.ipa"
pass "$WORK/records/ipa-ok" 'ios ipa matches'
refuse "$WORK/records/ipa-missing" 'missing artifact'
refuse "$WORK/records/ipa-version" 'version 3.3.4 (170), recorded 3.3.4 (169)'
refuse "$WORK/records/ipa-hash" 'hash mismatch'

# The check must not rewrite the artifact it reads.
[ "$(sha "$IPA")" = "$IPA_SHA" ] || { echo 'IPA changed during the check' >&2; exit 1; }

echo 'rollback check fixtures passed'
