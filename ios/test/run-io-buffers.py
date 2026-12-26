#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Offline. Compare production loops before and after with
# python3 ios/test/run-io-buffers.py --benchmark 34b15768a95cdeeaa2c2afad8640dcb26cad49ab
import argparse
import os
from pathlib import Path
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser()
parser.add_argument('--benchmark', metavar='BASE')
args = parser.parse_args()


def run(work, base=None):
    def source(name):
        path = 'ios/TwinDesk/Core/' + name
        if base:
            return subprocess.check_output(['git', 'show', base + ':' + path], cwd=repo, text=True)
        return (repo / path).read_text()

    def between(text, start, end):
        i = text.index(start)
        return text[i:text.index(end, i)]

    # Keep both split loops. Stand in only for the CoreBluetooth endpoints.
    up = between(source('Ble.swift'), '                var i = ', '\n            }')
    down = between(source('BleServe.swift'), '                var i = ', '                self.flush()')
    swift = '''import Foundation
import CryptoKit
import Darwin
final class Pipe {
    enum Write { case withResponse }
    var p: Pipe { self }
    let central = 0
    var inflight = 0
    var notes: [(Int, Data, Int, Pipe?, Int)] = []
    var writes: [Data] = []
    func writeValue(_ data: Data, for: Int, type: Write) { writes.append(data) }
    func split(_ data: Data, _ max: Int) {
        let c = self, up = 1
        do {
            let d = data
''' + up + '''
        }
        let d = 2, p = self, gen = 3
''' + down + '''
    }
}
enum Files {
''' + between(source('Files.swift'), '    static func copy(_ from:', '    private var lastProgress') + '''
}
'''
    fx = source('Fx2.swift')
    swift += 'enum Fx2 {\n' + between(fx, '    static let ioBytes', '    struct To') + between(
        fx, '    struct ReadBuffer {' if 'struct ReadBuffer {' in fx else '    static func hashRanges(',
        "    // A sender's check") + '}\n'
    # Each nonempty FileHandle result owns a payload. For a reusable Data, observe its
    # writable address on each fill to catch any additional copy-on-write moves.
    swift = swift.replace('.read(upToCount:', '.countedRead(upToCount:').replace(
        'let n = Darwin.read(', 'Probe.fill(raw)\n                    let n = Darwin.read(')
    (work / 'Loops.swift').write_text(swift)
    exe = work / 'buffers'
    subprocess.run(['xcrun', 'swiftc', '-swift-version', '5', '-O', work / 'Loops.swift',
                    repo / 'ios/test/io-buffers.swift', '-o', exe], check=True)
    subprocess.run([exe, 'before' if base else 'after' if args.benchmark else 'test'], cwd=work, check=True)


scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-io-buffers-', dir=scratch) as folder:
    if args.benchmark:
        run(Path(folder), args.benchmark)
    run(Path(folder))
