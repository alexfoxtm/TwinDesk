// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// The production edge/portal wiring: Capture.swift's own arrival guard and push path, driven with
// synthetic moves (no OS event is posted). Run from mac-helper/, once per helper build:
//   swiftc -o /tmp/portal-arrival-wiring Sources/macshare-helper/Capture.swift \
//     Sources/macshare-helper/{PortalEdge,Screens,PortalDeadline,KeyCodes,SyntheticMods}.swift \
//     Sources/macshare-helper/{CrossingModifier,PortalReturnChord,EmergencyShortcut,EmergencyInputGate}.swift \
//     Sources/macshare-helper/{FullscreenGuard,ModSettle,InputSourceShortcut}.swift \
//     test/portal-arrival-wiring.swift && /tmp/portal-arrival-wiring
//   The same command with -D MULTI before -o and a different output name runs the Multi-device
//   helper's shapes: several watched edges and several overlapping return rules.
import Cocoa

// ---- The few surrounding services Capture.swift calls, stubbed: no window, no tap, no input. ----

let writerQueue = DispatchQueue(label: "portal-arrival-wiring.writer")
var emitted: [[String: Any]] = []
func emit(_ obj: [String: Any]) { emitted.append(obj) }
func log(_ s: String) {}

let injectedMark: Int64 = 0x7477_6E64

final class Flash {
  static let shared = Flash()
  func arrive(at p: CGPoint, side: String?) {}
  func leave(at p: CGPoint, side: String) {}
}

final class WindowGrab {
  static let shared = WindowGrab()
  var activeWindowID: Int = 0
  var pid: Int = 0
  var grabbing = false
  var upPending = false
  func take(keepUp: Bool) -> Int { 0 }
  func tryGrab(at p: CGPoint, flags: UInt64) -> Bool { false }
  func up() {}
  func move(to p: CGPoint) {}
}

final class DragIn {
  static let shared = DragIn()
  var active = false
  func swallowLocalDrag(at p: CGPoint) {}
  func cancel() {}
  func expectHome() {}
}

final class Injector {
  var heldButtons: Set<Int> = []
  func releaseAll() {}
}
let injector = Injector()

enum Shake { static func feed(_ dx: Double, _ dy: Double) {} }

// InputSourceShortcut.shouldSwitch(heldKinds:) links against InputSources.selectableCount().
enum InputSources { static func selectableCount() -> Int { 2 } }

// ---- Harness ----

var failures = 0
func expect(_ condition: Bool, _ what: String) {
  if !condition {
    failures += 1
    FileHandle.standardError.write(Data("portal-arrival-wiring: \(what)\n".utf8))
  }
}
func sleep(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }
func returns() -> Int { emitted.filter { $0["event"] as? String == "return" }.count }

// The guard Capture keeps is private; Mirror reads the stored value without a production hook.
// It is the recorded inward travel, so a move counted once per rule would read 8 after 4 pt.
func arrivalInward() -> Double {
  for child in Mirror(reflecting: c).children where child.label == "arrival" {
    if let guardValue = child.value as? PortalArrivalGuard { return guardValue.inward }
  }
  return -1
}

func inwardDelta(_ side: String) -> (Double, Double) {
  switch side {
  case "left": return (10, 0)
  case "right": return (-10, 0)
  case "top": return (0, 10)
  default: return (0, -10)
  }
}

// An outer edge of a real active display, found rather than assumed: the ordinary edge path asks
// Screens.isOuterEdge just as it does in use.
func outerEdgePoint() -> (CGPoint, String)? {
  for d in Screens.displays() {
    let candidates: [(String, CGPoint)] = [
      ("right", CGPoint(x: d.maxX - 1, y: d.midY)),
      ("left", CGPoint(x: d.minX + 0.5, y: d.midY)),
      ("bottom", CGPoint(x: d.midX, y: d.maxY - 1)),
      ("top", CGPoint(x: d.midX, y: d.minY + 0.5)),
    ]
    for (side, p) in candidates where Screens.isOuterEdge(p, side: side) { return (p, side) }
  }
  return nil
}

let c = Capture.shared

@main
struct PortalArrivalWiring {
  static func main() {
#if MULTI
    multiDevice()
#else
    direct()
#endif
    if failures > 0 { exit(1) }
    print("portal arrival wiring: ok")
  }

#if MULTI
  // Multi-device: several return rules can overlap on one edge, and the arrival guard is advanced
  // once per pointer event, before the rule loop, so both rules read the same travel.
  static func multiDevice() {
    let mainBounds = CGDisplayBounds(CGMainDisplayID())
    let portalPoint = CGPoint(x: mainBounds.maxX - 1, y: mainBounds.midY)
    let center = CGPoint(x: mainBounds.midX, y: mainBounds.midY)
    let rule = Capture.PortalReturn(display: CGMainDisplayID(), side: "right", from: 0, to: 1)
    c.takeBack = false // armReturn must not start the local take-back watch
    c.remoteCrossingFlags = [.maskCommand] // a return with the crossing modifier held pushes without resistance
    func arm() {
      c.configure(sides: ["right"], resistance: 120, edgeEnabled: true, keyboard: true, dragFiles: true,
                  hotkey: "AltRight", cooldown: 0.25)
      c.arrived(side: "right")
      c.armReturn(on: true, sides: ["right"], resistance: 120)
      c.portalReturns = [rule, rule] // two overlapping rules on the same edge
    }
    func drag(_ dx: Double) {
      guard let e = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged,
                            mouseCursorPosition: center, mouseButton: .left) else {
        expect(false, "could not build an in-memory drag event")
        return
      }
      e.setDoubleValueField(.mouseEventDeltaX, value: dx)
      _ = c.handle(.leftMouseDragged, e)
    }

    // ---- 1. One injected move is counted once, however many rules read it ----

    arm()
    var before = returns()
    expect(arrivalInward() == 0, "the arrival guard starts at 0 pt")
    c.checkReturn(portalPoint, dx: -4, dy: 0, flags: [])
    expect(arrivalInward() == 4, "one 4 pt move is recorded as 4 pt for two overlapping rules, not 8")
    sleep(0.06)
    c.checkReturn(portalPoint, dx: 5, dy: 0, flags: [])
    expect(returns() == before, "one 4 pt move does not settle the portal return")
    c.checkReturn(portalPoint, dx: -4, dy: 0, flags: [])
    expect(arrivalInward() == 8, "the second 4 pt move brings the recorded travel to 8 pt")
    sleep(0.06)
    c.checkReturn(portalPoint, dx: 5, dy: 0, flags: [])
    expect(returns() == before + 1, "8 pt inward settles the explicit portal return")

    // ---- 2. A local file drag counts its inward travel once per event too ----

    arm()
    before = returns()
    drag(-4)
    expect(arrivalInward() == 4, "one 4 pt drag event is 4 pt with two overlapping rules")
    sleep(0.06)
    c.checkReturn(portalPoint, dx: 5, dy: 0, flags: [])
    expect(returns() == before, "one drag event does not settle the portal return")
    drag(-4)
    expect(arrivalInward() == 8, "a second drag event adds its own 4 pt")
    sleep(0.06)
    c.checkReturn(portalPoint, dx: 5, dy: 0, flags: [])
    expect(returns() == before + 1, "two drag events reach 8 pt and settle")

    // A drag that could not be handed off (file drags off) adds nothing.
    c.configure(sides: ["right"], resistance: 120, edgeEnabled: true, keyboard: true, dragFiles: false,
                hotkey: "AltRight", cooldown: 0.25)
    c.arrived(side: "right")
    c.armReturn(on: true, sides: ["right"], resistance: 120)
    c.portalReturns = [rule, rule]
    drag(-4)
    expect(arrivalInward() == 0, "a drag with file drags off counts no inward travel")
  }
#else
  static func direct() {

  // ---- 1. An explicit portal return settles early only after deliberate inward travel ----

  let mainBounds = CGDisplayBounds(CGMainDisplayID())
  let portalPoint = CGPoint(x: mainBounds.maxX - 1, y: mainBounds.midY)
  c.remoteCrossingFlags = [.maskCommand] // a return with the crossing modifier held pushes without resistance
  c.arrived(side: "right")
  c.armReturn(on: true, side: "right", resistance: 120)
  c.portalReturn = Capture.PortalReturn(display: CGMainDisplayID(), side: "right", from: 0, to: 1)

  var before = returns()
  c.checkReturn(portalPoint, dx: -4, dy: 0, flags: [])
  sleep(0.06)
  c.checkReturn(portalPoint, dx: 5, dy: 0, flags: [])
  expect(returns() == before, "a portal return keeps the cooldown without deliberate inward travel")
  c.checkReturn(portalPoint, dx: -4, dy: 0, flags: [])
  sleep(0.06)
  c.checkReturn(portalPoint, dx: 5, dy: 0, flags: [])
  expect(returns() == before + 1, "8 pt inward lets the explicit portal return settle early")

  // ---- 2. An ordinary edge keeps the full 250 ms cooldown, inward travel or not ----

  if let (edgePoint, side) = outerEdgePoint() {
    let (ix, iy) = inwardDelta(side)
    c.portalReturn = nil
    c.remoteCrossingFlags = []
    c.takeBack = false // armReturn must not start the local take-back watch
    c.arrived(side: side)
    c.armReturn(on: true, side: side, resistance: 0)
    c.checkReturn(edgePoint, dx: ix, dy: iy, flags: [])
    sleep(0.06)
    before = returns()
    c.checkReturn(edgePoint, dx: -ix, dy: -iy, flags: [])
    expect(returns() == before, "an ordinary edge keeps the full cooldown after inward travel")
    sleep(0.25)
    c.checkReturn(edgePoint, dx: -ix, dy: -iy, flags: [])
    expect(returns() == before + 1, "the ordinary edge crosses once its 250 ms cooldown has passed")
  } else {
    expect(false, "no outer display edge to drive the ordinary edge path")
  }

  // ---- 3. A local file drag counts its inward travel once per event ----

  c.takeBack = true
  c.configure(side: "right", resistance: 120, edgeEnabled: true, keyboard: true, dragFiles: true,
              hotkey: "AltRight", cooldown: 0.25)
  c.arrived(side: "right")
  c.remoteCrossingFlags = [.maskCommand]
  c.armReturn(on: true, side: "right", resistance: 120)
  c.portalReturn = Capture.PortalReturn(display: CGMainDisplayID(), side: "right", from: 0, to: 1)
  let center = CGPoint(x: mainBounds.midX, y: mainBounds.midY)
  func drag(_ dx: Double) {
    guard let e = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged,
                          mouseCursorPosition: center, mouseButton: .left) else {
      expect(false, "could not build an in-memory drag event")
      return
    }
    e.setDoubleValueField(.mouseEventDeltaX, value: dx)
    _ = c.handle(.leftMouseDragged, e)
  }
  before = returns()
  drag(-4)
  sleep(0.06)
  c.checkReturn(portalPoint, dx: 5, dy: 0, flags: [])
  expect(returns() == before, "one 4 pt drag event is 4 pt, not 8")
  drag(-4)
  sleep(0.06)
  c.checkReturn(portalPoint, dx: 5, dy: 0, flags: [])
  expect(returns() == before + 1, "a second drag event adds its own 4 pt")

  // A drag that could not be handed off (file drags off) adds nothing.
  c.configure(side: "right", resistance: 120, edgeEnabled: true, keyboard: true, dragFiles: false,
              hotkey: "AltRight", cooldown: 0.25)
  c.arrived(side: "right")
  c.armReturn(on: true, side: "right", resistance: 120)
  c.portalReturn = Capture.PortalReturn(display: CGMainDisplayID(), side: "right", from: 0, to: 1)
  before = returns()
  drag(-4)
  sleep(0.06)
  c.checkReturn(portalPoint, dx: 5, dy: 0, flags: [])
  expect(returns() == before, "a drag with file drags off counts no inward travel")
  }
#endif
}
