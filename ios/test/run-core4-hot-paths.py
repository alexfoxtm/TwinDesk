#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline Deck and clipboard history checks. Use --benchmark c9e3611f for paired Swift CPU timings."""
import argparse
from pathlib import Path
import re
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
core = root / 'ios/TwinDesk/Core'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--benchmark', metavar='BASE')
base = parser.parse_args().benchmark


def fixture(name, revision=None):
    def read(file):
        path = core / file
        if revision:
            return subprocess.check_output(['git', 'show', f'{revision}:{path.relative_to(root)}'],
                                           cwd=root, text=True)
        return path.read_text()

    # Use the real History with persistence disabled, and isolate the Deck availability
    # lookup from its UIKit and transport dependencies.
    history = re.sub(r'\bHistory\b', name + 'History', read('History.swift'))
    deck = read('Deck.swift')
    lookup = deck.split('    func find(', 1)[1].split('\n    }\n', 1)[1].split('\n}', 1)[0]
    return history + 'struct ' + name + r'''Deck {
    let can: Set<String>
    let caps: JSON?
    let platform: String
''' + lookup + '\n}\n'


source = r'''
import Foundation
struct Computer { let id: String; let name: String }
struct Store {
    func flag(_ key: String, _ fallback: Bool) -> Bool { false }
    func string(_ key: String, _ fallback: String) -> String { fallback }
    func setFlag(_ key: String, _ value: Bool) { fatalError() }
    func setString(_ key: String, _ value: String) { fatalError() }
}
struct Clip { func clearHistory() {} }
final class Core {
    let store = Store(), clip = Clip()
    func changed() {}
}
func tr(_ text: String) -> String { text }
''' + fixture('Current') + r'''
let entries = DeckCatalog.entries
let kinds = Set(entries.map(\.k)).union(["unknown"])
let blocked = Dictionary(entries.map { ($0.needs, false as Any) }, uniquingKeysWith: { a, _ in a })
let actions = entries.map(\.action) + [
    [:], ["k": "unknown"], ["k": "widget", "what": "future"],
    ["k": "volume", "what": 17], ["k": "keys", "what": "extra"]
]
for can in [kinds, []] {
    for caps: JSON? in [nil, blocked] {
        let deck = CurrentDeck(can: can, caps: caps, platform: "mac")
        for a in actions {
            let k = a.str("k")
            let available = DeckCatalog.entry(a).map { DeckCatalog.available($0, caps, "mac") == nil } ?? true
            let expected = k == "nav" || k == "none" || ((k == "widget" || can.contains(k)) && available)
            precondition(deck.runs(a) == expected)
        }
    }
}
let core = Core()
let sender = Computer(id: "test", name: "Computer")
let limit = String(repeating: "a", count: 20_000)
let cluster = "e\u{301}👩🏾‍💻"
let unicode = String(repeating: cluster, count: 10_000)
for s in ["", " \t\n", cluster, limit, limit + "b", unicode, unicode + "x"] {
    let h = CurrentHistory(core)
    h.addClip("in", s, source: sender)
    let rows = h.clip()
    if s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        precondition(rows.isEmpty)
    } else {
        precondition(rows.count == 1 && rows[0].text.utf8.elementsEqual(s.prefix(20_000).utf8))
        precondition(rows[0].clipCopyable == (s.count <= 20_000))
        precondition(rows[0].dir == "in" && rows[0].sourceId == sender.id && rows[0].sourceName == sender.name)
    }
}
print("PASS Deck capabilities and catalog matching, clipboard preview bytes and truncation")
'''
if base:
    source += fixture('Original', base) + r'''
func compare<T>(_ name: String, _ before: () -> T, _ after: () -> T, equal: (T, T) -> Bool) {
    func timed(_ f: () -> T) -> (Double, T) {
        let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        let result = f()
        return (Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6, result)
    }
    var old = [Double](), new = [Double]()
    for i in 0...7 {
        let a: (Double, T), b: (Double, T)
        if i.isMultiple(of: 2) { a = timed(before); b = timed(after) }
        else { b = timed(after); a = timed(before) }
        precondition(equal(a.1, b.1))
        if i != 0 { old.append(a.0); new.append(b.0) }
    }
    let x = old.sorted()[3], y = new.sorted()[3]
    print("\(name) median thread ms \(x) -> \(y) (\(x/y)x)")
}
let oldDeck = OriginalDeck(can: kinds, caps: blocked, platform: "mac")
let newDeck = CurrentDeck(can: kinds, caps: blocked, platform: "mac")
let tiles = Array(repeating: actions, count: 10).flatMap { $0 }
compare("Deck runs x\(tiles.count)", { tiles.map(oldDeck.runs) }, { tiles.map(newDeck.runs) }, equal: ==)
for (label, body) in [("ASCII", String(repeating: "Clipboard text. ", count: 960)),
                      ("Unicode", String(repeating: cluster, count: 960))] {
    let clips = (0..<128).map { "\($0)" + body }
    compare("History addClip \(label) x\(clips.count)", {
        let h = OriginalHistory(core)
        for s in clips { h.addClip("in", s, source: sender) }
        return h.clip().map(\.text)
    }, {
        let h = CurrentHistory(core)
        for s in clips { h.addClip("in", s, source: sender) }
        return h.clip().map(\.text)
    }, equal: { a, b in a.elementsEqual(b) { $0.utf8.elementsEqual($1.utf8) } })
}
'''

scratch = Path.home() / 'orca/tmp'
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-core4-', dir=scratch) as folder:
    main = Path(folder) / 'main.swift'
    exe = Path(folder) / 'core4'
    main.write_text(source)
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '5', '-warnings-as-errors',
                    core / 'Proto.swift', core / 'DeckCatalog.swift', main, '-o', exe], check=True)
    subprocess.run([exe], check=True)
