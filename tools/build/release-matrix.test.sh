#!/bin/bash
# Fixtures for release-matrix.sh: a disposable Git tree, tiny artifacts and synthetic records.
# No networking, build, signing, installation, tag, push or release.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
VALIDATOR="$HERE/tools/build/release-matrix.sh"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-release-matrix.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
  else openssl dgst -sha256 "$1" | sed 's/.*= //'
  fi
}

REPO="$WORK/repo"
mkdir -p "$REPO"
cd "$REPO"
git init -q
git config user.name fixture
git config user.email fixture@example.invalid

write_sources() { # version build [ios-version] [android-name] [tv-name]
  v=$1
  b=$2
  ios_v=${3:-$1}
  android_v=${4:-$1}
  tv_v=${5:-$1}
  mkdir -p mac ios android/app android-tv/app
  printf '{\n  "name": "fixture",\n  "version": "%s"\n}\n' "$v" > mac/package.json
  printf 'CURRENT_PROJECT_VERSION = %s\n' "$b" > ios/ForkBuild.xcconfig
  printf 'settings:\n  base:\n    MARKETING_VERSION: "%s"\n' "$ios_v" > ios/project.yml
  printf 'android {\n  defaultConfig {\n    versionCode = 100_000 + forkBuild\n    versionName = "%s"\n  }\n}\n' \
    "$android_v" > android/app/build.gradle.kts
  printf 'android {\n  defaultConfig {\n    versionCode = 100_000 + forkBuild // above the last TV code\n    versionName = "%s"\n  }\n}\n' \
    "$tv_v" > android-tv/app/build.gradle.kts
}
commit_all() {
  git add -A
  git commit -qm "$1"
  git rev-parse HEAD
}

write_sources 3.3.4 168
BASE=$(commit_all base)
git reset --hard -q "$BASE"
write_sources 3.3.4 168 3.3.5
MISMATCH=$(commit_all mismatch)
git reset --hard -q "$BASE"
write_sources 3.3.4 169
BUMP=$(commit_all bump)
git reset --hard -q "$BASE"

A="$WORK/artifacts"
mkdir -p "$A/mac/dist" "$A/ios/dist" "$A/android/dist" "$A/web"
printf 'mac arm64\n' > "$A/mac/dist/TwinDesk-3.3.4-arm64.dmg"
printf 'mac x64\n' > "$A/mac/dist/TwinDesk-3.3.4-x64.dmg"
printf 'ipa\n' > "$A/ios/dist/TwinDesk.ipa"
printf 'apk\n' > "$A/android/dist/TwinDesk-3.3.4.apk"
printf 'full apk\n' > "$A/android/dist/TwinDesk-3.3.4-full.apk"
printf 'tv apk\n' > "$A/android/dist/TwinDesk-TV-3.3.4.apk"
printf '<!doctype html>\n' > "$A/web/index.html"

APPLE='apple-development:86RNYWFF97:5H4D7574Z4'
ANDROID='android-debug'
d() { printf 'sha256:%s' "$(sha256_file "$A/$1")"; }

write_record() { # file commit build
  out=$1
  c=$2
  b=$3
  prev=$((b - 1))
  {
    printf '# synthetic release record\n'
    printf 'commit %s\n' "$c"
    printf 'version 3.3.4\n'
    printf 'previous apple-mac %s\n' "$prev"
    printf 'previous apple-ios %s\n' "$prev"
    printf 'previous android-phone %s\n' "$((100000 + prev))"
    printf 'previous android-tv %s\n' "$((100000 + prev))"
    printf 'target mac mac mac/dist/TwinDesk-3.3.4-arm64.dmg %s %s apple-mac %s\n' \
      "$(d mac/dist/TwinDesk-3.3.4-arm64.dmg)" "$APPLE" "$b"
    printf 'target mac mac mac/dist/TwinDesk-3.3.4-x64.dmg %s %s apple-mac %s\n' \
      "$(d mac/dist/TwinDesk-3.3.4-x64.dmg)" "$APPLE" "$b"
    printf 'target ios ios ios/dist/TwinDesk.ipa %s %s apple-ios %s\n' \
      "$(d ios/dist/TwinDesk.ipa)" "$APPLE" "$b"
    printf 'target android android android/dist/TwinDesk-3.3.4.apk %s %s io.github.alexfoxtm.twindesk.android %s\n' \
      "$(d android/dist/TwinDesk-3.3.4.apk)" "$ANDROID" "$((100000 + b))"
    printf 'target android android android/dist/TwinDesk-3.3.4-full.apk %s %s io.github.alexfoxtm.twindesk.android %s\n' \
      "$(d android/dist/TwinDesk-3.3.4-full.apk)" "$ANDROID" "$((100000 + b))"
    printf 'target android-tv android-tv android/dist/TwinDesk-TV-3.3.4.apk %s %s com.twindesk.tv %s\n' \
      "$(d android/dist/TwinDesk-TV-3.3.4.apk)" "$ANDROID" "$((100000 + b))"
    printf 'target web web web/index.html %s none - -\n' "$(d web/index.html)"
  } > "$out"
}

accept() { # label commit record
  label=$1
  code=0
  out=$("$VALIDATOR" "$2" "$3" --artifacts "$A" 2>&1) || code=$?
  if [ "$code" -ne 0 ]; then
    printf '%s\n' "$out" >&2
    printf 'FAILED: expected acceptance: %s\n' "$label" >&2
    exit 1
  fi
  printf 'accepted (exit 0): %s\n' "$label"
}
refuse() { # label commit record
  label=$1
  code=0
  out=$("$VALIDATOR" "$2" "$3" --artifacts "$A" 2>&1) || code=$?
  if [ "$code" -eq 0 ]; then
    printf 'FAILED: expected refusal: %s\n' "$label" >&2
    exit 1
  fi
  printf 'refused (exit %s): %s -- %s\n' "$code" "$label" "${out#release-matrix: }"
}

write_record "$WORK/good.record" "$BASE" 168
accept 'valid matrix; distinct Apple 168 and Android 100168 counters; web included' "$BASE" "$WORK/good.record"

grep -v '^target android-tv ' "$WORK/good.record" > "$WORK/missing.record"
refuse 'shipped platform android-tv missing from the matrix' "$BASE" "$WORK/missing.record"

write_record "$WORK/mismatch.record" "$MISMATCH" 168
refuse 'iPhone user-visible version differs from the Mac' "$MISMATCH" "$WORK/mismatch.record"

write_record "$WORK/bumped.record" "$BUMP" 169
accept 'distinct valid counters accepted: iOS 169 and Android 100169' "$BUMP" "$WORK/bumped.record"

sed 's/^\(target android-tv .*\)com\.twindesk\.tv 100168$/\1io.github.alexfoxtm.twindesk.android 100168/' \
  "$WORK/good.record" > "$WORK/duplicate.record"
grep -q '^target android-tv .* io.github.alexfoxtm.twindesk.android 100168$' "$WORK/duplicate.record"
refuse 'duplicate build in one id space: TV shares the phone app id' "$BASE" "$WORK/duplicate.record"

sed 's/^\(target ios ios ios\/dist\/TwinDesk.ipa \)sha256:[0-9a-f]*/\1sha256:0000000000000000000000000000000000000000000000000000000000000000/' \
  "$WORK/good.record" > "$WORK/digest.record"
grep -q '^target ios ios ios/dist/TwinDesk.ipa sha256:0000' "$WORK/digest.record"
refuse 'artifact digest differs from the record' "$BASE" "$WORK/digest.record"

sed "s/^\(target android-tv android-tv .*\)android-debug/\1$APPLE/" \
  "$WORK/good.record" > "$WORK/signer.record"
grep -q '^target android-tv .*apple-development:86RNYWFF97' "$WORK/signer.record"
refuse 'Android TV signed as Apple' "$BASE" "$WORK/signer.record"

sed 's/^previous apple-ios 167$/previous apple-ios 168/' \
  "$WORK/good.record" > "$WORK/nonmonotonic.record"
grep -q '^previous apple-ios 168$' "$WORK/nonmonotonic.record"
refuse 'iOS build is not above the previous release' "$BASE" "$WORK/nonmonotonic.record"

# A field with a space, written in double quotes and then with backslash escapes.
SPACE_DMG='mac/dist/TwinDesk 3.3.4 arm64.dmg'
printf 'mac arm64 with a space\n' > "$A/$SPACE_DMG"
sed "s|^target mac mac mac/dist/TwinDesk-3.3.4-arm64.dmg .*|target mac mac \"$SPACE_DMG\" $(d "$SPACE_DMG") $APPLE apple-mac 168|" \
  "$WORK/good.record" > "$WORK/space.record"
grep -q '^target mac mac "mac/dist/TwinDesk 3.3.4 arm64.dmg" ' "$WORK/space.record"
accept 'artifact path with a space, written in double quotes' "$BASE" "$WORK/space.record"

sed 's|"mac/dist/TwinDesk 3.3.4 arm64.dmg"|mac/dist/TwinDesk\\ 3.3.4\\ arm64.dmg|' \
  "$WORK/space.record" > "$WORK/escaped.record"
grep -q '^target mac mac mac/dist/TwinDesk\\ 3.3.4\\ arm64.dmg ' "$WORK/escaped.record"
accept 'artifact path with a space, escaped by backslashes' "$BASE" "$WORK/escaped.record"

# A .app bundle is a directory: verified by CDHash through codesign, never by sha256.
FAKE_CDHASH='c0b70d54c485f87eb3307af60f0cdf6e629ce868'
export FAKE_CDHASH
BUNDLE='ios/dist/TwinDesk Fork.app'
mkdir -p "$A/$BUNDLE/Contents/MacOS"
printf 'bundle binary\n' > "$A/$BUNDLE/Contents/MacOS/TwinDesk"
mkdir -p "$WORK/bin"
cat > "$WORK/bin/codesign" <<'STUB'
#!/bin/bash
# Fixture stand-in for codesign: one fixed CDHash, and a failure for Broken.app.
case "$*" in
  *Broken.app*) printf 'code object is not signed at all\n' >&2; exit 1 ;;
esac
printf 'CDHash=%s\n' "$FAKE_CDHASH" >&2
exit 0
STUB
chmod +x "$WORK/bin/codesign"
export PATH="$WORK/bin:$PATH"

sed "s|^target ios ios ios/dist/TwinDesk.ipa .*|target ios ios \"$BUNDLE\" cdhash:$FAKE_CDHASH $APPLE apple-ios 168|" \
  "$WORK/good.record" > "$WORK/bundle.record"
grep -q '^target ios ios "ios/dist/TwinDesk Fork.app" cdhash:' "$WORK/bundle.record"
accept '.app bundle verified by CDHash via codesign; path with a space' "$BASE" "$WORK/bundle.record"

sed 's|cdhash:c0b70d54|cdhash:00000000|' "$WORK/bundle.record" > "$WORK/badcdhash.record"
refuse 'bundle CDHash differs from the record' "$BASE" "$WORK/badcdhash.record"

sed "s|cdhash:$FAKE_CDHASH|$(d ios/dist/TwinDesk.ipa)|" \
  "$WORK/bundle.record" > "$WORK/bundlesha.record"
refuse 'a .app bundle is refused a sha256 identity' "$BASE" "$WORK/bundlesha.record"

mkdir -p "$A/ios/dist/Broken.app"
sed "s|\"$BUNDLE\"|ios/dist/Broken.app|" "$WORK/bundle.record" > "$WORK/broken.record"
refuse 'codesign cannot read an unsigned bundle' "$BASE" "$WORK/broken.record"

sed "s|\"$BUNDLE\"|ios/dist/TwinDesk.ipa|" "$WORK/bundle.record" > "$WORK/cdhashfile.record"
refuse 'a regular file is refused a CDHash identity' "$BASE" "$WORK/cdhashfile.record"

sed "s|\"$BUNDLE\"|ios/dist/Ghost.app|" "$WORK/bundle.record" > "$WORK/ghost.record"
refuse 'a .app bundle that does not exist' "$BASE" "$WORK/ghost.record"

printf 'commit %s\nversion 3.3.4\ntarget mac mac "unterminated\n' "$BASE" > "$WORK/quote.record"
refuse 'an unterminated quote in the record' "$BASE" "$WORK/quote.record"

printf '%s\n' 'release matrix fixtures passed'
