#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
"""Pins the Clipboard page's two columns (issue #218).

Columns reads pageWide from the environment, and only PageScroll sets it: a wide
window gets two columns, and a narrow window or an accessibility text size stays
stacked. Clipboard wrapped its Columns in a plain ScrollView once, so pageWide
kept its false default. That is fixed, but on build 206 the page still read as
one column on a 13-inch iPad (1376 pt) with the sidebar open (about 283 pt): the
page gets about 1093 pt, well over the 900 pt breakpoint, and Columns already
laid out side by side, yet the right column was empty because Recent hides with
no history, and the History card sat at the end of the left column. This reads
the Swift and requires the History card in the right column, before the
conditional Recent list, so a sidebar-open wide window shows the settings beside
the history. It also pins PageScroll's breakpoint and stacking rules in Glass.

What it cannot see: the rendered page, a real iPad, its fold, or live widths.
The 1093 pt figure was measured from the 3:05 PM ET build 206 screenshot
(2752 x 2064 px at 2x, the Send button spanning 311..825 pt of the 1376 pt
window). Issue #222: side by side, the two columns touch (the split arrangement
has no gap), so the HISTORY title and the History card's top-left corner sat on
the Send button's right end. The right column now keeps a leading gutter while
the page is wide; stacked, it stays flush. Run from the repository root:

    python3 ios/test/run-clipboard-columns.py
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CLIPBOARD = os.path.join(ROOT, "ios", "TwinDesk", "UI", "ClipboardView.swift")
GLASS = os.path.join(ROOT, "ios", "TwinDesk", "UI", "Glass.swift")


def code_only(text):
    """Drop comments and string literals, so a mention in prose does not pass a check."""
    text = re.sub(r"//[^\n]*", "", text)
    return re.sub(r'"(?:\\.|[^"\\])*"', '""', text)


def read(path):
    with open(path, encoding="utf-8") as f:
        return code_only(f.read())


def main():
    code = read(CLIPBOARD)
    glass = read(GLASS)

    failed = False

    def check(ok, message):
        nonlocal failed
        if not ok:
            print("FAIL: " + message)
            failed = True

    page = code.find("PageScroll(")
    columns = code.find("Columns {")
    right = code.find("} right: {")
    history = code.find("HistoryCard")
    recent = code.find("if !core.clip.history.isEmpty")
    manual = re.search(r"\.environment\(\\\.pageWide", code) is not None

    check(page != -1 or manual,
          "the Clipboard page never sets pageWide: a plain ScrollView leaves Columns stacked on a wide iPad")
    if page != -1:
        check(not manual, "the Clipboard page both goes through PageScroll and sets pageWide by hand")
        check(columns != -1 and page < columns, "Columns is not inside PageScroll")
    if manual:
        check("twoColumnsAt" in code,
              "a hand-set pageWide does not use the shared 900 pt breakpoint (twoColumnsAt)")
        check("isAccessibilitySize" in code,
              "a hand-set pageWide stays two columns at an accessibility text size")
    check(columns != -1, "the Clipboard page no longer declares Columns")
    check("ScrollView" not in code,
          "the Clipboard page wraps its content in a plain ScrollView again")

    # The wide page must show something on the right even with no Recent items.
    check(right != -1, "the Clipboard page lost its right column")
    check(history != -1 and right != -1 and history > right,
          "the History card is not in the right column: with an empty Recent a wide page still reads as one column")
    check(history != -1 and (recent == -1 or history < recent),
          "the History card is inside the empty-history check, so the right column vanishes with no Recent items")

    # Side by side the columns touch, so the right column needs its own gutter: without it
    # the HISTORY title and the card's corner sit on the Send button (issue #222). On one
    # column (stacked) the right side is below the settings and needs none.
    if right != -1:
        band = code[right:]
        check(re.search(r"\.padding\(\.leading,\s*wide\s*\?", band) is not None,
              "the right column has no leading gutter on a wide page, so the History card sits on the Send button")
        check(re.search(r"@Environment\(\\\.pageWide\)", code) is not None,
              "the Clipboard page does not read pageWide, so it cannot tell when the columns are side by side")

    # Glass.swift: the shared breakpoint, and stacked below it or at accessibility sizes.
    check(re.search(r"let twoColumnsAt: CGFloat = 900", glass) is not None,
          "the shared two-column breakpoint is no longer 900 pt")
    check(re.search(r"\.environment\(\\\.pageWide,\s*g\.size\.width >= columnBreakpoint\s*&&\s*!typeSize\.isAccessibilitySize\)", glass) is not None,
          "PageScroll no longer sets pageWide from the measured width at the breakpoint, false at accessibility text sizes")
    check(re.search(r"struct PageWideKey: EnvironmentKey\s*\{\s*static let defaultValue = false", glass) is not None,
          "pageWide no longer defaults to false, so a page outside PageScroll would split when narrow")

    if failed:
        sys.exit(1)
    print("clipboard-columns: a wide Clipboard page shows the settings beside its history")


if __name__ == "__main__":
    main()
