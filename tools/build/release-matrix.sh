#!/bin/bash
# TwinDesk release matrix: one dry run over a commit's version sources and a release record.
#
# Read-only. It reads the commit, the record and artifacts that already exist on disk.
# It writes nothing, builds nothing, signs nothing, stages nothing, tags nothing and
# pushes nothing.
#
#   tools/build/release-matrix.sh <commit> <record> [--artifacts DIR]
#
# The record (see release-matrix.record) declares the release commit and marketing version,
# the last release's build per id space, and one line per shipped artifact:
#
#   target <name> <platform> <artifact> <digest> <signer> <id-space> <native-build> [version]
#
# A field that contains a space is written in double quotes, in single quotes, or with a
# backslash before the space: "TwinDesk Fork.app", 'TwinDesk Fork.app', TwinDesk\ Fork.app.
# An unquoted # starts a comment.
#
# A regular file's <digest> is sha256:<64 hex>. A .app bundle is a directory, so its
# <digest> is cdhash:<hex>, read from `codesign -dvvv`; sha256 is refused for it.
#
# It refuses when:
#   - a shipped platform has no row, or a row names a platform this commit has no source for;
#   - a platform's user-visible version differs from the others or from the record;
#   - a native build id is not above the previous one, or duplicates another target in the
#     same id space;
#   - a row's native build id differs from what the sources compute, or its signing identity
#     is not the one its platform requires;
#   - an artifact is missing or has the wrong kind (a file where a bundle belongs, or the
#     reverse), or its digest (sha256 for a file, CDHash for a .app bundle) differs from the
#     record.
#
# Every refusal prints its own reason and exits 1.
#
# Distinct counters are valid: Apple targets use ios/ForkBuild.xcconfig's
# CURRENT_PROJECT_VERSION (168) and Android targets use 100000 + it (100168).
set -euo pipefail

die() { printf '%s\n' "release-matrix: $*" >&2; exit 1; }

APPLE_SIGNER='apple-development:86RNYWFF97:5H4D7574Z4'
ANDROID_SIGNER='android-debug'
WEB_SIGNER='none'
PLATFORMS='mac ios android android-tv web'

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
  else openssl dgst -sha256 "$1" | sed 's/.*= //'
  fi
}

# A .app bundle is a directory, so [ -f ] and sha256 do not apply. Its identity is the
# CDHash codesign reports for the main executable; a bundle that is unsigned has none.
cdhash_of() { # bundle name
  local out
  command -v codesign >/dev/null 2>&1 ||
    die "$2: codesign is not available to read a .app bundle's CDHash"
  out=$(codesign -dvvv "$1" 2>&1) ||
    die "$2: codesign cannot read the bundle: $1"
  out=$(printf '%s\n' "$out" | sed -n 's/^CDHash=//p' | head -n 1)
  [ -n "$out" ] || die "$2: codesign printed no CDHash for $1"
  printf '%s\n' "$out"
}

TAB=$(printf '\t')

# Split one record line into FIELDS. Double or single quotes group a field that contains a
# space, and a backslash escapes the next character. An unquoted # starts a comment. This
# replaces `set -- $line`, which split every space, so a path like `TwinDesk Fork.app`
# could never be one field.
parse_record_line() {
  local s=$1 c cur='' have=0 quote
  FIELDS=()
  while [ -n "$s" ]; do
    c=${s:0:1}
    if [ "$c" = ' ' ] || [ "$c" = "$TAB" ]; then
      if [ "$have" = 1 ]; then FIELDS+=("$cur"); cur=''; have=0; fi
      s=${s:1}
    elif [ "$c" = '#' ]; then
      break
    elif [ "$c" = '"' ] || [ "$c" = "'" ]; then
      quote=$c
      s=${s:1}
      case $s in
        *"$quote"*) cur=$cur${s%%"$quote"*}; s=${s#*"$quote"} ;;
        *) die "record line $lineno: unterminated $quote quote" ;;
      esac
      have=1
    elif [ "$c" = "\\" ]; then
      s=${s:1}
      [ -n "$s" ] || die "record line $lineno: trailing backslash"
      cur=$cur${s:0:1}
      s=${s:1}
      have=1
    else
      cur=$cur$c
      s=${s:1}
      have=1
    fi
  done
  if [ "$have" = 1 ]; then FIELDS+=("$cur"); fi
}

[ $# -ge 2 ] || die 'usage: release-matrix.sh <commit> <record> [--artifacts DIR]'
commit_arg=$1
record=$2
shift 2
artifacts=.
while [ $# -gt 0 ]; do
  case $1 in
    --artifacts)
      [ $# -ge 2 ] || die '--artifacts needs a directory'
      artifacts=$2
      shift 2
      ;;
    *) die "unknown option: $1" ;;
  esac
done
[ -f "$record" ] || die "no record: $record"
commit=$(git rev-parse --verify "$commit_arg^{commit}" 2>/dev/null) || die "no such commit: $commit_arg"

record_commit=''
record_version=''
prev_spaces=()
prev_ids=()
row_names=()
row_platforms=()
row_artifacts=()
row_digests=()
row_signers=()
row_spaces=()
row_natives=()
row_versions=()

lineno=0
while IFS= read -r line || [ -n "$line" ]; do
  lineno=$((lineno + 1))
  parse_record_line "$line"
  if [ ${#FIELDS[@]} -eq 0 ]; then continue; fi
  set -- "${FIELDS[@]}"
  case $1 in
    commit)
      [ $# -eq 2 ] || die "record line $lineno: commit needs one value"
      record_commit=$2
      ;;
    version)
      [ $# -eq 2 ] || die "record line $lineno: version needs one value"
      record_version=$2
      ;;
    previous)
      [ $# -eq 3 ] || die "record line $lineno: previous needs an id space and a build"
      prev_spaces+=("$2")
      prev_ids+=("$3")
      ;;
    target)
      if [ $# -lt 8 ] || [ $# -gt 9 ]; then
        die "record line $lineno: target needs 7 or 8 values after 'target'"
      fi
      row_names+=("$2")
      row_platforms+=("$3")
      row_artifacts+=("$4")
      row_digests+=("$5")
      row_signers+=("$6")
      row_spaces+=("$7")
      row_natives+=("$8")
      row_versions+=("${9:-}")
      ;;
    *) die "record line $lineno: unknown field: $1" ;;
  esac
done < "$record"

row_count=${#row_names[@]}
[ "$row_count" -gt 0 ] || die 'record has no target lines'

if [ -n "$record_commit" ]; then
  resolved=$(git rev-parse --verify "$record_commit^{commit}" 2>/dev/null) ||
    die "record commit is not in this repository: $record_commit"
  [ "$resolved" = "$commit" ] || die "record is for $resolved, not $commit"
fi

has_source() { git cat-file -e "$commit:$1" 2>/dev/null; }
source_at() { git show "$commit:$1" 2>/dev/null || die "commit $commit has no $1"; }

platform_source() {
  case $1 in
    mac) printf '%s\n' mac/package.json ;;
    ios) printf '%s\n' ios/project.yml ;;
    android) printf '%s\n' android/app/build.gradle.kts ;;
    android-tv) printf '%s\n' android-tv/app/build.gradle.kts ;;
    web) printf '%s\n' '' ;;
    *) die "unknown platform: $1" ;;
  esac
}

platform_signer() {
  case $1 in
    mac | ios) printf '%s\n' "$APPLE_SIGNER" ;;
    android | android-tv) printf '%s\n' "$ANDROID_SIGNER" ;;
    web) printf '%s\n' "$WEB_SIGNER" ;;
    *) die "unknown platform: $1" ;;
  esac
}

mac_version=''
ios_version=''
android_version=''
tv_version=''
fork_build=''
if has_source mac/package.json; then
  mac_version=$(source_at mac/package.json |
    sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)
  [ -n "$mac_version" ] || die 'mac/package.json has no version'
fi
if has_source ios/ForkBuild.xcconfig; then
  fork_build=$(source_at ios/ForkBuild.xcconfig |
    sed -n 's/^CURRENT_PROJECT_VERSION = \([1-9][0-9]\{0,3\}\)$/\1/p')
  case $fork_build in
    '' | *[!0-9]*) die 'set one positive numeric build (1-9999) in ios/ForkBuild.xcconfig' ;;
  esac
fi
if has_source ios/project.yml; then
  ios_version=$(source_at ios/project.yml |
    sed -n 's/^[[:space:]]*MARKETING_VERSION:[[:space:]]*"\{0,1\}\([^"]*\)"\{0,1\}[[:space:]]*$/\1/p' | head -n 1)
  [ -n "$ios_version" ] || die 'ios/project.yml has no MARKETING_VERSION'
fi
if has_source android/app/build.gradle.kts; then
  android_version=$(source_at android/app/build.gradle.kts |
    sed -n 's/^[[:space:]]*versionName = "\([^"]*\)".*/\1/p' | head -n 1)
  [ -n "$android_version" ] || die 'android/app/build.gradle.kts has no versionName'
fi
if has_source android-tv/app/build.gradle.kts; then
  tv_version=$(source_at android-tv/app/build.gradle.kts |
    sed -n 's/^[[:space:]]*versionName = "\([^"]*\)".*/\1/p' | head -n 1)
  [ -n "$tv_version" ] || die 'android-tv/app/build.gradle.kts has no versionName'
fi

if [ -n "$ios_version$android_version$tv_version" ] && [ -z "$fork_build" ]; then
  die 'no CURRENT_PROJECT_VERSION in ios/ForkBuild.xcconfig'
fi

platform_version() {
  case $1 in
    mac) printf '%s\n' "$mac_version" ;;
    ios) printf '%s\n' "$ios_version" ;;
    android) printf '%s\n' "$android_version" ;;
    android-tv) printf '%s\n' "$tv_version" ;;
    web) printf '%s\n' '' ;;
  esac
}

platform_native() {
  case $1 in
    mac | ios) printf '%s\n' "$fork_build" ;;
    android | android-tv) [ -n "$fork_build" ] && printf '%s\n' "$((100000 + fork_build))" ;;
    web) printf '%s\n' '' ;;
  esac
}

# The Android versionCode must be the documented formula, so a record's 100168 cannot hide
# a gradle file that moved to another offset.
for gradle in android/app/build.gradle.kts android-tv/app/build.gradle.kts; do
  has_source "$gradle" || continue
  code=$(source_at "$gradle" | sed -n 's/^[[:space:]]*versionCode = \(.*\)$/\1/p' | head -n 1)
  code=${code%%//*}
  while [ "${code% }" != "$code" ]; do code=${code% }; done
  [ "$code" = '100_000 + forkBuild' ] ||
    die "$gradle: versionCode is '$code', not '100_000 + forkBuild'"
done

# Every platform with a version source must ship, and every row must have a source.
for platform in mac ios android android-tv; do
  has_source "$(platform_source "$platform")" || continue
  found=0
  i=0
  while [ $i -lt "$row_count" ]; do
    [ "${row_platforms[$i]}" = "$platform" ] && found=1
    i=$((i + 1))
  done
  [ "$found" = 1 ] || die "missing platform in the matrix: $platform"
done

i=0
while [ $i -lt "$row_count" ]; do
  platform=${row_platforms[$i]}
  case " $PLATFORMS " in
    *" $platform "*) ;;
    *) die "unknown platform in the record: $platform" ;;
  esac
  if [ "$platform" != web ]; then
    has_source "$(platform_source "$platform")" ||
      die "${row_names[$i]}: the commit has no $platform version source"
  fi
  i=$((i + 1))
done

# One user-visible version across every shipped target.
release_version=''
for platform in mac ios android android-tv; do
  has_source "$(platform_source "$platform")" || continue
  version=$(platform_version "$platform")
  if [ -z "$release_version" ]; then
    release_version=$version
  elif [ "$version" != "$release_version" ]; then
    die "$platform version $version differs from $release_version"
  fi
done
[ -n "$release_version" ] || die 'the commit has no version source'
if [ -n "$record_version" ] && [ "$record_version" != "$release_version" ]; then
  die "record version $record_version differs from the sources' $release_version"
fi

sha256_re='^sha256:[0-9a-f]{64}$'
cdhash_re='^cdhash:([0-9a-f]{40}|[0-9a-f]{64})$'
i=0
while [ $i -lt "$row_count" ]; do
  name=${row_names[$i]}
  platform=${row_platforms[$i]}
  artifact=${row_artifacts[$i]}
  digest=${row_digests[$i]}
  signer=${row_signers[$i]}
  space=${row_spaces[$i]}
  native=${row_natives[$i]}
  version=${row_versions[$i]}

  [ -n "$artifact" ] || die "$name: no artifact path"
  expected_signer=$(platform_signer "$platform")
  [ "$signer" = "$expected_signer" ] ||
    die "$name: signing identity $signer, expected $expected_signer for $platform"
  if [ "$platform" = web ]; then
    [ "$native" = '-' ] || die "$name: web has no native build id"
    [ "$space" = '-' ] || die "$name: web has no id space"
  else
    expected_native=$(platform_native "$platform")
    [ -n "$expected_native" ] || die "$name: the commit has no build number for $platform"
    [ "$native" = "$expected_native" ] ||
      die "$name: native build $native, the sources say $expected_native"
  fi
  if [ -n "$version" ] && [ "$version" != "$release_version" ]; then
    die "$name: version $version differs from $release_version"
  fi

  file="$artifacts/$artifact"
  case $artifact in
    *.app)
      # A bundle is a directory whose identity is the CDHash codesign reports, never a sha256.
      case $digest in
        cdhash:*) ;;
        *) die "$name: a .app bundle is identified by cdhash, not: $digest" ;;
      esac
      [ "${digest##*:}" != PENDING ] || die "$name: digest is not recorded yet"
      [[ $digest =~ $cdhash_re ]] || die "$name: malformed cdhash: $digest"
      [ -e "$file" ] || die "$name: bundle missing: $file"
      [ -d "$file" ] || die "$name: bundle is not a directory: $file"
      actual=cdhash:$(cdhash_of "$file" "$name")
      [ "$actual" = "$digest" ] ||
        die "$name: CDHash mismatch for $artifact: record $digest, bundle $actual"
      ;;
    *)
      case $digest in
        sha256:*) ;;
        cdhash:*) die "$name: a regular file is identified by sha256, not cdhash" ;;
      esac
      [ "${digest##*:}" != PENDING ] || die "$name: digest is not recorded yet"
      [[ $digest =~ $sha256_re ]] || die "$name: malformed digest: $digest"
      [ -e "$file" ] || die "$name: artifact missing: $file"
      [ -f "$file" ] || die "$name: artifact is not a regular file: $file"
      actual=sha256:$(sha256_file "$file")
      [ "$actual" = "$digest" ] ||
        die "$name: digest mismatch for $artifact: record $digest, file $actual"
      ;;
  esac
  i=$((i + 1))
done

# Duplicates: two different targets may not share a build in one id space, and one target
# may not carry two builds in one id space.
j=0
while [ $j -lt "$row_count" ]; do
  k=$((j + 1))
  while [ $k -lt "$row_count" ]; do
    if [ "${row_spaces[$j]}" != '-' ] && [ "${row_spaces[$j]}" = "${row_spaces[$k]}" ]; then
      if [ "${row_natives[$j]}" = "${row_natives[$k]}" ] &&
        [ "${row_names[$j]}" != "${row_names[$k]}" ]; then
        die "duplicate build ${row_natives[$j]} in ${row_spaces[$j]}: ${row_names[$j]} and ${row_names[$k]}"
      fi
      if [ "${row_natives[$j]}" != "${row_natives[$k]}" ] &&
        [ "${row_names[$j]}" = "${row_names[$k]}" ]; then
        die "${row_names[$j]} has two build ids in ${row_spaces[$j]}"
      fi
    fi
    k=$((k + 1))
  done
  j=$((j + 1))
done

# Monotonic: every build in an id space is above the last release's build there.
p=0
while [ $p -lt ${#prev_spaces[@]} ]; do
  space=${prev_spaces[$p]}
  floor=${prev_ids[$p]}
  [[ $floor =~ ^[0-9]+$ ]] || die "previous $space build is not a number: $floor"
  i=0
  while [ $i -lt "$row_count" ]; do
    if [ "${row_spaces[$i]}" = "$space" ]; then
      [ "${row_natives[$i]}" -gt "$floor" ] ||
        die "${row_names[$i]}: build ${row_natives[$i]} is not above the previous $space build $floor"
    fi
    i=$((i + 1))
  done
  p=$((p + 1))
done

printf 'release matrix OK: %s at %s\n' "$release_version" "$commit"
i=0
while [ $i -lt "$row_count" ]; do
  printf '  %-10s %-10s build %-6s %-38s %s\n' \
    "${row_platforms[$i]}" "${row_names[$i]}" "${row_natives[$i]}" \
    "${row_signers[$i]}" "${row_digests[$i]}"
  i=$((i + 1))
done
