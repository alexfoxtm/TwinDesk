#!/bin/bash
# Fixtures for release-verify.sh: synthetic IPA, app bundle and APK in a temp tree, with
# stub codesign, aapt and apksigner. No networking, build, signing, installation, tag,
# push or release. Every package is disposable and lives under $WORK.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
VERIFY="$HERE/tools/build/release-verify.sh"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-release-verify-test.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

plist() { # file version build [omit: version|build]
  file=$1
  version=$2
  build=$3
  omit=${4:-}
  {
    printf '%s\n' '<?xml version="1.0" encoding="UTF-8"?>'
    printf '%s\n' '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    printf '%s\n' '<plist version="1.0"><dict>'
    [ "$omit" = version ] || printf '<key>CFBundleShortVersionString</key><string>%s</string>\n' "$version"
    [ "$omit" = build ] || printf '<key>CFBundleVersion</key><string>%s</string>\n' "$build"
    printf '%s\n' '</dict></plist>'
  } > "$file"
}

make_ipa() { # file version build [omit]
  out=$1
  root=$(mktemp -d "$WORK/ipa.XXXXXX")
  mkdir -p "$root/Payload/TwinDesk.app"
  plist "$root/Payload/TwinDesk.app/Info.plist" "$2" "$3" "${4:-}"
  (cd "$root" && zip -qXry "$out" Payload)
}

make_app() { # dir version build
  mkdir -p "$1/Contents"
  plist "$1/Contents/Info.plist" "$2" "$3"
}

A="$WORK/artifacts"
mkdir -p "$A"
make_ipa "$A/good.ipa" 3.3.4 168
make_ipa "$A/nometa.ipa" 3.3.4 168 version
make_ipa "$A/mismatch.ipa" 3.3.5 168
make_app "$A/TwinDesk.app" 3.3.4 168
printf 'apk\n' > "$A/TwinDesk.apk"

STUBS="$WORK/stubs"
mkdir -p "$STUBS"
cat > "$STUBS/codesign" <<'STUB'
#!/bin/sh
[ "$1" = '-dvv' ] || exit 1
[ "${CODESIGN_OK:-1}" = 1 ] || exit 1
printf 'Authority=%s\nTeamIdentifier=%s\n' \
  "${CODESIGN_AUTHORITY:-Apple Development: Fixture (86RNYWFF97)}" "${CODESIGN_TEAM:-5H4D7574Z4}"
STUB
cat > "$STUBS/aapt" <<'STUB'
#!/bin/sh
[ "$1 $2" = 'dump badging' ] || exit 1
printf "package: name='io.github.alexfoxtm.twindesk.android' versionCode='%s' versionName='%s'\n" \
  "${AAPT_CODE-100168}" "${AAPT_NAME-3.3.4}"
STUB
cat > "$STUBS/apksigner" <<'STUB'
#!/bin/sh
[ "$1 $2" = 'verify --print-certs' ] || exit 1
printf 'Signer #1 certificate SHA-256 digest: %s\n' \
  "${APK_CERT:-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa}"
STUB
chmod +x "$STUBS"/*
PATH="$STUBS:$PATH"

accept() { # label command...
  label=$1
  shift
  code=0
  out=$("$@" 2>&1) || code=$?
  if [ "$code" -ne 0 ]; then
    printf '%s\n' "$out" >&2
    printf 'FAILED: expected acceptance: %s\n' "$label" >&2
    exit 1
  fi
  printf 'accepted (exit 0): %s\n' "$label"
}

refuse() { # label command...
  label=$1
  shift
  code=0
  out=$("$@" 2>&1) || code=$?
  if [ "$code" -eq 0 ]; then
    printf 'FAILED: expected refusal: %s\n' "$label" >&2
    exit 1
  fi
  printf 'refused (exit %s): %s -- %s\n' "$code" "$label" "${out#release-verify: }"
}

APPLE='apple-development:86RNYWFF97:5H4D7574Z4'
ANDROID_CERT='android-sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

accept 'consistent synthetic IPA: 3.3.4 (168), actual signer matches the claim' \
  "$VERIFY" ipa "$A/good.ipa" --version 3.3.4 --build 168 --signer "$APPLE"
refuse 'IPA without CFBundleShortVersionString' \
  "$VERIFY" ipa "$A/nometa.ipa" --version 3.3.4 --build 168
refuse 'IPA embeds 3.3.5 beside the declared 3.3.4' \
  "$VERIFY" ipa "$A/mismatch.ipa" --version 3.3.4 --build 168

accept 'consistent synthetic app: 3.3.4 (168), actual signer matches the claim' \
  "$VERIFY" app "$A/TwinDesk.app" --version 3.3.4 --build 168 --signer "$APPLE"
refuse 'app claims a signer but codesign reads none' \
  env CODESIGN_OK=0 "$VERIFY" app "$A/TwinDesk.app" --version 3.3.4 --build 168 --signer "$APPLE"
refuse 'app claims another team than the artifact carries' \
  "$VERIFY" app "$A/TwinDesk.app" --version 3.3.4 --build 168 --signer apple-development:86RNYWFF97:AAAAAAAAAA

accept 'consistent synthetic APK: 3.3.4 (100168), certificate digest matches the claim' \
  "$VERIFY" apk "$A/TwinDesk.apk" --version 3.3.4 --build 100168 --signer "$ANDROID_CERT"
refuse 'APK without versionName' \
  env AAPT_NAME= "$VERIFY" apk "$A/TwinDesk.apk" --version 3.3.4 --build 100168
refuse 'APK claims a keystore name, not an identity read from the artifact' \
  "$VERIFY" apk "$A/TwinDesk.apk" --version 3.3.4 --build 100168 --signer android-debug

# The two halves stay separate: the draft matrix gate keeps passing its own fixtures.
if bash "$HERE/tools/build/release-matrix.test.sh" > "$WORK/matrix.log" 2>&1; then
  printf 'accepted (exit 0): the draft matrix gate still passes its own fixtures\n'
else
  cat "$WORK/matrix.log" >&2
  printf 'FAILED: the draft matrix gate fixtures failed\n' >&2
  exit 1
fi

printf '%s\n' 'release verification fixtures passed'
