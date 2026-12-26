#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline Swift parity checks. Add --benchmark af98473eb34f for paired measurements."""
import argparse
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
        path = core / file
        if revision:
            return subprocess.check_output(['git', 'show', revision + ':' + str(path.relative_to(root))],
                                           cwd=root, text=True)
        return path.read_text()

    def part(source, first, last):
        start = source.index(first)
        return source[start:source.index(last, start)]

    def between(source, first, last):
        return part(source, first, last)[len(first):]

    remote = read('Remote.swift')
    mic = read('Mic.swift')
    roster = read('Computers.swift')
    mapping = between(remote, 'func opts() -> JSON {', '        return msg("opts"')
    sample = between(remote, 'let want: [String: Bool] = [', '        let rx = Double(g.rightThumbstick')
    transitions = sample.split('        ]\n', 1)[1]
    valid = between(roster, 'guard let id = member["id"] as? String, ', ',\n                  ids.insert')
    # Supply controller samples and PCM directly, bypassing hardware. Observe the packet's
    # storage at the base64 call, while both the packet and pending buffer are alive.
    flush = part(mic, '    private func flush()', '    // A call').replace(
        '.base64EncodedString()', '.encoded(from: pending, offset: i * Self.packet, copies: &copies)')
    return f'''
final class {name} {{
    let core = Sink()
    var held = Set<String>()
    var controller: Int? = 1
    {part(remote, 'func padKey(', '    func setPad(')}
    {part(remote, 'private func overrides()', '    func layout()')}
    {part(remote, 'static var controls:', '    static var keys:')}
    func pads() -> JSON {{
        {mapping}
        return pads
    }}
    func change(_ want: [String: Bool]) {{
        {transitions}
    }}
    {part(remote, 'private func press(', '    // The right stick').replace('private func releaseHeld', 'func releaseHeld')}
    static func valid(_ id: String) -> Bool {{
        {valid}
    }}
    var copies = 0
    {part(mic, 'private var pending', '    override init').replace('private var pending', 'var pending')}
    {flush.replace('private func flush', 'func flush')}
}}
'''


swift = r'''
import Foundation
func tr(_ key: String) -> String { key }
final class Sink {
    var store: Sink { self }
    let connected = true
    var settings = #"{"a":"KeyZ","b":"","x":123,"rt":"Mouse2"}"#
    var reads = 0
    var sent = [JSON]()
    func string(_ key: String, _ fallback: String) -> String { reads += 1; return settings }
    @discardableResult func send(_ message: JSON) -> Bool { sent.append(message); return true }
    func wire() -> Data { try! JSONSerialization.data(withJSONObject: sent, options: .sortedKeys) }
}
extension Data {
    func encoded(from source: Data, offset: Int, copies: inout Int) -> String {
        source.withUnsafeBytes { (buffer: UnsafeRawBufferPointer) in
            withUnsafeBytes { (packet: UnsafeRawBufferPointer) in
                if packet.baseAddress != buffer.baseAddress! + offset { copies += count }
            }
        }
        return base64EncodedString()
    }
}
''' + fixture('New') + r'''
let current = New()
let idle = Dictionary(uniqueKeysWithValues: New.controls.map { ($0.0, false) })
var down = idle
down["a"] = true
let pads = current.pads() as! [String: String]
precondition(pads.count == 20 && pads["a"] == "KeyZ" && pads["b"] == "" && pads["x"] == "KeyR")
precondition(current.core.reads == 1)
current.change(idle)
current.change(down)
current.change(down)
current.change(idle)
precondition(current.core.reads == 3 && current.held.isEmpty)
current.change(["b": true, "rt": true])
precondition(current.held == ["rt"])
current.releaseHeld()
current.core.settings = "invalid"
current.change(down)
current.change(idle)
precondition(current.core.wire() == Data(#"[{"code":"KeyZ","t":"remote.kd"},{"code":"KeyZ","t":"remote.ku"},{"b":2,"t":"remote.md"},{"b":2,"t":"remote.mu"},{"t":"remote.release"},{"code":"Space","t":"remote.kd"},{"code":"Space","t":"remote.ku"}]"#.utf8))
print("PASS controller transitions, duplicate samples, unbound keys, mouse release and changed settings")

let ids = (0...127).map { String(UnicodeScalar($0)!) } + ["", "a\u{301}", "📱", "Ａ", "\r\n", "\u{2028}",
    String(repeating: "x", count: 64), String(repeating: "x", count: 65)]
for value in ids {
    for id in [value, "mac.1:" + value, value + "i-pad_2"] {
        precondition(New.valid(id) == (id.range(of: #"^[A-Za-z0-9_.:-]{1,64}\z"#, options: .regularExpression) != nil))
    }
}
print("PASS roster ID alphabet, terminators and bounds")

let pcm = Data((0..<(6 * 3840 + 73)).map { UInt8($0 % 251) })
current.core.sent = []
current.pending.append(pcm.prefix(11519))
current.flush()
precondition(current.core.sent.isEmpty)
current.pending.append(pcm.dropFirst(11519))
current.flush()
let packets = current.core.sent.flatMap { $0["p"] as! [String] }
precondition(current.core.sent.count == 2 && current.copies == 0 && current.pending == pcm.suffix(73))
precondition(packets == (0..<6).map { pcm.subdata(in: ($0 * 3840)..<(($0 + 1) * 3840)).base64EncodedString() })
print("PASS fragmented PCM, packet bytes, shared storage and unconsumed tail")
'''
if base:
    swift += fixture('Old', base) + r'''
func compare<T: Equatable>(_ label: String, _ before: () -> T, _ after: () -> T) {
    func timed(_ run: () -> T) -> (Double, T) {
        let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        let result = run()
        return (Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6, result)
    }
    var old = [Double](), new = [Double]()
    for i in 0...7 {
        let a: (Double, T), b: (Double, T)
        if i % 2 == 0 { a = timed(before); b = timed(after) }
        else { b = timed(after); a = timed(before) }
        precondition(a.1 == b.1)
        if i > 0 { old.append(a.0); new.append(b.0) }
    }
    let x = old.sorted()[3], y = new.sorted()[3]
    print(String(format: "%@ median CPU ms %.3f -> %.3f (%.2fx)", label, x, y, x / y))
}
let old = Old(), new = New()
func play(_ change: ([String: Bool]) -> Void, _ sink: Sink) -> Data {
    sink.sent = []
    for _ in 0..<500 { change(down); change(idle) }
    return sink.wire()
}
compare("1,000 controller transitions", { play(old.change, old.core) }, { play(new.change, new.core) })
compare("1,000 pad maps", { (0..<1000).map { _ in old.pads() as! [String: String] } },
                          { (0..<1000).map { _ in new.pads() as! [String: String] } })
let roster = (0..<64).map { "computer.\($0):desktop" }
compare("200 x 64 roster ID checks", { (0..<200).map { _ in roster.map(Old.valid) } },
                                     { (0..<200).map { _ in roster.map(New.valid) } })
for _ in 0..<7 {
    old.core.sent = []; new.core.sent = []
    old.copies = 0; new.copies = 0
    old.pending = pcm; new.pending = pcm
    old.flush(); new.flush()
    precondition(old.core.wire() == new.core.wire() && old.pending == new.pending)
    precondition(old.copies == 23040 && new.copies == 0)
}
print("6 PCM packets, copied payload bytes before base64: \(old.copies) -> \(new.copies)")
'''

scratch = Path.home() / 'orca/tmp'
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-core6-', dir=scratch) as folder:
    main = Path(folder) / 'main.swift'
    exe = Path(folder) / 'core6'
    main.write_text(swift)
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '5', '-warnings-as-errors',
                    core / 'Proto.swift', core / 'DropPolicy.swift', main, '-o', exe], check=True)
    subprocess.run([exe], check=True)
