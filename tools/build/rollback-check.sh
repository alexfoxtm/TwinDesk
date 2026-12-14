#!/bin/bash
# Check kept rollback artifacts against a rollout record before a release.
#
# Usage: rollback-check.sh RECORD [ROOT]
#
# RECORD has one tab-separated line per artifact; blank lines and lines
# starting with '#' are ignored:
#
#   device  kind  version  build  hash-kind  hash  artifact
#
#   device     free label: mac, galaxy, ios, ...
#   kind       app (a .app bundle), apk or ipa
#   version    CFBundleShortVersionString, or versionName for an APK
#   build      CFBundleVersion, or versionCode for an APK
#   hash-kind  cdhash (app) or sha256 (apk, ipa)
#   hash       recorded CDHash or sha256, case-insensitive
#   artifact   path, relative to ROOT (ROOT defaults to the current directory)
#
# Every line is answered on its own line: OK, or REFUSED with the reason
# (missing artifact, invalid signature seal, wrong version/build, unreadable
# metadata, hash mismatch). An app bundle must pass codesign --verify before
# its CDHash is read, and a CDHash is only read from a codesign display that
# exited 0. Display text is not identity: the bundle and team are verified
# independently for a real release.
# Exit 0 when every line matches, 1 when any line is refused, 2 on usage or
# record errors.
#
# Read-only: it never installs, signs, copies or edits an artifact; the IPA's
# Info.plist is read through a temporary directory that is removed on exit.
# The APK version needs apkanalyzer from the Android SDK; set APKANALYZER to
# its path when it is not on PATH or under ${ANDROID_HOME:-$HOME/Library/Android/sdk}.

set -uo pipefail

usage() {
  printf 'usage: %s RECORD [ROOT]\n' "${0##*/}" >&2
  exit 2
}

[ "$#" -ge 1 ] && [ "$#" -le 2 ] || usage
record=$1
root=${2:-.}

[ -f "$record" ] || { printf 'rollback-check: record not found: %s\n' "$record" >&2; exit 2; }
[ -d "$root" ] || { printf 'rollback-check: root not found: %s\n' "$root" >&2; exit 2; }

tmp=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-rollback-check.XXXXXX") || exit 2
trap 'rm -rf "$tmp"' EXIT

lower() { LC_ALL=C tr '[:upper:]' '[:lower:]'; }

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

apkanalyzer_bin() {
  if [ -n "${APKANALYZER:-}" ]; then printf '%s\n' "$APKANALYZER"; return 0; fi
  if command -v apkanalyzer >/dev/null 2>&1; then command -v apkanalyzer; return 0; fi
  local sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}
  local candidate="$sdk/cmdline-tools/latest/bin/apkanalyzer"
  [ -x "$candidate" ] && { printf '%s\n' "$candidate"; return 0; }
  return 1
}

plist_value() { plutil -extract "$2" raw "$1" 2>/dev/null; }

checked=0
refused=0
line_no=0
while IFS= read -r line || [ -n "$line" ]; do
  line_no=$((line_no + 1))
  line=${line%$'\r'}
  case "$line" in '' | '#'*) continue ;; esac
  IFS=$'\t' read -r device kind version build hash_kind hash artifact extra <<<"$line"
  checked=$((checked + 1))

  if [ -z "$device" ] || [ -z "$kind" ] || [ -z "$version" ] || [ -z "$build" ] ||
     [ -z "$hash_kind" ] || [ -z "$hash" ] || [ -z "$artifact" ] || [ -n "${extra:-}" ]; then
    printf 'REFUSED line %d: expected 7 tab-separated fields\n' "$line_no"
    refused=$((refused + 1))
    continue
  fi

  label="$device $kind"
  refuse() {
    printf 'REFUSED %s: %s\n' "$label" "$1"
    refused=$((refused + 1))
  }

  case "$kind:$hash_kind" in
    app:cdhash | apk:sha256 | ipa:sha256) ;;
    *)
      refuse "hash kind $hash_kind does not belong to a $kind"
      continue
      ;;
  esac

  if [ "${artifact#/}" != "$artifact" ]; then
    path=$artifact
  elif [ "$root" = "." ] || [ "$root" = "./" ]; then
    path=$artifact
  else
    path=${root%/}/$artifact
  fi

  case "$kind" in
    app)
      [ -d "$path" ] || { refuse "missing artifact $path"; continue; }
      # codesign -dvvv only prints the recorded CDHash; it does not check that
      # the bundle still matches its signature. Verify the seal first, or a
      # copy with one appended byte would pass with the original CDHash.
      if ! verify_out=$(codesign --verify --deep --strict "$path" 2>&1); then
        reason=${verify_out%%$'\n'*}
        refuse "signature seal invalid${reason:+: $reason}"
        continue
      fi
      ;;
    *)
      { [ -f "$path" ] && [ -s "$path" ]; } || { refuse "missing artifact $path"; continue; }
      ;;
  esac

  actual_version=
  actual_build=
  case "$kind" in
    app)
      plist=$path/Contents/Info.plist
      [ -f "$plist" ] || plist=$path/Info.plist
      [ -f "$plist" ] || { refuse "no Info.plist in $path"; continue; }
      actual_version=$(plist_value "$plist" CFBundleShortVersionString) ||
        { refuse "no CFBundleShortVersionString in $plist"; continue; }
      actual_build=$(plist_value "$plist" CFBundleVersion) ||
        { refuse "no CFBundleVersion in $plist"; continue; }
      ;;
    ipa)
      entries=$(unzip -Z1 "$path" 2>/dev/null | grep -E '^Payload/[^/]+\.app/Info\.plist$' || true)
      count=$(printf '%s\n' "$entries" | grep -c . || true)
      [ "$count" -eq 1 ] || { refuse "expected one Payload/*.app/Info.plist in the IPA, found $count"; continue; }
      plist=$tmp/ipa-Info.plist
      unzip -p "$path" "$entries" >"$plist" 2>/dev/null ||
        { refuse "cannot read $entries from the IPA"; continue; }
      actual_version=$(plist_value "$plist" CFBundleShortVersionString) ||
        { refuse "no CFBundleShortVersionString in the IPA"; continue; }
      actual_build=$(plist_value "$plist" CFBundleVersion) ||
        { refuse "no CFBundleVersion in the IPA"; continue; }
      ;;
    apk)
      analyzer=$(apkanalyzer_bin) ||
        { refuse "no apkanalyzer to read the APK version (set APKANALYZER)"; continue; }
      actual_build=$("$analyzer" manifest version-code "$path" 2>/dev/null) ||
        { refuse "apkanalyzer cannot read versionCode"; continue; }
      actual_version=$("$analyzer" manifest version-name "$path" 2>/dev/null) ||
        { refuse "apkanalyzer cannot read versionName"; continue; }
      ;;
  esac

  if [ "$actual_version" != "$version" ] || [ "$actual_build" != "$build" ]; then
    refuse "version $actual_version ($actual_build), recorded $version ($build)"
    continue
  fi

  case "$hash_kind" in
    cdhash)
      # -dvvv prints the recorded CDHash even when codesign fails, and with
      # buffered output the CDHash can arrive on stdout while the error goes
      # to stderr. Read the exit status first and refuse on it; the printed
      # text alone is not evidence that the bundle is the recorded one.
      display_out=$(codesign -dvvv "$path" 2>"$tmp/codesign-display.err")
      display_status=$?
      display_err=$(cat "$tmp/codesign-display.err" 2>/dev/null || true)
      if [ "$display_status" -ne 0 ]; then
        reason=${display_err%%$'\n'*}
        [ -n "$reason" ] || reason=${display_out%%$'\n'*}
        refuse "codesign --display exited $display_status${reason:+: $reason}"
        continue
      fi
      actual_hash=$(printf '%s\n%s\n' "$display_out" "$display_err" | sed -n 's/^CDHash=//p')
      [ -n "$actual_hash" ] || { refuse "no CDHash from codesign"; continue; }
      ;;
    sha256)
      actual_hash=$(sha256 "$path") || { refuse "cannot hash $path"; continue; }
      ;;
  esac

  if [ "$(printf '%s' "$actual_hash" | lower)" != "$(printf '%s' "$hash" | lower)" ]; then
    refuse "hash mismatch: recorded $hash, actual $actual_hash"
    continue
  fi

  printf 'OK %s: %s (%s) %s %s\n' "$label" "$actual_version" "$actual_build" "$hash_kind" "$actual_hash"
done <"$record"

if [ "$checked" -eq 0 ]; then
  printf 'rollback-check: no artifacts in %s\n' "$record" >&2
  exit 2
fi
if [ "$refused" -ne 0 ]; then
  printf 'rollback-check: %d of %d refused\n' "$refused" "$checked" >&2
  exit 1
fi
printf 'rollback-check: %d of %d ok\n' "$checked" "$checked" >&2
