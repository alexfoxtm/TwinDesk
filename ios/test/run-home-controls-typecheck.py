#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Typechecks the Overview's adaptive Home controls against the real SwiftUI SDK.

The Home control row fixture (shared/test/ios-home-control-row.js) is a source-text
check: it pins the ViewThatFits wrapper and the shared controlButtons group, but it
never compiles them. A stubbed ViewThatFits, HStack or Button has no generic constraint
and no availability to break, so an SDK signature change, an API newer than the iOS 16
deployment target, or a generic-inference failure still passes it. This runner reads
ios/TwinDesk/UI/HomeView.swift and extracts the same controls card and controlButtons
group, then typechecks them for the iPhoneOS SDK at arm64-apple-ios16.0 against the real
SwiftUI.

What is production: the controls and controlButtons declarations, and tr (I18n.swift).
What is a minimal stand-in: the Core object the card reads with only the Computer and
DevCtl members it uses, CardHeader, osSymbol, batteryText, and the glassCard and
secondaryButton modifiers. Offline and lightweight: -typecheck compiles, never links or
runs, so it needs no device, simulator or signing.

Run from the repository root: python3 ios/test/run-home-controls-typecheck.py
"""

import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SOURCE = os.path.join(ROOT, "ios", "TwinDesk", "UI", "HomeView.swift")
I18N = os.path.join(ROOT, "ios", "TwinDesk", "Core", "I18n.swift")

# Each anchor is the exact first line; the declaration ends at the first following line that is
# exactly four spaces and a brace.
DECLARATIONS = {
    "controls": "    private var controls: some View {",
    "controlButtons": "    @ViewBuilder private var controlButtons: some View {",
}

HARNESS = r"""import SwiftUI
import Foundation

struct Computer {
    var os = "mac"
    var name = "Computer"
}

final class DevCtl {
    struct Can: OptionSet {
        let rawValue: Int
        static let lock = Can(rawValue: 1)
        static let sleep = Can(rawValue: 2)
        static let volume = Can(rawValue: 4)
        static let dnd = Can(rawValue: 8)
    }
    var can: Can = []
    var volume: Double?
    var dnd: Bool?
    var battery: Int?
    var charging = false
    func act(_ what: String, _ extra: [String: Bool] = [:]) {}
    func setVolume(_ v: Double) {}
}

final class Core {
    var host: Computer?
    let dev = DevCtl()
}

struct CardHeader: View {
    let symbol: String
    let color: Color
    let title: String
    var body: some View { Text(title) }
}

func osSymbol(_ os: String) -> String { os }

func batteryText(_ level: Int, _ charging: Bool) -> String { "\(level)" }

struct Harness {
    let core: Core

__CONTROLS__

__CONTROL_BUTTONS__
}

extension View {
    func glassCard(_ radius: CGFloat = 26, tint: Color? = nil) -> some View { self }
    func secondaryButton() -> some View { self }
}
"""


def extract(lines, anchor):
    try:
        start = lines.index(anchor)
    except ValueError:
        sys.exit(f"A pinned declaration is gone: {anchor!r}. Update this fixture with it.")
    for end in range(start + 1, len(lines)):
        if lines[end] == "    }":
            return "\n".join(lines[start:end + 1])
    sys.exit(f"The declaration at {anchor!r} never closes at four-space indentation.")


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read().splitlines()


def main():
    view = read(SOURCE)
    parts = {name: extract(view, anchor) for name, anchor in DECLARATIONS.items()}

    harness = HARNESS
    # Camel case to the placeholder spelling in HARNESS: controlButtons -> __CONTROL_BUTTONS__.
    for name, text in parts.items():
        key = "".join("_" + c if c.isupper() else c.upper() for c in name).lstrip("_")
        harness = harness.replace("__" + key + "__", text)

    scratch = os.path.expanduser("~/orca/tmp")
    os.makedirs(scratch, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="twindesk-home-controls-typecheck.", dir=scratch) as work:
        source = os.path.join(work, "home-controls.swift")
        with open(source, "w", encoding="utf-8") as f:
            f.write(harness)
        subprocess.run(["xcrun", "--sdk", "iphoneos", "swiftc", "-typecheck", "-whole-module-optimization",
                        "-target", "arm64-apple-ios16.0", I18N, source], check=True)
    print("home-controls-typecheck: the Overview controls typecheck against the iPhoneOS SwiftUI SDK at iOS 16")


if __name__ == "__main__":
    main()
