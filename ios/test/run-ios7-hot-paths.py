#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline Swift parity checks. Add --benchmark 94c479b7958a for paired measurements."""
import argparse
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--benchmark', metavar='BASE')
base = parser.parse_args().benchmark


def fixture(name, revision=None):
    def read(file):
        path = 'ios/TwinDesk/' + file
        if revision:
            return subprocess.check_output(['git', 'show', revision + ':' + path], cwd=root, text=True)
        return (root / path).read_text()

    def part(source, first, last='\n'):
        start = source.index(first)
        return source[start:source.index(last, start)]

    hub = read('Core/Hub.swift')
    clip = read('Core/Clip.swift')
    drop = read('UI/DropView.swift')
    # Supply completed exports and drain the real queue operations without PhotoKit.
    notify = part(hub, 'group.notify(queue: .main)', '\n        }\n    }')
    order = notify.split('return done([])\n            }', 1)[1]
    linked = part(drop, 'private func linked(', '\n}')
    picture = clip[clip.index('func sendPicture('):]
    chunk = part(picture, 'let from = ', 'let chunk = ') + part(picture, 'let chunk = ')
    return f'''
final class {name} {{
    {part(hub, 'private var want:')}
    func thumbnails(_ list: [String], replacing: [String]? = nil) -> [String] {{
        func enqueue(_ list: [String]) {{
            {part(hub, 'want = ')}
        }}
        enqueue(list)
        var ids = [String]()
        while !want.isEmpty {{
            {part(hub, 'let id = want.remove')}
            ids.append(id)
            if ids.count == 1, let replacing {{ enqueue(replacing) }}
        }}
        return ids
    }}
    func ordered(_ urls: [URL]) -> [URL] {{
        func done(_ result: [URL]) -> [URL] {{ result }}
        {order.replace('            done(', '            return done(')}
    }}
    {linked.replace('private func', 'func')}
    func chunks(_ png: Data) -> [String] {{
        {part(picture, 'let per =', '        let w =')}
        return (0..<parts).map {{ i in
            {chunk}
            return observe(chunk, png, i * per)
        }}
    }}
}}
'''


swift = r'''
import Foundation
var copies = 0
// Observe both live buffers immediately before the normal base64 encoding.
func observe(_ chunk: Data, _ png: Data, _ offset: Int) -> String {
    png.withUnsafeBytes { (source: UnsafeRawBufferPointer) in
        chunk.withUnsafeBytes { (part: UnsafeRawBufferPointer) in
            if part.baseAddress != source.baseAddress! + offset { copies += chunk.count }
        }
    }
    return chunk.base64EncodedString()
}
''' + fixture('New') + r'''
let new = New()
let ids = (0..<320).map { "i\($0)" }
precondition(new.thumbnails(ids) == Array(ids.prefix(300)))
precondition(new.thumbnails(ids, replacing: ["v7", "v7", "i1"]) == ["i0", "v7", "v7", "i1"])
precondition(new.thumbnails(ids, replacing: []) == ["i0"] && new.thumbnails([]).isEmpty)
let dir = URL(fileURLWithPath: "/private/var/mobile/Containers/Data/Application/ABC/tmp/photos-test", isDirectory: true)
let files = ["é.heic", "e\u{301}.heic", "10.png", "2.png", "📱 #%.mov", "10.png"].map {
    dir.appendingPathComponent($0, isDirectory: false)
}
for n in 0...files.count {
    let batch = Array(files.prefix(n))
    precondition(new.ordered(batch).map(\.absoluteString) == batch.sorted { $0.path < $1.path }.map(\.absoluteString))
}
print("PASS thumbnail order, cap and replacement, original URL order and ties")

let rows = ["Lunch at noon", "東京 👩🏽‍💻 e\u{301}", "Meet at 13:20", "https://example.org/📷",
            #"*one* [two] _three_ \four"#, "http://a/b_c\nhttps://d", ""]
let expected = Array(rows.prefix(3)) + ["<https://example.org/📷>", #"\*one\* \[two\] \_three\_ \\four"#,
                                    "<http://a/b\\_c>\n<https://d>", ""]
precondition(rows.map { Array(new.linked($0).utf8) } == expected.map { Array($0.utf8) })
print("PASS Drop text, Markdown escapes, Unicode and links")

let per = Proto.clipImagePartBytes
let png = Data((0..<(per * 16 + 131)).map { UInt8(truncatingIfNeeded: $0 / 251 + $0) })
for size in [0, 1, per - 1, per, per + 1, png.count] {
    let parts = new.chunks(png.suffix(size))
    precondition(parts.count == (size + per - 1) / per)
    for (i, part) in parts.enumerated() {
        let start = png.count - size + i * per
        precondition(Data(base64Encoded: part) == png[start..<min(start + per, png.count)])
    }
}
copies = 0
let encoded = new.chunks(png)
precondition(copies == 0 && encoded.count == 17)
print("PASS clipboard chunk boundaries, nonzero indices, reassembly and shared storage")
'''
if base:
    swift += fixture('Old', base) + r'''
func compare<T: Equatable>(_ label: String, _ count: Int, _ before: () -> T, _ after: () -> T) {
    func timed(_ run: () -> T) -> (Double, [T]) {
        let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        let result = (0..<count).map { _ in run() }
        return (Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6, result)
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
let urls = (0..<250).map { dir.appendingPathComponent("IMG_\($0 * 137 % 250) 東京.heic", isDirectory: false) }
compare("250 exports", 10, { old.ordered(urls) }, { new.ordered(urls) })
compare("300 thumbnail IDs", 500, { old.thumbnails(ids) }, { new.thumbnails(ids) })
let samples = rows + ["a\u{1FEF}b", "https：//example.org", "http://\u{301}e", "👩🏽‍💻 [ok]"]
let messages = (0..<40).map { samples[$0 % samples.count] + " \($0)" }
compare("40 Drop rows", 50, { messages.map { Array(old.linked($0).utf8) } },
                            { messages.map { Array(new.linked($0).utf8) } })
for i in 0..<11 {
    func check(_ encode: (Data) -> [String], _ bytes: Int) {
        copies = 0
        precondition(encode(png) == encoded && copies == bytes)
    }
    if i % 2 == 0 { check(old.chunks, png.count); check(new.chunks, 0) }
    else { check(new.chunks, 0); check(old.chunks, png.count) }
}
print("17 clipboard parts, copied bytes before base64: \(png.count) -> 0 (11 pairs)")
'''

scratch = Path.home() / 'orca/tmp'
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios7-', dir=scratch) as folder:
    main = Path(folder) / 'main.swift'
    exe = Path(folder) / 'ios7'
    main.write_text(swift)
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '5', '-warnings-as-errors',
                    root / 'ios/TwinDesk/Core/Proto.swift', main, '-o', exe], check=True)
    subprocess.run([exe], check=True)
