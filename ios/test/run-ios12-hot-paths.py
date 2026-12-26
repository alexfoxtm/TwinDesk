#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline hardware-key, placeholder and battery-number parity.

Add --benchmark 93b66abd for paired thread CPU. Screen.swift, I18n.swift and LaptopPower.swift
are read from this tree; the base revision is the code those three replaced.
"""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
base_default = '93b66abd'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--benchmark', nargs='?', const=base_default, metavar='BASE')
base = parser.parse_args().benchmark


def read(path, revision=None):
    if revision:
        return subprocess.check_output(['git', 'show', f'{revision}:{path}'], cwd=root, text=True)
    return (root / path).read_text()


def between(source, start, end):
    i = source.index(start)
    return source[i:source.index(end, i)]


screen = read('ios/TwinDesk/Core/Screen.swift')
old_screen = read('ios/TwinDesk/Core/Screen.swift', base_default if not base else base)
i18n = read('ios/TwinDesk/Core/I18n.swift')
old_i18n = read('ios/TwinDesk/Core/I18n.swift', base_default if not base else base)
power = read('ios/TwinDesk/Core/LaptopPower.swift')
old_power = read('ios/TwinDesk/Core/LaptopPower.swift', base_default if not base else base)

keys = between(screen, '    // Built once', '\n}\n\n// The soft keyboard')
old_keys = between(old_screen, '    static func forHID', '\n}\n\n// The soft keyboard')
whole = between(power, '    static func whole', '    static func flag')
old_whole = between(old_power, '    static func whole', '    static func flag')
words = between(i18n, 'private func placeholderWord', '// A value as text')
old_words = between(old_i18n, 'private let trVar', '// A value as text').replace('func tr(', 'func oldTr(', 1)
plain = between(i18n, 'private func plain', '// "1 file"')

swift = r'''
import Foundation

final class I18n {
    static let shared = I18n()
    // English, no catalog: the key, or the text after | when the key is marked up.
    func text(_ key: String) -> String {
        guard key.utf8.contains(UInt8(ascii: "|")), let bar = key.firstIndex(of: "|") else { return key }
        return String(key[key.index(after: bar)...])
    }
}

enum Keys {
''' + keys + '''
}
enum OldKeys {
''' + old_keys + '''
}
enum Rules {
''' + whole + '''
}
enum OldRules {
''' + old_whole + '''
}
''' + plain + '\n' + words + '\n' + old_words + r'''

let range = Int64(0)...9_007_199_254_740_991
let codes = Array(-1...255) + [0xE0, 0xE1, 0xE2, 0xE3, 0xE4, 0xE5, 0xE6, 0xE7, 0x100, Int.min, Int.max]
for u in codes { precondition(Keys.forHID(u) == OldKeys.forHID(u), "hid \(u)") }
precondition(Keys.forHID(0x04) == "KeyA" && Keys.forHID(0x1D) == "KeyZ")
precondition(Keys.forHID(0x1E) == "Digit1" && Keys.forHID(0x26) == "Digit9" && Keys.forHID(0x27) == "Digit0")
precondition(Keys.forHID(0x3A) == "F1" && Keys.forHID(0x45) == "F12")
precondition(Keys.forHID(0x32) == nil && Keys.forHID(0x46) == nil && Keys.forHID(0x48) == nil && Keys.forHID(0x53) == nil)
precondition(Keys.forHID(0xE0) == "ControlLeft" && Keys.forHID(0xE7) == "MetaRight")

let samples: [(String, [String: Any])] = [
    ("Hello {name}", ["name": "Alex"]),
    ("{a}{b}", ["a": "ש", "b": "界"]),
    ("{{name}}", ["name": "X"]),
    ("{ name}", ["name": "X"]),
    ("{name_1} {missing}", ["name_1": 3]),
    ("no braces", ["name": "X"]),
    ("{count} files", ["count": Optional<Int>.none as Any]),
    ("{count} files", ["count": Optional(2) as Any]),
    ("{device}", ["device": "iPhone"]),
    ("{na.me}", ["na": "no"]),
    ("start {a} end", ["a": "e\u{301}"]),
    ("{a}{a}", ["a": "👩🏽‍💻"]),
    ("Battery {percent}%", ["percent": 42]),
    ("{ok}", ["ok": true]),
    ("plain", [:]),
    ("{unclosed", ["unclosed": "z"]),
    ("{}", ["a": "b"]),
    ("{é}", ["é": "no"]),
    ("a{b}c{d}e", ["b": "", "d": "D"]),
    ("camera|Back", [:]),
    ("{name\u{200D}}", ["name": "X"]),
    ("{name\u{200D}}", ["name\u{200D}": "J"]),
    ("{e\u{301}}", ["e\u{301}": "Y"]),
    ("{a}\u{0301}", ["b": "X"]),
    ("{a}\u{200D}x", ["b": "X"]),
    ("{a}\u{FE0F}", ["b": "X"]),
    ("From {from} · {file}", ["from": "שלום", "file": "a\u{301}.txt"]),
]
for (s, v) in samples {
    let a = oldTr(s, v), b = tr(s, v)
    precondition(a == b && a.utf8.elementsEqual(b.utf8), "tr \(s) [\(a)] [\(b)]")
}
precondition(tr("camera|Back") == "Back")
precondition(tr("{name}", [:]) == "{name}")
precondition(tr("{{name}}", ["name": "X"]) == "{X}")
precondition(tr("{count} files", ["count": Optional<Int>.none as Any]) == " files")
var wordMismatches = 0
for value in 0...0xFFFF {
    guard let scalar = Unicode.Scalar(value), scalar != "{", scalar != "}" else { continue }
    let token = String(Character(scalar))
    let text = "{\(token)}"
    if oldTr(text, [token: "Y"]) != tr(text, [token: "Y"]) { wordMismatches += 1 }
}
precondition(wordMismatches == 0, "placeholder letters \(wordMismatches)")
for value in [0x1D400, 0x1F600, 0x20000] {
    let scalar = Unicode.Scalar(value)!
    let token = String(Character(scalar))
    let text = "x{\(token)}y"
    precondition(oldTr(text, [token: "Y"]) == tr(text, [token: "Y"]), "plane \(value)")
}

let jsonInt = (try! JSONSerialization.jsonObject(with: Data("{\"n\":20}".utf8)) as! [String: Any])["n"]!
let jsonFloat = (try! JSONSerialization.jsonObject(with: Data("{\"n\":1.5}".utf8)) as! [String: Any])["n"]!
let jsonBig = (try! JSONSerialization.jsonObject(with: Data("{\"n\":9007199254740993}".utf8)) as! [String: Any])["n"]!
let jsonTrue = (try! JSONSerialization.jsonObject(with: Data("{\"n\":true}".utf8)) as! [String: Any])["n"]!
let decimal = NSDecimalNumber(string: "20.0000000000000001")
let numbers: [Any?] = [nil, true, false, jsonTrue, jsonInt, jsonFloat, jsonBig, decimal, 0, 1, 20, 100, -1, 1.0, 1.5, 20.0,
                       NSNumber(value: Int64(9_007_199_254_740_991)), NSNumber(value: Int64(9_007_199_254_740_992)),
                       NSNumber(value: UInt64.max), "1", NSNull()]
for value in numbers {
    precondition(Rules.whole(value, range) == OldRules.whole(value, range), "whole \(String(describing: value))")
}
precondition(Rules.whole(20, range) == 20)
precondition(Rules.whole(decimal, range) == nil)
precondition(Rules.whole(true, range) == nil)
precondition(Rules.whole(1.5, range) == nil)
precondition(Rules.whole(9_007_199_254_740_991, range) == 9_007_199_254_740_991)
precondition(Rules.whole(9_007_199_254_740_992, range) == nil)
precondition(Rules.whole(jsonInt, range) == 20 && Rules.whole(jsonFloat, range) == nil && Rules.whole(jsonBig, range) == nil)
print("PASS hardware key names, placeholders and whole battery numbers")
'''

if base:
    swift += r'''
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
let hidBatch = Array(repeating: codes, count: 200).flatMap { $0 }
compare("HID codes", { hidBatch.map(OldKeys.forHID) }, { hidBatch.map(Keys.forHID) })
let texts = (0..<1500).map { i -> (String, [String: Any]) in
    if i % 5 == 0 { return ("Just now", [:]) }
    if i % 5 == 1 { return ("Nearby · last seen {ago}", ["ago": "3 min"]) }
    if i % 5 == 2 { return ("{name}’s notifications", ["name": "Mac"]) }
    if i % 5 == 3 { return ("Battery {percent}%, charging", ["percent": i % 100]) }
    return ("From {from} · {file}", ["from": "שלום", "file": "a\u{301}.txt"])
}
compare("placeholders", { texts.map { oldTr($0.0, $0.1) } }, { texts.map { tr($0.0, $0.1) } })
let ints = (0..<8000).map { $0 % 101 }
compare("whole integers", { ints.map { OldRules.whole($0, range) } }, { ints.map { Rules.whole($0, range) } })
'''

scratch = Path.home() / 'orca/tmp'
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios12-', dir=scratch) as folder:
    work = Path(folder)
    main = work / 'main.swift'
    exe = work / 'ios12'
    main.write_text(swift)
    env = dict(os.environ, TMPDIR=folder)
    subprocess.run(['xcrun', 'swiftc', '-O', '-whole-module-optimization', '-swift-version', '5',
                    '-warnings-as-errors', '-module-cache-path', str(work / 'modules'),
                    main, '-o', exe], env=env, check=True)
    subprocess.run([exe], env=env, check=True)
