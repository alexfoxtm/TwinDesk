#!/bin/bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Publishes one Mac release from an archive that already exists: it never builds one, and it
# refuses an empty or unsigned file. The archive (the .dmg the Mac updater downloads, or a .zip
# holding the .app) and its SHA-256 are uploaded to an existing GitHub release, read back, and only
# then is a draft marked published. A missing archive, a bad signature, or a failed upload exits
# non-zero and leaves the release as it was: no release goes out empty.
#
# Usage: tools/build/publish-mac-release.sh <tag> <archive.dmg|archive.zip>
#   TWINDESK_RELEASE_REPO  the repository (default alexfoxtm/TwinDesk)
set -euo pipefail

usage='usage: publish-mac-release.sh <tag> <archive.dmg|archive.zip>'
die() { printf '%s\n' "publish-mac-release: $*" >&2; exit 1; }

tag=${1:-}
archive=${2:-}
[ -n "$tag" ] && [ -n "$archive" ] && [ "$#" -le 2 ] || die "$usage"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+-[1-9][0-9]{0,3}$ ]] || die "not a version/build tag: $tag"

# The archive is an input, never something this script makes. An empty file is not an archive.
[ -e "$archive" ] || die "the archive does not exist: $archive"
[ -f "$archive" ] || die "the archive is not a file: $archive"
[ -s "$archive" ] || die "the archive is empty: $archive"
case "$archive" in
  *.dmg|*.zip) ;;
  *) die "not a Mac archive (.dmg or .zip): $archive" ;;
esac

repo=${TWINDESK_RELEASE_REPO:-alexfoxtm/TwinDesk}
command -v gh >/dev/null 2>&1 || die 'gh is required'
# A signed archive only: an unsigned one would install over the app with its signature changed.
command -v codesign >/dev/null 2>&1 || die "codesign is required to verify the archive's signature"
case "$archive" in
  *.dmg)
    codesign --verify --strict "$archive" >/dev/null 2>&1 || die "the disk image is not signed, or its signature is invalid: $archive"
    ;;
  *.zip)
    sign_dir=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-publish-sign.XXXXXX")
    if ! ditto -x -k "$archive" "$sign_dir" >/dev/null 2>&1; then
      rm -rf "$sign_dir"
      die "the zip cannot be opened: $archive"
    fi
    apps=("$sign_dir"/*.app)
    if [ "${#apps[@]}" -ne 1 ] || [ ! -d "${apps[0]}" ]; then
      rm -rf "$sign_dir"
      die "the zip does not hold exactly one .app: $archive"
    fi
    if ! codesign --verify --deep --strict "${apps[0]}" >/dev/null 2>&1; then
      rm -rf "$sign_dir"
      die "the app in the zip is not signed, or its signature is invalid: $archive"
    fi
    rm -rf "$sign_dir"
    ;;
esac

# Only an existing release is published from here: creating one is the release step's own choice.
draft=$(gh release view "$tag" --repo "$repo" --json isDraft -q .isDraft) || die "the release does not exist: $tag"

work=$(mktemp -d "${TMPDIR:-/tmp}/twindesk-publish.XXXXXX")
trap 'rm -rf "$work"' EXIT
name=$(basename "$archive")
if command -v shasum >/dev/null 2>&1; then
  sum=$(shasum -a 256 "$archive" | awk '{print $1}')
else
  sum=$(sha256sum "$archive" | awk '{print $1}')
fi
[[ "$sum" =~ ^[0-9a-f]{64}$ ]] || die "could not checksum $archive"
checksum="$work/$name.sha256"
printf '%s  %s\n' "$sum" "$name" > "$checksum"

gh release upload "$tag" "$archive" "$checksum" --repo "$repo" --clobber ||
  die "the upload to $tag failed; nothing was published"

# What was uploaded is what the release now has: never mark it published on the upload's word alone.
assets=$(gh release view "$tag" --repo "$repo" --json assets -q '.assets[].name') ||
  die "the uploaded files could not be read back from $tag"
for want in "$name" "$name.sha256"; do
  grep -Fxq "$want" <<<"$assets" || die "$want is not on $tag after the upload; nothing was published"
done

if [ "$draft" = true ]; then
  gh release edit "$tag" --repo "$repo" --draft=false >/dev/null || die "the files are uploaded but $tag stayed a draft"
fi
printf 'Published %s: %s and %s\n' "$tag" "$name" "$name.sha256"
