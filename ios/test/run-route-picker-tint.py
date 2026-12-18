#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
"""Pins the AirPlay button's color on the light card (issue #209).

The runner reads ios/TwinDesk/UI/Pages.swift, extracts the production RoutePicker
declaration, and compiles it on macOS against stubs for the UIKit pieces it draws with. The
stubbed views record the colors the real code sets. A fixed white glyph disappears on the
near-white card in light appearance, so the tint must be the app's adaptive label color, and
the active tint stays the accent.

What it cannot see: the iPad itself, glass rendering, or how AVRoutePickerView draws its glyph.
Those stay in the receipt as visual limits. Run from the repository root:

    python3 ios/test/run-route-picker-tint.py
"""

import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PAGES = os.path.join(ROOT, "ios", "TwinDesk", "UI", "Pages.swift")


def extract_struct(lines, anchor):
    """The whole top-level declaration from its anchor line to the brace that closes it."""
    try:
        start = lines.index(anchor)
    except ValueError:
        sys.exit("Pages.swift no longer declares %r. Update this pin with the view." % anchor)
    depth = 0
    for end in range(start, len(lines)):
        depth += lines[end].count("{") - lines[end].count("}")
        if end > start and depth == 0:
            return "\n".join(lines[start:end + 1])
    sys.exit("%s in Pages.swift never closes." % anchor)


HARNESS = r"""import Foundation

// The AirPlay button is UIKit's, so its view and the representable protocol are stubbed;
// the color choice under test is the real RoutePicker from Pages.swift.
struct Context {}

protocol UIViewRepresentable {
    associatedtype UIViewType
    func makeUIView(context: Context) -> UIViewType
    func updateUIView(_ uiView: UIViewType, context: Context)
}

final class AVRoutePickerView {
    var tintColor: UIColor?
    var activeTintColor: UIColor?
    var prioritizesVideoDevices = true
}

struct Color: Equatable { let name: String }

struct UIColor: Equatable {
    let name: String
    static let white = UIColor(Color(name: "white"))
    init(_ color: Color) { name = "ui(" + color.name + ")" }
}

enum TDColor {
    static let text = Color(name: "text")
    static let accent = Color(name: "accent")
}

__ROUTE_PICKER__

let picker = RoutePicker().makeUIView(context: Context())
print("AirPlay button tint: \(picker.tintColor?.name ?? "none"), active: \(picker.activeTintColor?.name ?? "none")")
var failed = false
if picker.tintColor == .white {
    print("FAIL: the AirPlay button is fixed white, invisible on the light card")
    failed = true
}
if picker.tintColor != UIColor(TDColor.text) {
    print("FAIL: the AirPlay button does not use the adaptive label color")
    failed = true
}
if picker.activeTintColor != UIColor(TDColor.accent) {
    print("FAIL: the active AirPlay button no longer uses the accent")
    failed = true
}
if picker.prioritizesVideoDevices {
    print("FAIL: the AirPlay button offers video devices on an audio control")
    failed = true
}
if failed { exit(1) }
print("route-picker-tint: the AirPlay button follows the appearance")
"""


def main():
    with open(PAGES, encoding="utf-8") as f:
        page_lines = f.read().splitlines()

    harness = HARNESS.replace("__ROUTE_PICKER__",
                              extract_struct(page_lines, "struct RoutePicker: UIViewRepresentable {"))

    scratch = os.path.expanduser("~/orca/tmp")
    os.makedirs(scratch, exist_ok=True)
    work = tempfile.mkdtemp(prefix="twindesk-route-picker.", dir=scratch)
    source = os.path.join(work, "route-picker-tint.swift")
    binary = os.path.join(work, "route-picker-tint")
    with open(source, "w", encoding="utf-8") as f:
        f.write(harness)
    subprocess.run(["xcrun", "swiftc", "-o", binary, source], check=True)
    subprocess.run([binary], check=True)


if __name__ == "__main__":
    main()
