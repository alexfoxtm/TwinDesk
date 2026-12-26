#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline Swift regression checks. Pass --benchmark 24e074b8 to compare thread CPU medians."""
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
        path = 'ios/TwinDesk/Core/' + file
        if revision:
            return subprocess.check_output(['git', 'show', revision + ':' + path], cwd=root, text=True)
        return (root / path).read_text()

    peer = read('PeerScreen.swift')
    share = read('ShareIn.swift')
    # Capture packet boundaries before rendering, and AVCC bytes before CoreMedia.
    packets = peer[peer.index('    private func be32'):peer.index('    // Annex B')]
    packets = packets.replace('DispatchQueue.main.async {', 'do {')
    video = peer[peer.index('    private func nals'):peer.index('        if format == nil')]
    video = video.replace('private func frame(_ d: Data, config: Bool) {', 'func convert(_ d: Data) -> Data {')
    lines = share[share.index('                guard let i = s.buf'):share.index('                guard let o =')]
    state = share[share.index('        var buf = Data()'):share.index('        var file:')]
    return 'final class ' + name + r''' {
    var buf = Data(), size = CGSize.zero, pane = CGSize.zero
    var task: URLSessionTask?, sps: Data?, pps: Data?, format: Int?
    var frames = [Data]()
    func onSize(_ size: CGSize) {}
    func place(in pane: CGSize) {}
    func frame(_ d: Data, config: Bool) { frames.append(d); frames.append(Data([config ? 1 : 0])) }
    func receive(_ chunks: [Data]) -> [Data] {
        for chunk in chunks { buf.append(chunk); parse() }
        return frames + [buf]
    }
''' + packets + video + r'''
        avcc.append(key ? 1 : 0)
        return avcc
    }
    final class Session {
''' + state + r'''
    }
    func split(_ chunks: [Data]) -> [Data]? {
        let s = Session()
        var result = [Data]()
        func take() -> Bool {
            while true {
''' + lines + r'''
                result.append(line)
            }
        }
        for chunk in chunks { s.buf.append(chunk); if !take() { return nil } }
        return result + [s.buf]
    }
}
'''


source = 'import Foundation\nimport CoreGraphics\n' + fixture('Current')
source += r'''
let config = Data([0,0,0,1,103,42,0,0,1,104,77])
let body = Data([0,0,1,0,0,1,101,1,0,0,3,1,0,0,0,1,65,8,0])
func packet(_ data: Data, flag: UInt8 = 0) -> Data {
    Data([flag] + Array(repeating: 0, count: 7)) + withUnsafeBytes(of: UInt32(data.count).bigEndian) { Data($0) } + data
}
let wire = Data([128,0,0,0,0,0,2,0,0,0,1,0]) + packet(config, flag: 64) + packet(body) + Data([0,1])
for cut in 0...wire.count {
    let feed = Current()
    let parts = feed.receive([wire.prefix(cut), wire.dropFirst(cut)])
    precondition(parts == [config, Data([1]), body, Data([0]), Data([0,1])])
    precondition(feed.size == CGSize(width: 512, height: 256))
    precondition(feed.convert(parts[0]) == Data([0]) && feed.sps == Data([103,42]) && feed.pps == Data([104,77]))
    precondition(feed.convert(parts[2]) == Data([0,0,0,6,101,1,0,0,3,1,0,0,0,3,65,8,0,1]))
}
let line = Data(#"{"t":"text","text":"🇨🇦"}"#.utf8)
let stream = line + Data([10,10]) + line + Data([10,123])
precondition(Current().split(stream.map { Data([$0]) }) == [line, Data(), line, Data([123])])
precondition(Current().split([Data(repeating: 65, count: (1 << 20) - 1), Data([65])]) == nil)
precondition(Current().receive([Data(repeating: 0, count: 12)]) == [Data()])
print("PASS split/coalesced screen packets, Annex B to AVCC, fragmented lines and invalid lengths")
'''
if base:
    source += fixture('Original', base) + r'''
func compare<T: Equatable>(_ name: String, _ count: Int, _ before: () -> T, _ after: () -> T) {
    func timed(_ f: () -> T) -> (Double, [T]) {
        let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        let out = (0..<count).map { _ in f() }
        return (Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6, out)
    }
    var old = [Double](), new = [Double]()
    for run in 0...7 {
        let a: (Double, [T]), b: (Double, [T])
        if run % 2 == 0 { a = timed(before); b = timed(after) }
        else { b = timed(after); a = timed(before) }
        precondition(a.1 == b.1)
        if run > 0 { old.append(a.0); new.append(b.0) }
    }
    let x = old.sorted()[3], y = new.sorted()[3]
    print("\(name) x\(count) median ms \(x) -> \(y) (\(x/y)x)")
}
var seed: UInt64 = 42
let payload = Data((0..<65536).map { _ -> UInt8 in
    seed = seed &* 6364136223846793005 &+ 1
    return UInt8(seed >> 56)
})
let frame = Data([0,0,0,1,101]) + payload
compare("64 KiB Annex B to AVCC", 128, { Original().convert(frame) }, { Current().convert(frame) })
let burst = (0..<128).reduce(into: Data()) { data, i in
    data.append(packet(payload[(i*512)..<(i*512+512)]))
}
compare("128 coalesced 512 B packets", 100, { Original().receive([burst]) }, { Current().receive([burst]) })
let chunks = [Data(#"{"t":"text","text":""#.utf8)] + Array(repeating: Data(repeating: 97, count: 2048), count: 120) + [Data("\"}\n".utf8)]
compare("240 KiB share line in 2 KiB reads", 8, { Original().split(chunks) }, { Current().split(chunks) })
'''

scratch = Path.home() / 'orca/tmp'
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-core2-', dir=scratch) as folder:
    main = Path(folder) / 'main.swift'
    exe = Path(folder) / 'core2'
    main.write_text(source)
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '5', '-warnings-as-errors',
                    main, '-o', exe], check=True)
    subprocess.run([exe], check=True)
