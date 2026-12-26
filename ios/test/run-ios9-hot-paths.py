#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline parity checks. Add --benchmark 5ab12cc6 for alternating thread CPU measurements."""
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


def fixture(name, revision=None):
    def read(file):
        if revision:
            path = (core / file).relative_to(root)
            return subprocess.check_output(['git', 'show', f'{revision}:{path}'], cwd=root, text=True)
        return (core / file).read_text()

    def part(source, start, stop):
        i = source.index(start)
        return source[i:source.index(stop, i)]

    drop = read('Drop.swift')
    ble = read('BleServe.swift')
    info = part(drop, '    struct FileInfo', '    final class Item')
    clean = part(drop, '    private func safeName', '    // A receipt').replace('private func', 'func')
    queue = part(ble, '    private var notes:', '\n').replace('private var', 'var')
    flush = part(ble, '    private func flush()', '        // Drained:').replace('private func', 'func')
    return f'''
final class {name} {{
{info}
{clean}
    func image(_ mime: String) -> Bool {{ FileInfo(name: "", size: 0, mime: mime).image }}
    var pm: Manager? = Manager()
    var drains = 0
{queue}
{flush}
        drains += 1
    }}
}}
'''


swift = r'''
import Foundation

final class CBCentral {}
final class CBMutableCharacteristic {}
final class Peer { var gen = 1 }
final class Manager {
    var budget = Int.max
    var sent = [Data]()
    @inline(never) func updateValue(_ d: Data, for c: CBMutableCharacteristic, onSubscribedCentrals to: [CBCentral]) -> Bool {
        guard budget > 0 else { return false }
        budget -= 1
        sent.append(d)
        return true
    }
}
''' + fixture('Current') + r'''
let current = Current()
let central = CBCentral(), characteristic = CBMutableCharacteristic()
let source = Data((0..<8229).map { UInt8(truncatingIfNeeded: $0) }).dropFirst(37)
let limit = String(repeating: "a", count: 200)
let namesToCheck = ["", ".", "..", " ...report. ", "report", "  ", "IMG 03.jpg", limit, limit + "Z",
                    "תמונה\u{200f}.png", "Report\u{202e}fdp.exe", "e\u{301}👩🏽‍💻", String(repeating: "💡", count: 201)]
    + (0...127).flatMap { value -> [String] in
        let ch = String(UnicodeScalar(value)!)
        return [ch + "x", "x" + ch, "a" + ch + "b"]
    }
for name in namesToCheck {
    let stripped = String(name.prefix(200))
        .replacingOccurrences(of: "[\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2060}-\u{2069}\u{feff}\u{061c}]", with: "", options: .regularExpression)
        .replacingOccurrences(of: "[\\\\/:*?\"<>|\\p{Cc}]", with: "_", options: .regularExpression)
        .trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "^\\.+", with: "_", options: .regularExpression)
    precondition(current.safeName(name).utf8.elementsEqual((stripped.isEmpty ? "file" : stripped).utf8))
}
for mime in ["", "image/png", "image/jpg", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/heic",
             "IMAGE/PNG", "image/tiff", "image/png\n", "image/png\r", "image/png\r\n", "image/png\u{2028}",
             "image/jpeg\u{0085}", "image/jpg\u{2029}", "image/webp\0", "image/png; charset=UTF-8", "image/🖼️"] {
    let expected = mime.range(of: "^image/(png|jpe?g|gif|webp|bmp|heic)$", options: .regularExpression) != nil
    precondition(current.image(mime) == expected)
}

// Backpressure leaves the first rejected payload queued. Only a full drain resumes reads.
let pm = current.pm!
let live = Peer()
weak var retired: Peer?
do {
    let stale = Peer()
    retired = stale
    current.notes.append((characteristic, source, central, stale, 0))
}
current.notes.append((characteristic, source.prefix(1), central, live, 1))
current.notes.append((characteristic, source.prefix(20), central, live, 1))
current.notes.append((characteristic, source.suffix(512), central, nil, 0))
pm.budget = 1
current.flush()
precondition(retired == nil && current.notes.count == 2 && current.drains == 0)
precondition(pm.sent == [source.prefix(1)] && current.notes[0].d == source.prefix(20))
current.flush()
precondition(current.notes.count == 2 && current.drains == 0)
live.gen += 1
pm.budget = Int.max
current.flush()
precondition(current.notes.isEmpty && current.drains == 1 && pm.sent == [source.prefix(1), source.suffix(512)])
pm.sent = []
for size in [0, 1, 19, 20, 21, 511, 512, 513, 8192] {
    current.notes.append((characteristic, source.prefix(size), central, live, live.gen))
}
current.flush()
precondition(current.notes.isEmpty && current.drains == 2)
precondition(pm.sent == [0, 1, 19, 20, 21, 511, 512, 513, 8192].map { source.prefix($0) })
pm.sent = []
print("PASS Drop filename bytes, preview MIME parity, BLE ordering, backpressure, expiry and drain")
'''
if base:
    swift += fixture('Old', base) + r'''
func compare<T: Equatable>(_ label: String, _ count: Int, _ before: () -> T, _ after: () -> T) {
    func run(_ body: () -> T) -> (Double, [T]) {
        let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        let result = (0..<count).map { _ in body() }
        return (Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6, result)
    }
    var a = [Double](), b = [Double]()
    for i in 0...11 {
        autoreleasepool {
            let x: (Double, [T]), y: (Double, [T])
            if i.isMultiple(of: 2) { x = run(before); y = run(after) }
            else { y = run(after); x = run(before) }
            precondition(x.1 == y.1)
            if i > 0 { a.append(x.0); b.append(y.0) }
        }
    }
    print(label, count, "passes", String(format: "median CPU ms %.3f -> %.3f", a.sorted()[5], b.sorted()[5]),
          zip(a, b).filter { $0 > $1 }.count, "wins of 11")
}
let old = Old()
let names = (0..<300).map { $0 % 5 == 0 ? "תמונה-\($0).png" : "IMG_\($0).HEIC" }
let mimes = (0..<300).map { ["image/png", "image/jpeg", "application/pdf", "text/plain"][$0 % 4] }
compare("300 attachment names", 8, { names.map(old.safeName) }, { names.map(current.safeName) })
compare("300 preview checks", 40, { mimes.map(old.image) }, { mimes.map(current.image) })
let peer = Peer()
for mtu in [20, 185, 512] {
    let burst = stride(from: 0, to: source.count, by: mtu).map {
        (characteristic, source.dropFirst($0).prefix(mtu), central, Optional(peer), 1)
    }
    // Model the manager accepting eight notifications before each ready callback.
    let wakes = (burst.count + 7) / 8
    compare("8192 bytes, fragment \(mtu), budget 8", mtu * 6, {
        old.notes.append(contentsOf: burst)
        for _ in 0..<wakes { old.pm!.budget = 8; old.flush() }
        defer { old.pm!.sent = [] }
        return old.pm!.sent
    }, {
        current.notes.append(contentsOf: burst)
        for _ in 0..<wakes { current.pm!.budget = 8; current.flush() }
        defer { current.pm!.sent = [] }
        return current.pm!.sent
    })
}
'''

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios9-', dir=scratch) as folder:
    main = Path(folder) / 'main.swift'
    exe = Path(folder) / 'ios9'
    main.write_text(swift)
    env = dict(os.environ, TMPDIR=folder)
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '5', '-warnings-as-errors',
                    '-module-cache-path', Path(folder) / 'modules', main, '-o', exe], env=env, check=True)
    subprocess.run([exe], env=env, check=True)
