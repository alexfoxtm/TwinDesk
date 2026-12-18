#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
"""Pins every phones switch to the default its store accessor reads (#216).

On a fresh install the Connection page's "Connect with phones" switch showed on
while its detail said "Off: other phones don't see this one". The switch went
through bind(), whose fallback was true, while Peer.on reads
core.store.flag("peer.on", false). The first tap wrote false, so it looked like
nothing happened.

The runner reads ios/TwinDesk/UI/PeerViews.swift and ios/TwinDesk/Core/Peer.swift.
For every bind("peer.x") it resolves the value the switch shows before the flag
is ever written (the call's own default, or the helper's) and requires it to
equal the default Peer's accessor reads. It also requires the phones card's
detail to be gated on peer.on, the same value as its switch.

It is a source check: it does not build, run or show the app. Run from the
repository root:

    python3 ios/test/run-peer-on-default.py
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PEER = os.path.join(ROOT, "ios", "TwinDesk", "Core", "Peer.swift")
VIEWS = os.path.join(ROOT, "ios", "TwinDesk", "UI", "PeerViews.swift")


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def peer_defaults(source):
    """key -> default, from `var x: Bool { core.store.flag("peer.x", false) }`."""
    found = {}
    for m in re.finditer(r'var \w+: Bool \{ core\.store\.flag\("(peer\.[\w.]+)", (true|false)\) \}', source):
        found[m.group(1)] = m.group(2) == "true"
    return found


def helper_defaults(source):
    """The fallback each `func bind` uses when its call passes no default."""
    found = []
    for m in re.finditer(r"func bind\(", source):
        chunk = source[m.start():m.start() + 600]
        arg = re.search(r"_ d: Bool = (true|false)", chunk)
        if arg:
            found.append(arg.group(1) == "true")
            continue
        const = re.search(r"flag\(k, (true|false)\)", chunk)
        if const:
            found.append(const.group(1) == "true")
    return found


def main():
    peer = peer_defaults(read(PEER))
    views = read(VIEWS)

    helpers = set(helper_defaults(views))
    if len(helpers) != 1:
        sys.exit(f"PeerViews.swift has {len(helpers)} bind defaults ({helpers}), expected 1. Update this pin with the view.")
    fallback = helpers.pop()

    calls = [(m.group(1), m.group(2), m.start()) for m in re.finditer(r'bind\("(peer\.[\w.]+)"(?:, (true|false))?\)', views)]
    if not calls:
        sys.exit("PeerViews.swift has no bind(\"peer.x\") call. Update this pin with the view.")

    failures = 0

    def check(ok, what):
        nonlocal failures
        if ok:
            print(f"ok: {what}")
        else:
            failures += 1
            print(f"FAIL: {what}")

    for key, given, _ in calls:
        if key not in peer:
            check(False, f'{key} has a switch but no Peer accessor reading its store default')
            continue
        shown = fallback if given is None else given == "true"
        check(shown == peer[key], f'{key} switch defaults to {str(shown).lower()}, and Peer reads {str(peer[key]).lower()}')

    line = next((l for l in views.splitlines() if 'tr("Connect with phones")' in l), None)
    if line is None:
        check(False, 'the "Connect with phones" switch is in PeerViews.swift')
    else:
        check("detail: peer.on ?" in line, "the phones detail is gated on peer.on, the switch's value")
        check('on: bind("peer.on"' in line, "the phones switch is the peer.on bind this pin checks")

    if failures:
        print(f"{failures} peer switch default check(s) failed")
        sys.exit(1)
    print("peer-on-default: every phones switch shows its store accessor's default")


if __name__ == "__main__":
    main()
