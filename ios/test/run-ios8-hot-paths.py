#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline Swift parity checks. Add --benchmark a050a354 to compare paired thread CPU times."""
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
        path = core / file
        if revision:
            return subprocess.check_output(['git', 'show', f'{revision}:{path.relative_to(root)}'],
                                           cwd=root, text=True)
        return path.read_text()

    def part(source, first, last):
        start = source.index(first)
        return source[start:source.index(last, start)]

    files = read('Files.swift')
    share = read('ShareIn.swift')
    # Isolate naming from filesystem metadata, and stop acceptance at the authorization check.
    naming = part(files, 'var seen = Set<String>()\n        ', '        let bytes = items.reduce')
    naming = naming.replace(part(naming, 'let size = ', '\n'), 'let size: Int64 = 0')
    accept = part(files, 'case Proto.T.fileAccept:', '                if current(file)')
    cancel = part(files, 'abort(id, "cancelled", tell: false)\n', '        case Proto.T.fileAccept:').split('\n', 1)[1]
    refuse = part(files, 'case Proto.T.fileRefuse:', '        case Proto.T.fileDone:')
    refuse = refuse.replace(part(refuse, 'let recipient = ', '            } else'), 'cancel(file.batch)')
    # Keep the actual write, close, scan, JSON parse and compaction. Supply an in-memory file.
    take = part(share, 'func take() -> Bool {', '                switch o.str(')
    return f'''
struct {name} {{
    func names(_ urls: [URL], _ rels: [String]? = nil) -> [String] {{
        var items = [(URL, String, Int64)]()
        {naming}
        return items.map {{ $0.1 }}
    }}
    func reply(_ t: String, _ m: JSON, _ files: [File]) -> [String] {{
        var outgoing = files
        var pendingFileAcks = [String: String]()
        func cancel(_ batch: String) {{ outgoing.removeAll {{ $0.batch == batch }} }}
        switch t {{
        case Proto.T.fileCancel:
{cancel}
        {accept}
                return [file.id]
            }}
            return []
        {refuse}
        default: fatalError()
        }}
        return outgoing.map {{ $0.id }}
    }}
    func receive(_ chunks: [Data]) -> [Data]? {{
        let s = Session()
        {take}
                let n = o.int64("size", -1)
                guard n >= 0 else {{ return false }}
                let sink = Sink()
                if n == 0 {{ s.files.append(sink) }} else {{ s.file = (sink, sink, n) }}
            }}
        }}
        for (i, d) in chunks.enumerated() {{
            if i == 0 && d.startIndex != 0 {{ s.buf = d }} else {{ s.buf.append(d) }}
            guard take() else {{ return nil }}
            precondition(s.buf.startIndex == 0)
        }}
        guard s.buf.isEmpty, s.file == nil else {{ return nil }}
        return s.files.map {{ $0.data }}
    }}
}}
'''


swift = r'''
import Foundation
final class Sink {
    var data = Data()
    func write(contentsOf d: Data) throws { data.append(d) }
    func close() throws {}
}
final class Session {
    var buf = Data(), scanned = 0
    var file: (handle: Sink, url: Sink, left: Int64)?
    var files = [Sink]()
}
final class File {
    let id: String
    var state = "offered", batch = ""
    var route: Int?, deadline: Double?
    init(_ id: String) { self.id = id }
}
func urls(_ names: [String]) -> [URL] {
    names.enumerated().map { URL(fileURLWithPath: "/\($0.offset)/\($0.element)", isDirectory: false) }
}
func record(_ data: Data) -> Data {
    Data("{\"t\":\"file\",\"name\":\"תמונה.jpg\",\"size\":\(data.count)}\n".utf8) + data
}
''' + fixture('New') + r'''
let new = New()
let inputs = ["a.jpg", "a 2.jpg", "a.jpg", "a 4.jpg", "a.jpg", "a.jpg", "a 2.jpg",
              "é", "e\u{301}", "é", "ملف.tar.gz", "ملف.tar.gz", ".config", ".config", "📁", "📁"]
let expected = ["a.jpg", "a 2.jpg", "a 3.jpg", "a 4.jpg", "a 5.jpg", "a 6.jpg", "a 2 2.jpg",
                "é", "e\u{301} 2", "é 3", "ملف.tar.gz", "ملف.tar 2.gz", ".config", ".config 2", "📁", "📁 2"]
precondition(new.names(urls(inputs)).map { Array($0.utf8) } == urls(expected).map { Array($0.lastPathComponent.utf8) })
precondition(new.names(urls(["a", "a", "a"]), ["folder/a"]) == ["folder/a", "a", "a 2"])
let target = File(String(repeating: "x", count: 500)), short = File(String(target.id.prefix(128)))
let queue = [short, target], message: JSON = ["id": target.id + "z"]
precondition(new.reply(Proto.T.fileAccept, message, queue) == [target.id])
target.state = "accepted"
precondition(new.reply(Proto.T.fileAccept, message, queue).isEmpty)
for t in [Proto.T.fileCancel, Proto.T.fileRefuse] {
    precondition(new.reply(t, message, queue) == [short.id])
    precondition(new.reply(t, [:], queue) == [short.id, target.id])
}
let payloads = [Data(), Data([10]), Data(0...255), Data([0, 10, 255])]
let wire = payloads.reduce(into: Data()) { $0.append(record($1)) }
let sliced = (Data(repeating: 7, count: 37) + wire).dropFirst(37)
for cut in 0...wire.count {
    precondition(new.receive([sliced.prefix(cut), sliced.dropFirst(cut)]) == payloads)
}
precondition(new.receive(wire.map { Data([$0]) }) == payloads)
let large = Data(repeating: 10, count: (1 << 20) + 1)
let frame = record(large)
precondition(new.receive([frame.prefix(1 << 20), frame.dropFirst(1 << 20)]) == [large])
precondition(new.receive([wire.dropLast()]) == nil && new.receive([Data([10])]) == nil)
precondition(new.receive([Data(repeating: 32, count: 1 << 20), wire]) == nil)
print("PASS batch names, reply IDs, sliced and fragmented share records, invalid and truncated input")
'''

if base:
    swift += fixture('Old', base) + r'''
func compare<T: Equatable>(_ label: String, _ count: Int, _ before: () -> T, _ after: () -> T) {
    func timed(_ f: () -> T) -> (Double, [T]) {
        let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        let out = (0..<count).map { _ in f() }
        return (Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6, out)
    }
    var old = [Double](), new = [Double]()
    for i in 0...11 {
        autoreleasepool {
            let a: (Double, [T]), b: (Double, [T])
            if i % 2 == 0 { a = timed(before); b = timed(after) }
            else { b = timed(after); a = timed(before) }
            precondition(a.1 == b.1)
            if i > 0 { old.append(a.0); new.append(b.0) }
        }
    }
    let x = old.sorted()[5], y = new.sorted()[5]
    print(label, count, String(format: "passes median CPU ms %.3f -> %.3f (%.2fx)", x, y, x / y),
          zip(old, new).filter { $0 > $1 }.count, "wins of 11")
}
let old = Old()
precondition(old.names(urls(inputs)).map { Array($0.utf8) } == new.names(urls(inputs)).map { Array($0.utf8) })
let photos = urls(Array(repeating: "image.jpg", count: 50))
compare("50 duplicate names", 10, { old.names(photos) }, { new.names(photos) })
let files = (0..<100).map { _ in File(UUID().uuidString) }
let replies: [JSON] = files.map { ["id": $0.id] }
compare("100 accept lookups", 30, { replies.map { old.reply(Proto.T.fileAccept, $0, files) } },
                              { replies.map { new.reply(Proto.T.fileAccept, $0, files) } })
let packet = record(Data(repeating: 1, count: 16384))
let burst = (0..<50).reduce(into: Data()) { data, _ in data.append(packet) }
compare("50 coalesced 16 KiB files", 10, { old.receive([burst]) }, { new.receive([burst]) })
'''

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios8-', dir=scratch) as folder:
    main = Path(folder) / 'main.swift'
    exe = Path(folder) / 'ios8'
    main.write_text(swift)
    env = dict(os.environ, TMPDIR=folder)
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '5', '-warnings-as-errors',
                    '-module-cache-path', Path(folder) / 'modules', core / 'Proto.swift', main, '-o', exe],
                   env=env, check=True)
    subprocess.run([exe], env=env, check=True)
