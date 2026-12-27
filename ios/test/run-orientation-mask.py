#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
"""Pins the concrete type of the app's allowed-orientation mask.

Build 173 (1561974d) passed the mask unit test but failed the arm64 Release build at Pages.swift:

    private static var ask = OrientationAsk(mask: Device.isPad ? .all : .allButUpsideDown)

The unit test names its own mask type, so it never had to infer one from the shorthand members.
This runner reads the real ask and mask declarations out of Pages.swift and typechecks them for
the iPhoneOS SDK against the real OrientationAsk and UIKit's UIInterfaceOrientationMask. A
shorthand member that leaves the generic parameter uninferable fails here.

Run from the repository root: python3 ios/test/run-orientation-mask.py
Pass another Pages.swift (for example from an older commit) to check that commit's declaration.
"""

import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SOURCE = os.path.join(ROOT, "ios", "TwinDesk", "UI", "Pages.swift")
ORIENTATION_ASK = os.path.join(ROOT, "ios", "TwinDesk", "UI", "OrientationAsk.swift")

# The production declarations whose text is compiled. Anchors are line prefixes, not the whole
# line, so the fixture follows an edit to the expression instead of pinning its spelling.
DECLARATIONS = {
    "ask": "    private static var ask = OrientationAsk",
    "mask": "    static var mask: UIInterfaceOrientationMask { ask.mask }",
    "freeMask": "    static let freeMask: UIInterfaceOrientationMask =",
    "freeBits": "    static var freeBits: UInt {",
}

HARNESS = r"""import UIKit

enum Orientation {
__ASK__
__MASK__
__FREEMASK__
__FREEBITS__
}
"""


def extract(lines, anchor):
    for line in lines:
        if line.startswith(anchor):
            return line
    sys.exit(f"Pages.swift no longer has a line starting with {anchor!r}. Update this fixture with it.")


def main():
    source_path = sys.argv[1] if len(sys.argv) > 1 else SOURCE
    with open(source_path, encoding="utf-8") as f:
        lines = f.read().splitlines()
    parts = {name: extract(lines, anchor) for name, anchor in DECLARATIONS.items()}
    harness = (HARNESS.replace("__ASK__", parts["ask"]).replace("__MASK__", parts["mask"])
                      .replace("__FREEMASK__", parts["freeMask"]).replace("__FREEBITS__", parts["freeBits"]))
    scratch = os.path.expanduser("~/orca/tmp")
    os.makedirs(scratch, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="twindesk-orientation-mask.", dir=scratch) as work:
        source = os.path.join(work, "orientation-mask.swift")
        with open(source, "w", encoding="utf-8") as f:
            f.write(harness)
        subprocess.run(["xcrun", "--sdk", "iphoneos", "swiftc", "-typecheck", "-whole-module-optimization",
                        "-target", "arm64-apple-ios16.0", ORIENTATION_ASK, source], check=True)
    print("orientation-mask: the app's mask declaration infers UIInterfaceOrientationMask")


if __name__ == "__main__":
    main()
