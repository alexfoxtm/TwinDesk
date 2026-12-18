#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
"""Pins the Clipboard page's two columns (issue #218).

Columns reads pageWide from the environment, and only PageScroll sets it: a wide
window gets two columns, and a narrow window or an accessibility text size stays
stacked. Clipboard wrapped its Columns in a plain ScrollView, so pageWide kept its
false default and the page stayed one column on a wide iPad. This reads the Swift
and requires Clipboard to go through PageScroll (or, if it ever sets pageWide by
hand, to use the shared 900 pt breakpoint and keep one column at accessibility
sizes), to keep its Columns with a right side, and to have no plain ScrollView.

What it cannot see: the rendered page, a real iPad, its fold, or the sizes. Run
from the repository root:

    python3 ios/test/run-clipboard-columns.py
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CLIPBOARD = os.path.join(ROOT, "ios", "TwinDesk", "UI", "ClipboardView.swift")


def code_only(text):
    """Drop comments and string literals, so a mention in prose does not pass a check."""
    text = re.sub(r"//[^\n]*", "", text)
    return re.sub(r'"(?:\\.|[^"\\])*"', '""', text)


def main():
    with open(CLIPBOARD, encoding="utf-8") as f:
        code = code_only(f.read())

    failed = False

    def check(ok, message):
        nonlocal failed
        if not ok:
            print("FAIL: " + message)
            failed = True

    page = code.find("PageScroll(")
    columns = code.find("Columns {")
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
    check("} right: {" in code, "the Clipboard page lost its right column (Recent)")
    check("ScrollView" not in code,
          "the Clipboard page wraps its content in a plain ScrollView again")

    if failed:
        sys.exit(1)
    print("clipboard-columns: the Clipboard page is measured by PageScroll")


if __name__ == "__main__":
    main()
