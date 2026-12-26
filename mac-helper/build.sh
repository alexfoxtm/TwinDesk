#!/bin/sh
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Builds mac-helper with swiftc directly (SwiftPM's manifest API is broken in the installed
# Command Line Tools). Pass x64 or arm64 to cross-build; without an argument, use the host.
# Builds both Direct and Multi-device helpers and their companion binaries in .build/release/.
set -e
cd "$(dirname "$0")"
mkdir -p .build/release
ARCH=${1:-$(uname -m)}
case "$ARCH" in
  x64|x86_64) SWIFT_ARCH=x86_64 ;;
  arm64|aarch64) SWIFT_ARCH=arm64 ;;
  *) echo "Error: unsupported macOS architecture '$ARCH' (use x64 or arm64)." >&2; exit 2 ;;
esac
TARGET="$SWIFT_ARCH-apple-macos13.0"

# Each compiler owns a different output. Keep every PID so a failed job cannot
# be masked by the last one, and drain each batch before continuing or exiting.
pids=""
start_build() {
  (
    output=".build/release/$1"
    shift
    "$@" -o "$output" && echo "built $output"
  ) &
  pids="$pids $!"
}
wait_for_builds() {
  status=0
  for pid in $pids; do
    wait "$pid" || status=$?
  done
  pids=""
  [ "$status" = 0 ] || exit "$status"
}
trap 'wait' EXIT

# Node-API is stable across Electron versions. Headers come from the installed Node toolchain;
# a build without them stays usable, with notification authorization reported as unknown.
NODE_HEADERS=${NODE_HEADERS:-$(node -p "require('path').resolve(process.execPath, '../../include/node')")}
if [ -f "$NODE_HEADERS/node_api.h" ]; then
  start_build notification-permission.node clang++ -O2 -std=c++17 -fobjc-arc -shared -undefined dynamic_lookup -target "$TARGET" \
    -I "$NODE_HEADERS" -framework Foundation -framework UserNotifications -framework CoreGraphics \
    Sources/notification-permission/main.mm
else
  rm -f .build/release/notification-permission.node
  echo "note: Node headers missing; macOS notification authorization will be unknown" >&2
fi

# The input lane (native/tdfast, docs/protocol.md). Only the two main helpers
# link it. Without cargo or when disabled, Node keeps its own lane.
TDFAST=""
if [ -z "$TWINDESK_NO_TDFAST" ] && command -v cargo >/dev/null 2>&1; then
  RUST_TARGET="$SWIFT_ARCH-apple-darwin"
  [ "$SWIFT_ARCH" = arm64 ] && RUST_TARGET=aarch64-apple-darwin
  if [ "${TWINDESK_RUST_TARGET_READY:-0}" != 1 ]; then
    rustup target add "$RUST_TARGET" >/dev/null 2>&1 || true
  fi
  MACOSX_DEPLOYMENT_TARGET=13.0 cargo build --release --manifest-path ../native/tdfast/Cargo.toml --target "$RUST_TARGET" --lib &
  pids="$pids $!"
  TDFAST="-D TDFAST -I ../native/tdfast/include -L lib -ltdfast"
else
  echo "no cargo: the helpers go without the native lane (Node's lane is used)" >&2
fi

start_build macshare-dockstub swiftc -O -swift-version 5 -target "$TARGET" -framework AppKit \
  Sources/macshare-dockstub/main.swift
# An iPhone's or iPad's screen over its cable (mac/iosusb.js), its own process, run only while shown.
start_build macshare-iosusb swiftc -O -swift-version 5 -target "$TARGET" -framework AVFoundation -framework CoreMediaIO -framework VideoToolbox -framework CoreMedia \
  Sources/macshare-iosusb/*.swift
# What plays on this Mac, any app, with its artwork (shared/web/pcmedia.js): a library run inside
# /usr/bin/perl, as macOS's MediaRemote answers only Apple's own processes.
start_build libtwindesk-nowplaying.dylib clang -O2 -fobjc-arc -dynamiclib -target "$TARGET" -framework Foundation -framework AppKit -framework ImageIO \
  Sources/twindesk-nowplaying/nowplaying.m
# The calls' sound over Bluetooth (mac/callaudio.js), its own process: only it loads IOBluetooth.
start_build macshare-calls swiftc -O -swift-version 5 -target "$TARGET" -framework IOBluetooth \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Sources/macshare-calls/Info.plist \
  Sources/macshare-calls/main.swift
# Camera › Virtual camera (mac/vcam.js): the Camera Extension and the tool that installs and feeds
# it (packed into TwinDesk.app by mac/build-app.sh when it's signed for system extensions).
start_build twindesk-camera swiftc -O -swift-version 5 -target "$TARGET" -framework CoreMediaIO -framework CoreMedia -framework CoreVideo -framework IOKit   Sources/twindesk-camera/main.swift
start_build twindesk-vcam swiftc -O -swift-version 5 -target "$TARGET" -framework CoreMediaIO -framework CoreMedia -framework CoreVideo -framework SystemExtensions -framework VideoToolbox   Sources/twindesk-vcam/main.swift
# Share menu extension (packed into TwinDesk.app/Contents/PlugIns by mac/build-app.sh).
start_build macshare-share swiftc -O -swift-version 5 -target "$TARGET" -application-extension -parse-as-library \
  -module-name MacShareShare -framework AppKit -Xlinker -e -Xlinker _NSExtensionMain \
  Sources/macshare-share/ShareViewController.swift

wait_for_builds
if [ -n "$TDFAST" ]; then
  mkdir -p lib
  cp "../native/tdfast/target/$RUST_TARGET/release/libtdfast.a" lib/libtdfast.a
  echo "the input lane: native (lib/libtdfast.a, $RUST_TARGET)"
fi

build_helper() {
  name=$1
  shift
  # shellcheck disable=SC2086
  start_build "$name" swiftc -O -swift-version 5 -target "$TARGET" "$@" $TDFAST \
    -I Sources/VirtualDisplayBridge/include -I Sources/ClipboardImageBridge/include \
    -framework CoreGraphics -framework AppKit -framework ApplicationServices -framework IOKit -framework ScreenCaptureKit -framework CoreMedia -framework NetFS -framework CoreBluetooth -framework CoreWLAN -framework CoreLocation -framework LocalAuthentication -framework CryptoKit -lsqlite3 \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Sources/macshare-helper/Info.plist \
    Sources/macshare-helper/*.swift
}
build_helper macshare-helper
# Only mac/mesh starts the multi-device variant (docs/multi-device.md).
build_helper macshare-helper-multi -D MULTI
wait_for_builds
