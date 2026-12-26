#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline soft-key and notification parity. Add --benchmark 875579a4 for paired thread CPU."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
core = root / 'ios/TwinDesk/Core'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--benchmark', metavar='BASE')
base = parser.parse_args().benchmark


def fixture(revision=None):
    def read(name):
        path = core / name
        if revision:
            return subprocess.check_output(['git', 'show', f'{revision}:{path.relative_to(root)}'],
                                           cwd=root, text=True)
        return path.read_text()

    keys = read('SoftKeys.swift')
    notifications = read('Notifs.swift').split('final class PhoneInfo:')[0].replace('import UIKit', '')
    if revision:
        # Share the event type so the benchmark compares complete event sequences.
        keys = keys.replace('enum SoftKeys {', 'enum OldKeys {')
        keys = keys[:keys.index('    enum Event:')] + '    typealias Event = SoftKeys.Event\n' + keys[keys.index('    static let maxText'):]
        notifications = notifications.replace('final class Notifs:', 'final class OldNotifs:')
    return keys + '\n' + notifications


swift = fixture() + r'''
// Record delivery and history separately. No UI, persisted state or notification permissions.
struct Fields: Equatable {
    let id, app, title, body: String
}
final class Notifier {
    static let shared = Notifier()
    var last: Fields?
    func fromComputer(id: String, app: String, title: String, body: String, computer: String) {
        last = Fields(id: id, app: app, title: title, body: body)
    }
}
struct Computer { let id, name: String }
class Feature {
    let core = Core()
    func onMessage(_ t: String, _ m: JSON) -> Bool { false }
    func onWelcome(_ host: Computer, _ m: JSON) {}
}
final class Core {
    var sync: Core { self }
    var link: Core { self }
    var history: Core { self }
    var host: Computer?
    var enabled = true
    var last: Fields?
    var posted: Double?
    func get(_ key: String, _ direction: String) -> Bool { enabled }
    func send(_ m: JSON) {}
    func changed() {}
    func addNotif(id: String, app: String, title: String, body: String, postedMillis: Double?) {
        last = Fields(id: id, app: app, title: title, body: body)
        posted = postedMillis
    }
}

let plain = Array("`1234567890-=[]\\;',./")
let shifted = Array("~!@#$%^&*()_+{}|:\"<>?")
let codes = "Backquote Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal BracketLeft BracketRight Backslash Semicolon Quote Comma Period Slash".split(separator: " ")
for byte in 0...127 {
    let ch = Character(UnicodeScalar(byte)!)
    let result = SoftKeys.events(String(ch))
    if ch.isLetter {
        precondition(result == [.key(code: "Key\(ch.uppercased())", shift: ch.isUppercase)])
    } else if let i = plain.firstIndex(of: ch) ?? shifted.firstIndex(of: ch) {
        precondition(result == [.key(code: String(codes[i]), shift: shifted[i] == ch)])
    } else if let code = [" ": "Space", "\r": "Enter", "\n": "Enter", "\t": "Tab"][String(ch)] {
        precondition(result == [.key(code: code, shift: false)])
    } else { precondition(result.isEmpty) }
}
let rtl = "שלום مرحبا K e\u{301} 👩🏽‍💻"
let boundary = String(repeating: "中", count: 62) + "🌎"
// 62 CJK characters plus one emoji are exactly 64 UTF-16 units, so the next text starts a new batch.
// Spaces stay Space keys. Kelvin compares equal to K and stays text. U+037E compares equal to ";" and
// is the semicolon key. CRLF is one control grapheme, not Enter, and is dropped.
let mixed = SoftKeys.events(boundary + rtl + "\r\n\u{37e}A")
let texts = mixed.compactMap { if case .text(let s) = $0 { return s } else { return nil } }
let keyCodes = mixed.compactMap { if case .key(let code, let shift) = $0 { return "\(code) \(shift)" } else { return nil } }
precondition(texts[0].utf8.elementsEqual(boundary.utf8))
precondition(texts.dropFirst().joined().utf8.elementsEqual("שלוםمرحبا\u{212A}e\u{301}👩🏽‍💻".utf8))
precondition(keyCodes == ["Space false", "Space false", "Space false", "Space false", "Semicolon false", "KeyA true"])
precondition(SoftKeys.events("\r\n").isEmpty && SoftKeys.events("\r") == [.key(code: "Enter", shift: false)])
precondition(SoftKeys.events("\u{212A}") == [.text("\u{212A}")] && SoftKeys.events("\u{212B}") == [.text("\u{212B}")])
precondition(SoftKeys.events("\u{037E}") == [.key(code: "Semicolon", shift: false)] && SoftKeys.events("").isEmpty)
print("PASS ASCII, canonical equivalents, controls, RTL and UTF-16 event boundaries")

let handler = Notifs()
let long = String(repeating: rtl, count: 100)
for (name, subtitle, body) in [("", "", ""), ("App", "one", ""), ("", "", rtl), (rtl, rtl, "two"), (long, long, long)] {
    let m: JSON = ["appName": name, "app": "fallback", "id": long, "title": long, "subtitle": subtitle, "body": body, "at": 123]
    let want = Fields(id: String(long.prefix(200)), app: name.isEmpty ? "fallback" : String(name.prefix(80)),
                      title: String(long.prefix(300)), body: [String(subtitle.prefix(200)), String(body.prefix(1000))]
                        .filter { !$0.isEmpty }.joined(separator: "\n"))
    precondition(handler.onMessage(Proto.T.notif, m))
    let row = handler.recent[0]
    precondition(Notifier.shared.last == want && handler.core.last == want && handler.core.posted == 123)
    precondition(row.app == want.app && row.title == want.title && row.body.utf8.elementsEqual(want.body.utf8))
}
handler.core.enabled = false
precondition(handler.onMessage(Proto.T.notif, [:]) && handler.shown == 5 && handler.recent.count == 5)
print("PASS notification fallback, grapheme limits, body joining, delivery, recent, history and opt-out")
'''

if base:
    swift += fixture(base) + r'''
func compare<T: Equatable>(_ label: String, _ before: () -> T, _ after: () -> T) {
    func timed(_ f: () -> T) -> (Double, T) {
        let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        let value = f()
        return (Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6, value)
    }
    var old = [Double](), new = [Double]()
    for i in 0...11 {
        autoreleasepool {
            let a: (Double, T), b: (Double, T)
            if i.isMultiple(of: 2) { a = timed(before); b = timed(after) }
            else { b = timed(after); a = timed(before) }
            precondition(a.1 == b.1)
            if i > 0 { old.append(a.0); new.append(b.0) }
        }
    }
    print(label, String(format: "median CPU ms %.3f -> %.3f", old.sorted()[5], new.sorted()[5]),
          zip(old, new).filter { $0 > $1 }.count, "wins of 11")
}
for (label, sample) in [("ASCII", "Hello! 2026-12-26 11:21:30 #"), ("mixed", rtl + " 日本語 #")] {
    let inputs = (0..<4000).map { sample + String($0) }
    compare("4000 \(label) inputs", { inputs.map(OldKeys.events) }, { inputs.map(SoftKeys.events) })
}
let messages: [JSON] = (0..<12000).map {
    ["id": String($0), "appName": "Messages", "title": "Hello there", "subtitle": $0 % 2 == 0 ? "User" : "",
     "body": "Hello \($0)", "at": $0]
}
func deliver(_ handler: Feature) -> [Fields] {
    messages.map {
        precondition(handler.onMessage(Proto.T.notif, $0))
        return handler.core.last!
    }
}
compare("12000 notifications", { deliver(OldNotifs()) }, { deliver(Notifs()) })
'''

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios11-', dir=scratch) as folder:
    work = Path(folder)
    main = work / 'main.swift'
    exe = work / 'ios11'
    main.write_text(swift)
    env = dict(os.environ, TMPDIR=folder)
    subprocess.run(['xcrun', 'swiftc', '-O', '-whole-module-optimization', '-swift-version', '5',
                    '-warnings-as-errors', '-module-cache-path', work / 'modules',
                    core / 'Proto.swift', main, '-o', exe], env=env, check=True)
    subprocess.run([exe], env=env, check=True)
