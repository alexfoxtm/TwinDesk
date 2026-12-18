#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
"""One source rule per issue of the Duo layout work (#174-#181 and #183).

Each rule forbids the old layout mechanism in the files that issue owns. Comments and string
literals are stripped before matching, so prose about a mechanism is not a finding. An allowlist
keeps the lines the epic leaves out of scope from ever being reported.

Run from the repository root:
    python3 ios/test/run-duo-layout-guard.py            # every rule
    python3 ios/test/run-duo-layout-guard.py --only 178 # one issue
Exit 0 when every selected rule has no findings.
"""

import argparse
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
APP = os.path.join(ROOT, "ios", "TwinDesk")


def src(*parts):
    return os.path.join("ios", "TwinDesk", *parts)


# issue -> [(path or directory, regex)]. A directory means every .swift/.plist file under it.
RULES = {
    174: [(src("UI", "RootView.swift"), r"userInterfaceIdiom"),
          (src("UI", "HomeView.swift"), r"userInterfaceIdiom"),
          (src("UI", "FoldPanes.swift"), r"userInterfaceIdiom")],
    175: [(APP, r"defaultTabBarPlacement")],
    176: [(src("UI", "Pages.swift"),
           r"\binterfaceOrientation\b|orientationDidChangeNotification|beginGeneratingDeviceOrientationNotifications|\bDevice\.isPad\b"),
          (src("UI", "DeckView.swift"),
           r"\binterfaceOrientation\b|orientationDidChangeNotification|beginGeneratingDeviceOrientationNotifications|\bDevice\.isPad\b"),
          (src("Core", "Notifs.swift"),
           r"\binterfaceOrientation\b|orientationDidChangeNotification|beginGeneratingDeviceOrientationNotifications|\bDevice\.isPad\b")],
    177: [(APP, r"\bUIScreen\.main\b")],
    178: [(APP, r"\bFoldNavigationPane\b")],
    179: [(src("Core", "PeerScreen.swift"), r"videoGravity = \.resizeAspect$"),
          (src("UI", "Pages.swift"), r"\bColor\.black\.ignoresSafeArea\(\)"),
          (src("UI", "PeerViews.swift"), r"\bColor\.black\.ignoresSafeArea\(\)")],
    180: [(src("UI", "Pages.swift"),
           r"width: (whole|full)\.width \+ safe\.leading \+ safe\.trailing")],
    181: [(src("UI", "MirrorGuide.swift"), r"\bDevice\.isPad\b")],
    # Sheets move off the fold on their own, so nothing in FoldPanes frames one into a hinge pane.
    183: [(src("UI", "FoldPanes.swift"), r"\bfoldFrame\b|\bhinge\.panes\b")],
}

# Out of scope for the epic, and left untouched: these lines are never asked to change. Entries
# match the stripped text, so they name code, never a string literal (which strip() blanks first).
ALLOW = {
    src("Core", "Store.swift"): ["userInterfaceIdiom"],
    src("Core", "Proto.swift"): ["isPad"],
    src("Core", "Notifs.swift"): ["d.userInterfaceIdiom == .pad"],
    src("UI", "FilesView.swift"): ["Device.isPad"],
    src("UI", "FoldPanes.swift"): ["func foldFrame"],
}


def strip(source):
    """Blank out comments and string literals, keeping every newline and line length."""
    out = []
    i, n = 0, len(source)
    state = None  # None, "line", "block", "string", "triple"
    while i < n:
        c = source[i]
        nxt = source[i + 1] if i + 1 < n else ""
        if state is None:
            if c == "/" and nxt == "/":
                state = "line"; out.append("  "); i += 2; continue
            if c == "/" and nxt == "*":
                state = "block"; out.append("  "); i += 2; continue
            if c == '"':
                if source.startswith('"""', i):
                    state = "triple"; out.append("   "); i += 3; continue
                state = "string"; out.append(" "); i += 1; continue
            out.append(c); i += 1; continue
        if state == "line":
            if c == "\n":
                state = None; out.append("\n")
            else:
                out.append(" ")
            i += 1; continue
        if state == "block":
            if c == "*" and nxt == "/":
                state = None; out.append("  "); i += 2; continue
            out.append("\n" if c == "\n" else " "); i += 1; continue
        if state == "string":
            if c == "\\":
                out.append("  "); i += 2; continue
            if c == '"':
                state = None
            out.append(" "); i += 1; continue
        # triple
        if source.startswith('"""', i):
            state = None; out.append("   "); i += 3; continue
        out.append("\n" if c == "\n" else " "); i += 1
    return "".join(out)


def files_for(entry, cache):
    path = os.path.join(ROOT, entry)
    if os.path.isfile(path):
        return [path]
    found = []
    for base, _, names in os.walk(path):
        for name in sorted(names):
            if name.endswith((".swift", ".plist")):
                found.append(os.path.join(base, name))
    cache[entry] = found
    return found


def check(issue, cache):
    findings = []
    for entry, pattern in RULES[issue]:
        rx = re.compile(pattern)
        for path in files_for(entry, cache):
            with open(path, encoding="utf-8", errors="replace") as f:
                lines = strip(f.read()).splitlines()
            rel = os.path.relpath(path, ROOT)
            for number, line in enumerate(lines, 1):
                if not rx.search(line):
                    continue
                if any(allow in line for allow in ALLOW.get(rel, [])):
                    continue
                findings.append((rel, number, pattern))
    return findings


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", type=int, choices=sorted(RULES))
    args = parser.parse_args()
    issues = [args.only] if args.only else sorted(RULES)
    cache = {}
    failed = 0
    for issue in issues:
        findings = check(issue, cache)
        if findings:
            failed += 1
            print(f"{issue}: FAIL")
            for rel, number, pattern in findings:
                print(f"  {rel}:{number}: {pattern}")
        else:
            print(f"{issue}: pass")
    if failed:
        sys.exit(f"duo-layout-guard: {failed} of {len(issues)} rules failed")
    print(f"duo-layout-guard: {len(issues)} rules passed")


if __name__ == "__main__":
    main()
