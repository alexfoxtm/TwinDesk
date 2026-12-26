#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline PeerServer wire parity. Add --benchmark ebbf26f6 to compare thread CPU."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
path = 'ios/TwinDesk/Core/PeerServer.swift'
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--benchmark', metavar='BASE')
base = parser.parse_args().benchmark


def fixture(name, source):
    # Stop at the first body read, after the real chunk parser has validated the length.
    start = '        private static func chunkLength('
    if start not in source:
        start = '        private func chunkSize('
    chunks = source[source.index(start):source.index('        static let reasons')]
    ws = source[source.index('    final class Ws {'):source.index('    private func websocket(')]
    return 'final class ' + name + r''' {
    let conn = Conn()
    var left: Int64 = 0
    var done = false
    func next(_ cb: @escaping (Data?, Bool) -> Void) { cb(Data(), false) }
    func length(_ line: String?) -> Int64? {
        conn.line = line
        left = 0
        done = false
        var result: Int64?
        var called = false
        chunkSize { data, error in
            precondition(!called)
            called = true
            if !error {
                precondition(self.done == (data == nil) && self.done == (self.left == 0))
                result = self.left
            }
        }
        precondition(called)
        return result
    }
''' + chunks + ws + '}\n'


swift = r'''
import Foundation

// Run queued work inline. Supply a trailer and a blank line after a zero chunk.
struct Queue {
    func async(_ f: () -> Void) { f() }
    func asyncAfter(deadline: DispatchTime, execute f: () -> Void) { f() }
}
final class Conn {
    let q = Queue(), address = ""
    var line: String?
    var output = Data()
    func through(_ delimiter: Data, _ got: (String?) -> Void) {
        let s = line
        line = s == "X: 1" ? "" : "X: 1"
        got(s)
    }
    func write(_ data: Data) { output = data }
    func close() {}
}
''' + fixture('Current', (root / path).read_text()) + r'''
let current = Current()
func reference(_ s: String) -> Int64? {
    guard let size = s.split(separator: ";", omittingEmptySubsequences: false).first,
          let n = Int64(size.trimmingCharacters(in: .whitespaces), radix: 16), n >= 0 else { return nil }
    return n
}
precondition(current.length(nil) == nil)
for line in ["", "0", "00;end", "1", "aB", "  ff\t;ext=1;more", "0;\u{200f}x", " 1\u{a0}",
             "+f", "-0", "-1", ";f", "1\0", "1g", "0x1", "١", "7fffffffffffffff", "8000000000000000",
             String(repeating: "0", count: 16383) + "1", String(repeating: "F", count: 16384)] {
    precondition(current.length(line) == reference(line))
}
func expected(_ op: UInt8, _ data: Data) -> Data {
    var h = Data([0x80 | op])
    let n = data.count
    if n < 126 { h.append(UInt8(n)) }
    else {
        h.append(n < 65536 ? 126 : 127)
        for i in (0..<(n < 65536 ? 2 : 8)).reversed() { h.append(UInt8(truncatingIfNeeded: n >> (8 * i))) }
    }
    return h + data
}
let conn = Conn(), ws = Current.Ws(conn)
let bytes = Data((0..<(1048576 + 37)).map { UInt8(truncatingIfNeeded: $0) }).dropFirst(37)
precondition(bytes.startIndex == 37)
for n in [0, 1, 12, 125, 126, 127, 255, 256, 65535, 65536, 65537, 1048576] {
    let part = bytes.prefix(n)
    ws.frame(0xA, part)
    precondition(conn.output == expected(0xA, part))
    let text = String(repeating: "a", count: n)
    ws.send(text)
    precondition(conn.output == expected(1, Data(text.utf8)))
}
for text in ["\u{200f}שלום 👩🏽‍💻 e\u{301}\0", String(repeating: "é", count: 63), String(repeating: "🌎", count: 16384)] {
    ws.send(text)
    precondition(conn.output == expected(1, Data(text.utf8)))
}
ws.close()
ws.send("late")
precondition(conn.output == Data([0x88, 0]))
print("PASS HTTP chunk lengths, extensions, trailers and errors, WebSocket UTF-8, slices, length boundaries and close")
'''
if base:
    old = subprocess.check_output(['git', 'show', f'{base}:{path}'], cwd=root, text=True)
    swift += fixture('Old', old) + r'''
func compare<T: Equatable>(_ label: String, _ before: () -> T, _ after: () -> T) {
    func time(_ f: () -> T) -> (Double, T) {
        let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        let result = f()
        return (Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6, result)
    }
    var a = [Double](), b = [Double]()
    for i in 0...11 {
        autoreleasepool {
            let x: (Double, T), y: (Double, T)
            if i.isMultiple(of: 2) { x = time(before); y = time(after) }
            else { y = time(after); x = time(before) }
            precondition(x.1 == y.1)
            if i > 0 { a.append(x.0); b.append(y.0) }
        }
    }
    print(label, String(format: "median CPU ms %.3f -> %.3f", a.sorted()[5], b.sorted()[5]),
          zip(a, b).filter { $0 > $1 }.count, "wins of 11")
}
let old = Old()
let lines = (0..<30000).map { String(12 + ($0 * 991) % 131072, radix: 16) }
compare("30000 screen chunk headers", { lines.map(old.length) }, { lines.map(current.length) })
let first = Old.Ws(Conn()), second = Current.Ws(Conn())
for (n, count) in [(128, 20000), (65536, 256)] {
    let messages = (0..<count).map { String(repeating: "a", count: n - 8) + String(format: "%08d", $0) }
    compare("\(count) text frames of \(n) bytes",
            { messages.map { first.send($0); return first.conn.output } },
            { messages.map { second.send($0); return second.conn.output } })
}
'''

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios10-', dir=scratch) as folder:
    main = Path(folder) / 'main.swift'
    exe = Path(folder) / 'ios10'
    main.write_text(swift)
    env = dict(os.environ, TMPDIR=folder)
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '5', '-warnings-as-errors',
                    '-module-cache-path', Path(folder) / 'modules', main, '-o', exe], env=env, check=True)
    subprocess.run([exe], env=env, check=True)
