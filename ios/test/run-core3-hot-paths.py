#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline Swift parity. Pass --benchmark e730554d67502d1c786d396df71d5b5f82ed9602 for CPU medians."""
import argparse
from pathlib import Path
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--benchmark', metavar='BASE')
base = parser.parse_args().benchmark
root = Path(__file__).resolve().parents[2]


def extract(text, start, end):
    i = text.index(start)
    return text[i:text.index(end, i)]


def production(prefix, revision=None):
    def read(path):
        path = 'ios/' + path
        if revision:
            return subprocess.check_output(['git', 'show', revision + ':' + path], cwd=root, text=True)
        return (root / path).read_text()

    broadcast = read('Broadcast/SampleHandler.swift')
    share = read('Share/ShareViewController.swift')
    activity = read('TwinDesk/UI/ActivityView.swift')
    # Stop at the pool allocation decision. The real rotation constants come from VideoToolbox.
    return ('struct ' + prefix + 'Pool {\n' +
            extract(broadcast, '    private var poolKey' if revision else '    private struct PoolKey',
                    '    override func broadcastStarted') +
            '    mutating func changed(_ w: Int, _ h: Int, _ fmt: OSType, _ rotation: CFString) -> Bool {\n' +
            extract(broadcast, '        let key = ', '            scaledPool =') +
            '            return true\n        }\n        return false\n    }\n}\n' +
            'final class ' + prefix + 'Reader: Input {\n' +
            extract(share, '    private func readLine' if revision else '    private static let newline',
                    '\n}').replace('private func readLine', 'func readLine') + '\n}\n' +
            extract(activity, 'struct ActivityEntry:', 'struct ActivityView:').replace(
                'struct ActivityEntry:', 'struct ' + prefix + 'Entry: Equatable,') +
            'struct ' + prefix + 'Feed {\n    let core: FeedData\n    let kind: String\n' +
            '    var receivedFiles: [(name: String, date: Date)] { core.files }\n' +
            '    func rows() -> [ActivityEntry] {\n' +
            extract(activity, '        let all = core.peerMode' if revision else '        let peer = core.peerMode',
                    '        return PageScroll') + '        return list\n    }\n' +
            extract(activity, '    private func computerActivity()', '\n}') + '\n}\n')


history = (root / 'ios/TwinDesk/Core/History.swift').read_text()
swift = r'''import Foundation
import VideoToolbox

// Synchronous receive chunks and a manually fired deadline. Record bytes at the JSON boundary.
class Input {
    var rx = Data()
    var session = Session()
    struct Session { var isOpen = true }
    var conn: Input? { self }
    var q: Input { self }
    var timeout: (() -> Void)?
    var chunks: ArraySlice<Data> = []
    func asyncAfter(deadline: DispatchTime, execute: @escaping () -> Void) { timeout = execute }
    func receive(minimumIncompleteLength: Int, maximumLength: Int,
                 completion: (Data?, Void?, Bool, Error?) -> Void) {
        let d = chunks.popFirst()
        completion(d, nil, chunks.isEmpty, nil)
    }
    enum JSONSerialization {
        static func jsonObject(with data: Data) throws -> Any { ["line": data] }
    }
}
struct History {
    var entries = [Entry]()
    func clip() -> [Entry] { entries }
    func notifs() -> [Entry] { entries }
''' + extract(history, '    struct Entry:', '    static let days') + extract(
    history, '    private static let clipLimit', '    private static let account') + extract(
    history, '    static func preview(', '    func addClip(') + '}\n' + production('New')

swift += r'''
typealias ActivityEntry = NewEntry
struct FeedData {
    var history = History()
    var peerMode = false
    var peer = Peer()
    struct Peer { var activity = [ActivityEntry]() }
    var files: [(name: String, date: Date)] = []
}
func tr(_ s: String, _ vars: [String: String] = [:]) -> String { vars.values.first ?? s }
var feed = FeedData()
for i in 0..<1000 {
    let at = Double(1000 - i)
    feed.history.entries.append(History.Entry(at: at, text: "\(i)", app: "App", title: "Title", truncated: i == 0))
    if i < 100 { feed.files.append(("F\(i)", Date(timeIntervalSince1970: at))) }
}
let kinds = ["all", "clip", "notif", "file"]
let all = NewFeed(core: feed, kind: "all").rows()
precondition(all.count == 200 && all.prefix(3).map(\.kind) == ["clip", "notif", "file"])
precondition(!all[0].copyable && all[3].copyable)
for kind in kinds.dropFirst() {
    let rows = NewFeed(core: feed, kind: kind).rows()
    precondition(rows.count == (kind == "file" ? 100 : 200) && rows.allSatisfy { $0.kind == kind })
}
var peer = FeedData()
peer.peerMode = true
peer.peer.activity = all
precondition(NewFeed(core: peer, kind: "clip").rows() == all.filter { $0.kind == "clip" })

let cw = kVTRotation_CW90, ccw = kVTRotation_CCW90, half = kVTRotation_180
let frames: [(Int, Int, OSType, CFString)] = [
    (960, 1920, 1, cw), (960, 1920, 1, cw), (960, 1920, 1, ccw), (960, 1920, 1, half),
    (962, 1920, 1, half), (962, 1918, 1, half), (962, 1918, 2, half), (962, 1918, 2, half)]
var pool = NewPool()
precondition(frames.map { pool.changed($0.0, $0.1, $0.2, $0.3) } ==
             [true, false, true, true, true, true, true, false])

let line = Data(#"{"to":"台北","ok":true}"#.utf8)
let rest = Data("{\"sent\":true}\n".utf8)
let wire = line + Data([10]) + rest
for split in 0...line.count {
    let r = NewReader()
    r.chunks = [wire.prefix(split), wire.dropFirst(split)]
    var replies = [Data]()
    for _ in 0..<2 {
        r.readLine(timeout: 4) { replies.append($0!["line"] as! Data) }
        r.timeout?()
    }
    precondition(replies == [line, rest.dropLast()] && r.rx.isEmpty)
}
let short = NewReader()
short.chunks = [line]
var failed = 0
short.readLine(timeout: 4) { precondition($0 == nil); failed += 1 }
short.timeout?()
precondition(failed == 1 && short.rx == line)

let edge = String(repeating: "x", count: 19_999)
for s in ["", edge, edge + "y", edge + "yz", edge + "e\u{301}👩🏽‍💻", String(repeating: "台", count: 8000)] {
    let row = NewEntry(at: 0, kind: "clip", title: "", text: s)
    precondition(row.preview.utf8.elementsEqual(s.prefix(20_000).utf8))
}
print("PASS pool changes, line framing, EOF, late deadlines, Unicode previews and Activity filters")
'''

if base:
    swift += production('Old', base) + r'''
@inline(never)
func timed<T>(_ body: () -> T) -> (Double, T) {
    let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
    let out = body()
    return (Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6, out)
}
func compare<T: Equatable>(_ label: String, _ before: () -> T, _ after: () -> T) {
    var old = [Double](), new = [Double]()
    for i in 0...7 {
        let a: (Double, T), b: (Double, T)
        if i % 2 == 0 { a = timed(before); b = timed(after) }
        else { b = timed(after); a = timed(before) }
        precondition(a.1 == b.1)
        if i > 0 { old.append(a.0); new.append(b.0) }
    }
    let x = old.sorted()[3], y = new.sorted()[3]
    print("\(label) median CPU ms \(x) -> \(y), \(x/y)x")
}
let stream = (0..<60000).map { frames[($0 / 120) % frames.count] }
compare("60k Broadcast pool decisions", {
    var p = OldPool()
    return stream.map { p.changed($0.0, $0.1, $0.2, $0.3) }
}, {
    var p = NewPool()
    return stream.map { p.changed($0.0, $0.1, $0.2, $0.3) }
})
for data in [feed, peer] {
    for kind in kinds {
        precondition(OldFeed(core: data, kind: kind).rows() == NewFeed(core: data, kind: kind).rows())
    }
}
compare("100 Files filter refreshes, 1k clips + 1k notifications + 100 files", {
    (0..<100).map { _ in OldFeed(core: feed, kind: "file").rows() }
}, {
    (0..<100).map { _ in NewFeed(core: feed, kind: "file").rows() }
})
let targets = (0..<16).map { ["id": "id-\($0)", "name": String(repeating: "a", count: 80)] }
let hello = try Foundation.JSONSerialization.data(withJSONObject: ["ok": true, "targets": targets]) + Data([10])
let parts = stride(from: 0, to: hello.count, by: 256).map { hello[$0..<min($0 + 256, hello.count)] }[...]
compare("2k Share replies, \(hello.count) B in 256 B chunks, framing only", {
    (0..<2000).map { _ -> Data in
        let r = OldReader()
        r.chunks = parts
        var line: Data?
        r.readLine(timeout: 4) { line = $0?["line"] as? Data }
        return line!
    }
}, {
    (0..<2000).map { _ -> Data in
        let r = NewReader()
        r.chunks = parts
        var line: Data?
        r.readLine(timeout: 4) { line = $0?["line"] as? Data }
        return line!
    }
})
let texts = (0..<200).map { String(repeating: "a", count: $0 % 20 == 0 ? 21_000 : 16_000 + $0) }
compare("200 Activity previews, 10 over the limit", {
    texts.map { OldEntry(at: 0, kind: "clip", title: "", text: $0).preview }
}, {
    texts.map { NewEntry(at: 0, kind: "clip", title: "", text: $0).preview }
})
'''

scratch = Path.home() / 'orca/tmp'
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-core3-', dir=scratch) as folder:
    main = Path(folder) / 'main.swift'
    exe = Path(folder) / 'core3'
    main.write_text(swift)
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '5', '-warnings-as-errors',
                    main, '-o', exe], check=True)
    subprocess.run([exe], check=True)
