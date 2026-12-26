#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# macOS offline regression test. For before/after measurements run
# python3 ios/test/run-transfer-hot-paths.py --benchmark 0e782c839130ef9bf60d7eb13ddcd121e510dc56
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

    hub, drop, clip = source('Hub.swift'), source('Drop.swift'), source('Clip.swift')
    # Use the production lookup, session reset of the ID tables, attachment byte checks
    # and part handler. Stand in for PhotoKit and the final write to UIPasteboard.
    swift = '''import Foundation
struct PHAsset {
    enum Kind { case image, video }
    let localIdentifier: String
    let mediaType: Kind
}
final class Hub {
''' + between(hub, '    private var ids:', '    private var want:') + '''
    func reset() {
''' + between(hub, '        ids.removeAll()', '        listedRoute = nil') + '''
    }
''' + between(hub, '    private func wireId(', '    // One page, newest') + '''
}
enum Drop {
''' + between(drop, '    static let maxFile =', '    static let maxPicture') + '''
    static func size(_ w: JSON, text: String) -> Int {
        struct Item { let text: String }
        let x = Item(text: text)
''' + between(drop, '            let n = ((w["file"]', '            if !batch.isEmpty') + '''
        return n
    }
    static func withinLimit(_ f: JSON) -> Bool {
        guard ''' + between(drop, 'let encoded = f["data"]', ',\n                  let bytes = Data(base64Encoded: encoded)') + ''' else { return false }
        return true
    }
    static func fits(_ f: JSON) -> Bool {
        guard ''' + between(drop, 'let size = f["size"] as? NSNumber', '            data = bytes') + '''        return true
    }
}
final class Clip {
''' + between(clip, '    private var pic:', '\n') + '''
    var received: Data?
    func receivePicture(_ png: Data, _ w: Int, _ h: Int) { received = png }
''' + between(clip, '    private func part(', '    private func receivePicture(') + '''
}
'''
    (work / 'Paths.swift').write_text(swift.replace('private ', ''))
    (work / 'Proto.swift').write_text(source('Proto.swift'))
    exe = work / 'paths'
    subprocess.run(['swiftc', '-O', '-swift-version', '5', work / 'Proto.swift', work / 'Paths.swift',
                    repo / 'ios/test/transfer-hot-paths.swift', '-o', exe], check=True)
    subprocess.run([exe, 'before' if base else 'after' if args.benchmark else 'test'], check=True)


scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-transfer-', dir=scratch) as folder:
    if args.benchmark:
        run(Path(folder), args.benchmark)
    run(Path(folder))
