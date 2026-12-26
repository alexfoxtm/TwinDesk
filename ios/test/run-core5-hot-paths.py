#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline parity checks. Add --benchmark 45e2ccc8fa7fa32bb8e93dc3f263eab50d87ee84 for paired CPU medians."""
import argparse
from pathlib import Path
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--benchmark', metavar='BASE')
base = parser.parse_args().benchmark
root = Path(__file__).resolve().parents[2]


def production(prefix, revision=None):
    def read(name):
        path = 'ios/TwinDesk/Core/' + name
        if revision:
            return subprocess.check_output(['git', 'show', revision + ':' + path], cwd=root, text=True)
        return (root / path).read_text()

    def method(name, signature):
        source = read(name)
        start = source.index(signature)
        return source[start:source.index('\n    }', start) + 6]

    peer = read('Peer.swift')

    def section(start, end):
        i = peer.index(start)
        return peer[i:peer.index(end, i)]

    # Use the real locked offer, placeholder and cancellation paths with disposable Received storage.
    return (read('DropPolicy.swift').replace('enum DropPolicy', 'enum ' + prefix + 'Drop') +
            '\nfinal class ' + prefix + 'Lookup {\n' +
            '    let lock = NSLock()\n    var messages = [String: String]()\n' +
            method('I18n.swift', '    func text(') + '\n' +
            method('Peer.swift', '    private func clean(').replace('private func', 'func') + '\n' +
            section('    private final class OutFile', '    private(set) var batches:') +
            section('    private func rememberFinishedLocked', '    private static func openReservedForWrite') +
            method('Peer.swift', '    private static func removeOwnedPlaceholderLocked') + '\n' +
            section('    private func inDone(', '    private func moved(') +
            '''
    func offer(_ id: String, _ name: String) {
        let bid = id, rel = [name], size: Int64 = 1
        fileLock.lock()
''' + section('        guard inFiles[id] == nil', '        send(msg("f.accept"') + '''
    }
    func url(_ id: String) -> URL { inFiles[id]!.url }
    func cancel(_ id: String) { inFailed(id) }
    func complete(_ id: String) { inDone(inFiles[id]!) }
    func msg(_ type: String, _ body: [String: Any]) -> String { type }
    func send(_ message: String) {}
    func finished(_ batch: String, _ ok: Bool) {}
}
''')


swift = production('New') + r'''
enum Files { static let receivedDir = URL(fileURLWithPath: CommandLine.arguments[2]) }
let current = NewLookup()
current.offer("a", "same.jpg")
let first = current.url("a")
try FileManager.default.removeItem(at: first)
current.offer("b", "same.jpg")
precondition(current.url("b").lastPathComponent == "same 2.jpg")
current.cancel("a")
current.offer("c", "same.jpg")
precondition(current.url("c") == first)
current.complete("c")
try FileManager.default.removeItem(at: first)
current.offer("d", "same.jpg")
precondition(current.url("d") == first)
current.cancel("b")
current.cancel("d")
print("PASS missing peer placeholder remains reserved until cancellation, completion releases path")
let ascii = (0...127).map { String(UnicodeScalar($0)!) }
let special = ["", ".", "..", "a\u{0301}", "📷", "𝔸", "Ａ", "\u{00a0}", "\r\n", "\u{2028}"]
let samples = ascii + special + [1, 7, 8, 63, 64, 65, 199, 200, 201].map { String(repeating: "z", count: $0) }
for sample in samples {
    for s in [sample, sample + "12345678", "12345678" + sample, "left" + sample + "right"] {
        precondition(NewDrop.isID(s) == (s.range(of: #"^[A-Za-z0-9_.:-]{1,64}\z"#, options: .regularExpression) != nil))
        precondition(NewDrop.isItemID(s) == (s.range(of: #"^[A-Za-z0-9_-]{8,64}\z"#, options: .regularExpression) != nil))
        let trimmed = s.replacingOccurrences(of: #"[\u0000-\u001f/:\\]"#, with: "_", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let expected = ["", ".", ".."].contains(trimmed) ? "file" : String(trimmed.prefix(200))
        precondition(current.clean(s).utf8.elementsEqual(expected.utf8))
    }
}
current.messages = ["camera|Back": "Retour"]
for (key, expected) in [("camera|Back", "Retour"), ("a|b|c", "b|c"), ("|", ""), ("台北", "台北"),
                        ("a|\u{301}b", "a|\u{301}b"), ("a|\u{301}b|c", "c")] {
    precondition(current.text(key).utf8.elementsEqual(expected.utf8))
}
current.messages = [:]
print("PASS Drop ID alphabets and bounds, peer component bytes and language fallback")
'''
if base:
    swift += production('Old', base) + r'''
func compare<T: Equatable>(_ name: String, _ before: () -> T, _ after: () -> T) {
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
    print("\(name) median CPU ms \(x) -> \(y), \(x/y)x")
}
let original = OldLookup()
for count in [256, 1024] {
    let batch = (0..<count).map { "IMG_\($0).HEIC" }
    func reserve(_ offer: (String, String) -> Void, _ url: (String) -> URL, _ cancel: (String) -> Void) -> [String] {
        for name in batch { offer(name, name) }
        let paths = batch.map { url($0).lastPathComponent }
        batch.forEach(cancel)
        precondition(paths == batch)
        return paths
    }
    compare("\(count) outstanding peer reservations and cancellations", {
        reserve(original.offer, original.url, original.cancel)
    }, {
        reserve(current.offer, current.url, current.cancel)
    })
}
let items = (0..<150).map { String(format: "01234567-89AB-CDEF-0123-%012X", $0) }
let devices = (0..<150).map { "phone.\($0):sync" }
compare("100 x 150 Drop item and device ID pairs", {
    (0..<100).map { _ in items.map(OldDrop.isItemID) + devices.map(OldDrop.isID) }
}, {
    (0..<100).map { _ in items.map(NewDrop.isItemID) + devices.map(NewDrop.isID) }
})
let names = (0..<20000).map { "IMG_\($0) (edited).HEIC" }
compare("20k ASCII peer filenames", { names.map(original.clean) }, { names.map(current.clean) })
let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let keys = try JSONDecoder().decode([String: String].self, from: data).keys.sorted()
for key in keys { precondition(original.text(key).utf8.elementsEqual(current.text(key).utf8)) }
compare("100 x \(keys.count) English catalog lookups", {
    (0..<100).map { _ in keys.map(original.text) }
}, {
    (0..<100).map { _ in keys.map(current.text) }
})
'''

scratch = Path.home() / 'orca/tmp'
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-core5-', dir=scratch) as folder:
    main = Path(folder) / 'main.swift'
    exe = Path(folder) / 'core5'
    main.write_text(swift)
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '5', '-warnings-as-errors',
                    main, '-o', exe], check=True)
    subprocess.run([exe, root / 'ios/TwinDesk/Lang/de.json', Path(folder) / 'Received'], check=True)
