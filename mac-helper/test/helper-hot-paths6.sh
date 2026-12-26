#!/bin/sh
# TwinDesk — GPL-3.0, see LICENSE.
# Synthetic window lists and Now Playing JSON. No WindowServer, SkyLight or MediaRemote reads.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .build
tmp=$(mktemp -d .build/helper-hot-paths6.XXXXXX)
trap 'rm -rf "$tmp"' EXIT

{
cat <<'SWIFT'
import Cocoa

var windows: CFArray?
func fixtureWindows(_ options: CGWindowListOption, _ id: CGWindowID) -> CFArray? { windows }
enum Screens {
  static func activeDisplays() -> [CGRect] { [CGRect(x: -120, y: 0, width: 120, height: 80)] }
}
let front: (bundleIdentifier: String, processIdentifier: Int32)? = ("test.app", 7)
var reads = [UInt32]()
enum Fixture {
  static let api: (() -> Int32, Int)? = ({ 1 }, 0)
  static let windowSpaces: ((Int32, Int32, CFArray) -> Unmanaged<CFArray>?)? = { _, mask, ids in
    precondition(mask == 7)
    let id = (ids as! [NSNumber])[0].uint32Value
    reads.append(id)
    return .passRetained([id, id, 99] as CFArray)
  }
SWIFT
sed -n '/^  private static func compute(/,/^  }/p' Sources/macshare-helper/FullscreenGuard.swift |
  sed 's/private static/static/; s/NSWorkspace.shared.frontmostApplication/front/; s/CGWindowListCopyWindowInfo/fixtureWindows/'
sed -n '/^  private static func onScreenWindowSpaces(/,/^  }/p' Sources/macshare-helper/Spaces.swift |
  sed 's/private static/static/; s/CGWindowListCopyWindowInfo/fixtureWindows/'
cat <<'SWIFT'
}
func row(_ id: Int, _ pid: Int, _ layer: Int, _ width: Double) -> NSDictionary {
  [kCGWindowNumber: id, kCGWindowOwnerPID: pid, kCGWindowLayer: layer,
   kCGWindowBounds: ["X": -120, "Y": 0, "Width": width, "Height": 80]]
}
let other = row(1, 8, 0, 120), overlay = row(2, 7, 1, 120)
let small = row(3, 7, 0, 119.5), full = row(4, 7, 0, 120)
windows = [other, overlay, small] as CFArray
precondition(!Fixture.compute())
windows = [other, overlay, small, full] as CFArray
precondition(Fixture.compute())
precondition(Fixture.onScreenWindowSpaces() == [[1, 99], [3, 99], [4, 99]])
precondition(reads == [1, 3, 4])
reads.removeAll()
// Even a bad row after a match invalidates the entire snapshot before any space lookup.
for bad in [NSNull(), [1: "non-string key"] as NSDictionary] as [Any] {
  windows = [full, bad] as CFArray
  precondition(!Fixture.compute() && Fixture.onScreenWindowSpaces() == nil && reads.isEmpty)
}
SWIFT
} > "$tmp/main.swift"
swiftc -O -swift-version 5 -warnings-as-errors "$tmp/main.swift" -o "$tmp/windows"
"$tmp/windows"

{
echo '#import <Foundation/Foundation.h>'
sed -n '/^static void emitLine(/,/^}/p' Sources/twindesk-nowplaying/nowplaying.m
cat <<'OBJC'
int main(void) {
    @autoreleasepool {
        NSString *art = [[NSMutableData dataWithLength:30721] base64EncodedStringWithOptions:0];
        for (NSDictionary *line in @[@{}, @{@"title": @"🎵\n\"\0音楽"}, @{@"art": art}]) {
            NSData *json = [NSJSONSerialization dataWithJSONObject:line options:0 error:nil];
            NSString *text = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
            fprintf(stderr, "%s\n", text.UTF8String);
            emitLine(line);
        }
    }
}
OBJC
} > "$tmp/lines.m"
clang -O2 -Werror -fobjc-arc -fsanitize=address -framework Foundation "$tmp/lines.m" -o "$tmp/lines"
"$tmp/lines" > "$tmp/actual" 2> "$tmp/expected" || { cat "$tmp/expected" >&2; exit 1; }
cmp "$tmp/expected" "$tmp/actual"
echo "helper fullscreen, window spaces and Now Playing bytes: ok"
