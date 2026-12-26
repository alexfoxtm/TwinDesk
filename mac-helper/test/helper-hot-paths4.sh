#!/bin/sh
# TwinDesk — GPL-3.0, see LICENSE.
# Exercise CG window filtering and a stalled BLE queue without reading windows or using a radio.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .build
tmp=$(mktemp -d .build/helper-hot-paths4.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
{
cat <<'SWIFT'
import Cocoa

func fixtureWindows(_ options: CGWindowListOption, _ id: CGWindowID) -> CFArray? {
  func row(_ wid: Int, _ pid: Int, _ layer: Int, _ width: Double) -> NSDictionary {
    [kCGWindowNumber: wid, kCGWindowOwnerPID: pid, kCGWindowLayer: layer,
     kCGWindowBounds: ["X": -50.5, "Y": 20, "Width": width, "Height": 80]]
  }
  return [row(1, 9, 0, 90), row(2, 7, 3, 20), row(3, 7, 0, 40), row(4, 7, 0, 90)] as CFArray
}

enum Apps {
SWIFT
sed -n '/^  static func windows(/,/^  }/p' Sources/macshare-helper/Apps.swift |
  sed 's/CGWindowListCopyWindowInfo/fixtureWindows/'
cat <<'SWIFT'
}
let normal = Apps.windows(pids: [7])
precondition(normal.count == 1 && normal[0]["wid"] as? Int == 4 && normal[0]["x"] as? Double == -50.5)
let all = Apps.windows(pids: [7], popups: true)
precondition(all.compactMap { $0["wid"] as? Int } == [2, 4] && all[0]["popup"] as? Bool == true)

final class CBMutableCharacteristic {}
struct Central { let maximumUpdateValueLength = 20 }
final class Sink {
  var limit = 1
  var sent = [(CBMutableCharacteristic, NSData)]()
  func updateValue(_ data: Data, for chr: CBMutableCharacteristic, onSubscribedCentrals: [Central]) -> Bool {
    guard sent.count < limit else { return false }
    sent.append((chr, data as NSData))
    return true
  }
}
let id = UUID()
let sink = Sink()
var credits = [Int]()
func emit(_ message: [String: Any]) {
  precondition(message["event"] as? String == "ble.sent" && message["dev"] as? String == id.uuidString)
  credits.append(message["bytes"] as! Int)
}
final class Queue {
  let pm: Sink? = sink
  let down = CBMutableCharacteristic(), ctrl = CBMutableCharacteristic()
  var centrals = [id: Central()]
  var out = [UUID: ArraySlice<(CBMutableCharacteristic, Data)>]()
SWIFT
sed -n '/^  private func enqueue(/,/^  }/p; /^  private func pump(/,/^  }/p' Sources/macshare-helper/Ble.swift |
  sed 's/private func/func/'
cat <<'SWIFT'
}
let queue = Queue()
let packet = Data(0..<48)
queue.enqueue(dev: id.uuidString, chr: queue.down, data: packet.dropFirst(5))
queue.enqueue(dev: id.uuidString, chr: queue.ctrl, data: Data([99]))
precondition(credits == [20] && sink.sent.count == 1)
sink.limit = 4
queue.pump(id)
precondition(queue.out.isEmpty && credits == [20, 23])
precondition(sink.sent.map { $0.0 === queue.down } == [true, true, true, false])
precondition(sink.sent.map { $0.1 as Data } == [Data(5..<25), Data(25..<45), Data(45..<48), Data([99])])
print("helper window filtering and BLE backpressure: ok")
SWIFT
} > "$tmp/main.swift"
swiftc -O -swift-version 5 -warnings-as-errors "$tmp/main.swift" -o "$tmp/test"
"$tmp/test"
