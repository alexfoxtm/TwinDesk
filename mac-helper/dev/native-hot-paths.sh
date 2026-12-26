#!/bin/sh
# TwinDesk — GPL-3.0, see LICENSE.
# Offline PCM and BLE regression tests. Pass --bench [revision] to time the tree or an older commit.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d "${TMPDIR:-/tmp}/native-hot-paths.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
source_file() {
  if [ -n "${revision:-}" ]; then
    git show "$revision:mac-helper/Sources/macshare-helper/$1.swift"
  else
    cat "Sources/macshare-helper/$1.swift"
  fi
}
revision=${2:-}
# Omit the unused SCStream parameter so no capture session is needed.
source_file Audio | sed 's/func stream(_ stream: SCStream, didOutputSampleBuffer/func receive(didOutputSampleBuffer/' > "$tmp/Audio.swift"
# Use the real queue and pump, with a deterministic stand-in for the radio.
source_file Ble | sed -n '/^  private var out =/p; /^  private func enqueue/,/^  }/p; /^  private func pump(/,/^  }/p' > "$tmp/queue"
sed "/^  \/\/ Insert BLE queue/r $tmp/queue" dev/native-hot-paths.swift > "$tmp/main.swift"
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos13.0" "$tmp/Audio.swift" "$tmp/main.swift" -o "$tmp/test"
"$tmp/test" "${1:-}" 3>/dev/null
