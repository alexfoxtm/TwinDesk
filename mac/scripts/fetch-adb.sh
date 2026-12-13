#!/bin/sh
# Official Google Platform-Tools 37.0.1 (Darwin). Pin both archive and executable.
set -eu
cd "$(dirname "$0")/.."
DEST=vendor/adb
version=37.0.1
zip_sha=ee39ad5967e95c2a07f04dbcbde96b1a0c916ba376096db5d2f498b7727a5d1d
adb_sha=1811e253b21b12cbfda7201ebaf86c10e7ddcb5c606a7a81f7c82b4c429c2d3b
match() { [ -f "$2" ] && printf '%s  %s\n' "$1" "$2" | shasum -a 256 -c --status; }
if [ -x "$DEST/adb" ] && match "$adb_sha" "$DEST/adb"; then exit 0; fi
mkdir -p "$DEST"
TMP=$(mktemp -d "$DEST/.fetch.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}/platform-tools"
if match "$adb_sha" "$SDK/adb" && [ -f "$SDK/NOTICE.txt" ] && [ -f "$SDK/source.properties" ]; then
  SOURCE=$SDK
else
  echo "Downloading pinned Android Platform-Tools $version"
  curl -fsSL --retry 2 --connect-timeout 15 --max-time 120 -o "$TMP/platform-tools.zip" "https://dl.google.com/android/repository/platform-tools_r$version-darwin.zip"
  match "$zip_sha" "$TMP/platform-tools.zip" || { echo 'Android platform-tools archive SHA-256 mismatch' >&2; exit 1; }
  unzip -q "$TMP/platform-tools.zip" -d "$TMP"
  SOURCE="$TMP/platform-tools"
fi
match "$adb_sha" "$SOURCE/adb" || { echo 'adb SHA-256 mismatch' >&2; exit 1; }
cp "$SOURCE/NOTICE.txt" "$SOURCE/source.properties" "$TMP/"
cp "$SOURCE/adb" "$TMP/adb"
chmod +x "$TMP/adb"
mv -f "$TMP/NOTICE.txt" "$TMP/source.properties" "$DEST/"
mv -f "$TMP/adb" "$DEST/adb"
