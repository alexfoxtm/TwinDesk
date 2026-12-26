#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Offline macOS parity checks. Pass --benchmark for paired thread CPU medians."""
import argparse
from pathlib import Path
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--benchmark', action='store_true')
args = parser.parse_args()
repo = Path(__file__).resolve().parents[2]
proto = repo / 'ios/TwinDesk/Core/Proto.swift'
fixture = r'''import Foundation

func oldHex(_ data: Data) -> String {
    data.map { String(format: "%02x", $0) }.joined()
}

func oldField(_ json: JSON, _ max: Int) -> String {
    String(((json["data"] as? String) ?? "").prefix(max))
}

@inline(never)
func measure<T>(_ inputs: [T], _ transform: (T) -> Data) -> (Double, [Data]) {
    let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
    let output = inputs.map(transform)
    let elapsed = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start
    return (Double(elapsed) / 1e6, output)
}

func compare<T>(_ label: String, _ inputs: [T], _ before: (T) -> Data, _ after: (T) -> Data) {
    var old = [Double](), new = [Double]()
    for i in 0...7 { // warm up once, then alternate order
        let a: (Double, [Data]), b: (Double, [Data])
        if i.isMultiple(of: 2) {
            a = measure(inputs, before)
            b = measure(inputs, after)
        } else {
            b = measure(inputs, after)
            a = measure(inputs, before)
        }
        precondition(a.1 == b.1)
        if i > 0 { old.append(a.0); new.append(b.0) }
    }
    let x = old.sorted()[3], y = new.sorted()[3]
    print("\(label) x\(inputs.count) median ms \(x) -> \(y), \(x / y)x")
}

let all = Data(UInt8.min...UInt8.max)
for data in [Data(), all, all[1..<255], Data([0, 1, 15, 16, 255])] {
    precondition(data.hex.utf8.elementsEqual(oldHex(data).utf8))
}
let fields: [JSON] = [[:], ["data": NSNull()], ["data": 42], ["data": ""],
                      ["data": "abc"], ["data": "e\u{301}🇨🇦👩🏽‍💻\r\n!"], ["data": "中文" as NSString]]
for field in fields {
    for limit in 0...32 {
        precondition(field.str("data", max: limit).utf8.elementsEqual(oldField(field, limit).utf8))
    }
}
let size = Proto.clipImagePartBytes
func part(_ byte: UInt8) -> JSON {
    let text = Data(repeating: byte, count: size).base64EncodedString()
    return decodeJSON(encodeJSON(["data": text])!)!
}
let first = part(42)
precondition(first.str("data", max: size * 2).utf8.elementsEqual(oldField(first, size * 2).utf8))
print("PASS hex bytes, slices, decoded clipboard field, character limits and non-string fallback")

if CommandLine.arguments.contains("--benchmark") {
    let inputs = (0..<4096).map { Data(repeating: UInt8(truncatingIfNeeded: $0), count: 32) }
    compare("SHA-256 + hex", inputs,
            { Data(oldHex(Proto.sha256($0)).utf8) },
            { Data(Proto.sha256($0).hex.utf8) })
    let parts = (0..<(Proto.clipImageMaxBytes / size)).map { part(UInt8($0)) }
    compare("clipboard field + Base64 decode", parts,
            { Data(base64Encoded: oldField($0, size * 2))! },
            { Data(base64Encoded: $0.str("data", max: size * 2))! })
}
'''
scratch = Path.home() / 'orca/tmp'
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-proto-', dir=scratch) as folder:
    main = Path(folder) / 'main.swift'
    exe = Path(folder) / 'proto-test'
    main.write_text(fixture)
    subprocess.run(['xcrun', 'swiftc', '-O', '-swift-version', '6', '-warnings-as-errors',
                    proto, main, '-o', exe], check=True)
    subprocess.run([exe] + (['--benchmark'] if args.benchmark else []), check=True)
