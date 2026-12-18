#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
"""Pins the height a card header keeps when its card has little room left (issue #207).

The runner reads ios/TwinDesk/UI/Glass.swift, extracts the production FeatureIcon and
CardHeader declarations, and compiles them on macOS against the real SwiftUI. A probe Layout
measures the header at a card's width once with no height asked for, and again with 8 pt less
height than that, the way a card's VStack measures the header beside its button and footer. A
plain Text gives way in that second pass: its detail collapses to one line with an ellipsis
though the card has room. The header must report the same height both times.

It also pins the Gamepad card's footer chain in ios/TwinDesk/UI/Pages.swift: no line limit,
and a vertical fixedSize, so the caption wraps instead of clipping.

What it cannot see: the iPad itself, glass rendering, or the other cards. Those stay in the
receipt as visual limits. Run from the repository root:

    python3 ios/test/run-card-header-wrap.py
"""

import json
import os
import re
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GLASS = os.path.join(ROOT, "ios", "TwinDesk", "UI", "Glass.swift")
PAGES = os.path.join(ROOT, "ios", "TwinDesk", "UI", "Pages.swift")

# The card's inner width: an iPad landscape page at its 1100 pt cap, two columns, card padding.
CARD_WIDTH = 474


def extract_struct(lines, name):
    """The whole top-level `struct <name>: View { ... }` declaration."""
    anchor = "struct %s: View {" % name
    try:
        start = lines.index(anchor)
    except ValueError:
        sys.exit("Glass.swift no longer declares %r. Update this pin with the view." % anchor)
    for end in range(start + 1, len(lines)):
        if lines[end] == "}":
            return "\n".join(lines[start:end + 1])
    sys.exit("%s in Glass.swift never closes at column 0." % name)


def chain_after(lines, needle):
    """The modifiers on the line that holds needle and the lines under it."""
    for i, line in enumerate(lines):
        if needle in line:
            chain = [line.split(needle, 1)[1]]
            for nxt in lines[i + 1:]:
                text = nxt.strip()
                if text.startswith("//"):
                    continue
                if not text.startswith("."):
                    break
                chain.append(text)
            return " ".join(chain)
    sys.exit("Pages.swift no longer has the line %r. Update this pin with the card." % needle)


def gamepad_detail(lines):
    """The header detail string of the Gamepad card, so the fixture uses the real sentence."""
    for line in lines:
        if "detail: tr(" in line and "Sticks and buttons mapped" in line:
            match = re.search(r'tr\("((?:[^"\\]|\\.)*)"\)', line)
            if match:
                return match.group(1)
    sys.exit("Pages.swift no longer has the Gamepad card's header detail.")


HARNESS = r"""import SwiftUI
import AppKit

__FEATURE_ICON__

__CARD_HEADER__

// Measures its one child with a chosen height proposal, at the width the card offers.
struct HeightProbe: Layout {
    let height: CGFloat?
    let record: (CGSize) -> Void
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let size = subviews[0].sizeThatFits(ProposedViewSize(width: proposal.width, height: height))
        record(size)
        return size
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: height))
    }
}

var measured = CGSize.zero

@MainActor func measure(_ header: CardHeader, width: CGFloat, height: CGFloat?) -> CGSize {
    measured = .zero
    let renderer = ImageRenderer(content: HeightProbe(height: height, record: { measured = $0 }) { header }
        .frame(width: width))
    _ = renderer.nsImage
    return measured
}

@MainActor func run() -> Bool {
    let header = CardHeader(symbol: "gamecontroller.fill", color: .orange, title: "Gamepad",
                            detail: __DETAIL__)
    let width = CGFloat(__WIDTH__)
    let ideal = measure(header, width: width, height: nil)
    let offered = ideal.height - 8
    let tight = measure(header, width: width, height: offered)
    print("CardHeader at \(Int(width)) pt: ideal \(ideal.height) pt, with \(offered) pt offered \(tight.height) pt")
    guard ideal.height > 0 else {
        print("FAIL: the header measured no height")
        return false
    }
    guard abs(tight.height - ideal.height) <= 0.5 else {
        print("FAIL: the header clipped to \(tight.height) pt when the card had \(offered) pt to give")
        return false
    }
    return true
}

if !MainActor.assumeIsolated({ run() }) { exit(1) }
print("card-header-wrap: the header keeps its full text height")
"""


def main():
    with open(GLASS, encoding="utf-8") as f:
        glass_lines = f.read().splitlines()
    with open(PAGES, encoding="utf-8") as f:
        page_lines = f.read().splitlines()

    failed = False
    footer = chain_after(page_lines, 'Text(tr("To customize the layout, use Edit in the gamepad')
    if ".lineLimit" in footer:
        failed = True
        print("FAIL: the Gamepad footer has a line limit")
    elif ".fixedSize(horizontal: false, vertical: true)" not in footer:
        failed = True
        print("FAIL: the Gamepad footer can be squeezed below its text height")
    else:
        print("ok: the Gamepad footer wraps at its full height")

    harness = (HARNESS
               .replace("__FEATURE_ICON__", extract_struct(glass_lines, "FeatureIcon"))
               .replace("__CARD_HEADER__", extract_struct(glass_lines, "CardHeader"))
               .replace("__DETAIL__", json.dumps(gamepad_detail(page_lines), ensure_ascii=False))
               .replace("__WIDTH__", repr(float(CARD_WIDTH))))

    scratch = os.path.expanduser("~/orca/tmp")
    os.makedirs(scratch, exist_ok=True)
    work = tempfile.mkdtemp(prefix="twindesk-card-header.", dir=scratch)
    source = os.path.join(work, "card-header-wrap.swift")
    binary = os.path.join(work, "card-header-wrap")
    with open(source, "w", encoding="utf-8") as f:
        f.write(harness)
    subprocess.run(["xcrun", "swiftc", "-o", binary, source], check=True)
    subprocess.run([binary], check=True)
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
