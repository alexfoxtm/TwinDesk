#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
"""Pins the Activity switch card to one inset, the card's own (#210).

The runner reads ios/TwinDesk/UI/ActivityView.swift and extracts both Activity
switch rows: the on state in `list` and the off state. It compiles them against
recording SwiftUI stubs. `glassCard()` is the card and owns its inset; a row that
adds its own `.padding` before it sits inside the card's switches by that much.
A regression in those rows fails a scenario below.

What the stubs can see: the modifiers each row applies, in order, and whether the
row ends in the card. What they cannot: layout, rendering, a device or a
simulator. Those stay in the receipt as visual limits.

Run from the repository root: python3 ios/test/run-activity-card.py
"""

import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SOURCE = os.path.join(ROOT, "ios", "TwinDesk", "UI", "ActivityView.swift")
ANCHOR = 'Toggle(tr("Activity"), isOn: $on)'

HARNESS = r"""import SwiftUI

// One recorded inset per modifier. The card's own inset is a marker, so the check
// never has to know its value: it only asks that the row adds nothing itself.
var insets: [String] = []
let card = "card"

struct Row: View {
    var body: some View { EmptyView() }
    func font(_ font: Font) -> Row { self }
    func padding(_ value: CGFloat) -> Row { insets.append("\(value)"); return self }
    func glassCard() -> Row { insets.append(card); return self }
}

struct Toggle: View {
    var body: some View { EmptyView() }
    init(_ title: String, isOn: Binding<Bool>) {}
    // The row starts at the switch, so the first modifier must land on Row, whose
    // padding and card are recorded.
    func font(_ font: Font) -> Row { Row() }
}

func tr(_ key: String) -> String { key }

struct Harness {
    @State private var on = true
    func row0() -> Row { __ROW0__ }
    func row1() -> Row { __ROW1__ }
}

var failures = 0
func check(_ ok: Bool, _ what: String) {
    if ok { print("ok: \(what)") } else { failures += 1; print("FAIL: \(what)") }
}

let h = Harness()

// The two rows in ActivityView.swift, in file order: the off state, then the list.
insets = []; _ = h.row0()
check(insets == [card], "the off-state Activity switch card adds no inset of its own (insets: \(insets))")

insets = []; _ = h.row1()
check(insets == [card], "the Activity switch card adds no inset of its own (insets: \(insets))")

if failures > 0 { print("\(failures) activity card check(s) failed"); exit(1) }
print("activity-card: both Activity switch rows keep the card's one inset")
"""


def main():
    with open(SOURCE, encoding="utf-8") as f:
        lines = f.read().splitlines()
    rows = [line.strip() for line in lines if ANCHOR in line]
    if len(rows) != 2:
        sys.exit(f"ActivityView.swift has {len(rows)} Activity switch rows, expected 2 (the off state and the list). Update this pin with the view.")

    harness = HARNESS.replace("__ROW0__", rows[0]).replace("__ROW1__", rows[1])
    scratch = os.path.expanduser("~/orca/tmp")
    os.makedirs(scratch, exist_ok=True)
    work = tempfile.mkdtemp(prefix="twindesk-activity-card.", dir=scratch)
    source = os.path.join(work, "activity-card.swift")
    binary = os.path.join(work, "activity-card")
    with open(source, "w", encoding="utf-8") as f:
        f.write(harness)
    subprocess.run(["xcrun", "swiftc", "-o", binary, source], check=True)
    subprocess.run([binary], check=True)


if __name__ == "__main__":
    main()
