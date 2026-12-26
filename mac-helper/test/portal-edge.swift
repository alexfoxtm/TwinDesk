// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// Run: swiftc -o "$TMPDIR/portal-edge" Sources/macshare-helper/PortalEdge.swift Sources/macshare-helper/Screens.swift test/portal-edge.swift && "$TMPDIR/portal-edge"
import CoreGraphics

// Stand in for WindowServer so a virtual display can change mid-read without touching the desktop.
private var reconfigure: CGDisplayReconfigurationCallBack?
private var virtual: CGRect?
private var listReads = 0
private var removeDuringRead = false

func CGDisplayRegisterReconfigurationCallback(_ callback: CGDisplayReconfigurationCallBack?,
                                              _ context: UnsafeMutableRawPointer?) -> CGError {
  precondition(reconfigure == nil)
  reconfigure = callback
  return .success
}

func CGGetActiveDisplayList(_ limit: UInt32, _ ids: UnsafeMutablePointer<CGDirectDisplayID>?,
                            _ count: UnsafeMutablePointer<UInt32>?) -> CGError {
  listReads += 1
  count?.pointee = virtual == nil ? 1 : 2
  if limit >= 1 { ids?[0] = 1 }
  if limit >= 2 { ids?[1] = 2 }
  return .success
}

func CGDisplayMirrorsDisplay(_ id: CGDirectDisplayID) -> CGDirectDisplayID { kCGNullDirectDisplay }

func CGDisplayBounds(_ id: CGDirectDisplayID) -> CGRect {
  if id == 1 { return CGRect(x: 0, y: 0, width: 100, height: 100) }
  let rect = virtual!
  if removeDuringRead {
    virtual = nil
    reconfigure?(2, .removeFlag, nil)
  }
  return rect
}

@main
struct PortalEdgeTest {
  static func main() {
    let source = CGRect(x: 100, y: 100, width: 100, height: 100)
    let left = CGRect(x: 0, y: 100, width: 100, height: 100)
    let right = CGRect(x: 200, y: 100, width: 100, height: 100)
    let top = CGRect(x: 100, y: 0, width: 100, height: 100)
    let bottom = CGRect(x: 100, y: 200, width: 100, height: 100)
    let displays = [source, left, right, top, bottom]
    func hit(_ from: CGPoint, _ to: CGPoint, _ side: String, _ range: ClosedRange<Double> = 0...1,
             _ neighbors: [CGRect]? = nil) -> PortalEdgeHit? {
      portalSharedEdgeHit(from: from, to: to, display: source, side: side, range: range, displays: neighbors ?? displays)
    }
    let l = hit(CGPoint(x: 120, y: 150), CGPoint(x: 70, y: 150), "left")!
    precondition(l.offset == 0.5 && l.pin == CGPoint(x: 102, y: 150))
    let r = hit(CGPoint(x: 180, y: 150), CGPoint(x: 220, y: 150), "right")!
    precondition(r.offset == 0.5 && r.pin == CGPoint(x: 198, y: 150))
    let t = hit(CGPoint(x: 150, y: 130), CGPoint(x: 150, y: 40), "top")!
    precondition(t.offset == 0.5 && t.pin == CGPoint(x: 150, y: 102))
    let b = hit(CGPoint(x: 150, y: 190), CGPoint(x: 150, y: 230), "bottom")!
    precondition(b.offset == 0.5 && b.pin == CGPoint(x: 150, y: 198))
    precondition(hit(CGPoint(x: 120, y: 150), CGPoint(x: 70, y: 150), "left", 0...0.5) == nil)
    precondition(hit(CGPoint(x: 120, y: 150), CGPoint(x: 70, y: 150), "left", 0.5...1) != nil)
    precondition(hit(CGPoint(x: 120, y: 150), CGPoint(x: 110, y: 150), "left") == nil)
    precondition(hit(CGPoint(x: 70, y: 150), CGPoint(x: 120, y: 150), "left") == nil)
    precondition(hit(CGPoint(x: 120, y: 150), CGPoint(x: 70, y: 150), "left", 0...1, [source]) == nil)
    precondition(hit(CGPoint(x: 150, y: 150), CGPoint(x: 500, y: 250), "right") != nil, "fast diagonal crosses")
    let stop = PortalReturnStop(display: source, side: "bottom", range: 0.25...0.75)
    precondition(portalReturnContains(CGPoint(x: 150, y: 199), stop: stop), "return stops at the shared destination edge")
    precondition(!portalReturnContains(CGPoint(x: 110, y: 199), stop: stop), "outside the destination range stays local")
    precondition(!portalReturnContains(CGPoint(x: 150, y: 198), stop: stop), "not yet at the edge")
    precondition(!portalReturnContains(CGPoint(x: 150, y: 200), stop: stop), "not on the selected display")
    let start = CGPoint(x: 150, y: 180), toNeighbor = CGPoint(x: 150, y: 250)
    precondition(Screens.walk(from: start, to: toNeighbor, stops: [], portalStops: [stop], displays: displays) == CGPoint(x: 150, y: 199),
                 "injected movement stops at the selected occupied edge for a shortcut-free return")
    precondition(Screens.walk(from: start, to: toNeighbor, stops: [], displays: displays) == toNeighbor,
                 "without an active portal the same move goes to the local display")
    let outsideStart = CGPoint(x: 110, y: 180), outsideTarget = CGPoint(x: 110, y: 250)
    precondition(Screens.walk(from: outsideStart, to: outsideTarget, stops: [], portalStops: [stop], displays: displays) == outsideTarget,
                 "outside the configured interval movement reaches the local display")
    precondition(abs(portalLocalOffset(CGPoint(x: 125, y: 199), stop: stop) - 0.25) < 0.0001, "a quarter along the display, for the driver")
    let otherStop = PortalReturnStop(display: left, side: "bottom", range: 0...1)
    precondition(Screens.walk(from: start, to: toNeighbor, stops: [], portalStops: [otherStop], displays: displays) == toNeighbor,
                 "a portal on another display must not stop this one")

    // Local portal destination mapping: left monitor outer left edge -> right monitor outer right edge.
    let extLeft = CGRect(x: -1920, y: 0, width: 1920, height: 1080)
    let extRight = CGRect(x: 1512, y: 0, width: 1920, height: 1080)
    let dest = portalLocalDestination(offset: 0.4, sourceRange: 0...1, targetDisplay: extRight, targetSide: "right", targetRange: 0...1)!
    precondition(abs(dest.x - 3430) < 0.001 && abs(dest.y - 432) < 0.001, "maps outer left edge to outer right edge preserving offset")
    let mapped = portalMapOffset(0.5, from: 0.25...0.75, to: 0.5...1.0)!
    precondition(abs(mapped - 0.75) < 0.0001, "sub-range offset mapping")
    precondition(portalLocalDestination(offset: Double.nan, sourceRange: 0...1, targetDisplay: extLeft, targetSide: "left", targetRange: 0...1) == nil)
    precondition(portalEntryPoint(display: CGRect(x: 0, y: 0, width: 2, height: 2), side: "left", offset: 0.5) == nil)

    // Arrival guard and cooldown prevent immediate re-triggering (no ping-pong after a local warp).
    let guardAt = PortalArrivalGuard(side: "right", at: 10.0, inward: 0.0)
    precondition(portalShouldSuppress(now: 10.05, lastCross: 10.0, cooldown: 0.25, arrival: guardAt, side: "right", guardWindow: 0.5),
                 "suppressed during cooldown on destination edge")
    precondition(!portalShouldSuppress(now: 10.05, lastCross: 10.0, cooldown: 0.25, arrival: guardAt, side: "left", guardWindow: 0.5),
                 "a different edge is not held for the portal cooldown")
    precondition(portalShouldSuppress(now: 10.05, lastCross: 10.0, cooldown: 0.25, arrival: nil, side: "left", guardWindow: 0.5),
                 "with no recorded arrival every edge waits out the cooldown")
    precondition(portalShouldSuppress(now: 10.30, lastCross: 10.0, cooldown: 0.25, arrival: guardAt, side: "right", guardWindow: 0.5),
                 "still suppressed on arrival side within guard window before moving inward")
    precondition(!portalShouldSuppress(now: 10.30, lastCross: 10.0, cooldown: 0.25, arrival: guardAt, side: "left", guardWindow: 0.5),
                 "other sides allowed once cooldown passes")
    let movedIn = PortalArrivalGuard(side: "right", at: 10.0, inward: 8.0)
    precondition(!portalShouldSuppress(now: 10.30, lastCross: 10.0, cooldown: 0.25, arrival: movedIn, side: "right", guardWindow: 0.5),
                 "allowed on arrival side once pointer moved at least 8 pt inward")
    precondition(!portalShouldSuppress(now: 10.60, lastCross: 10.0, cooldown: 0.25, arrival: guardAt, side: "right", guardWindow: 0.5),
                 "allowed once guard window expires")

    // Hold-key / local portal fluidity: inward movement during cooldown lets the user return
    // straight back without waiting 250-500 ms, while residual outward flicks still cannot ping-pong.
    var localArr: PortalArrivalGuard? = PortalArrivalGuard(side: "left", at: 20.0, inward: 0.0)
    // Outward residual motion toward the arrival edge ("left": dx < 0) does not advance inward distance.
    localArr = portalAdvanceArrival(localArr, now: 20.02, dx: -15, dy: 0, guardWindow: 0.5)
    precondition(localArr?.inward == 0.0, "outward motion must not unlock arrival guard")
    precondition(portalShouldSuppress(now: 20.08, lastCross: 20.0, cooldown: 0.25, arrival: localArr, side: "left", guardWindow: 0.5),
                 "no ping-pong without inward motion")
    // Inward motion during the first 50 ms (still inside the 250 ms cooldown) IS recorded.
    localArr = portalAdvanceArrival(localArr, now: 20.03, dx: 10, dy: 0, guardWindow: 0.5)
    precondition(localArr?.inward == 10.0, "inward motion is tracked during cooldown")
    precondition(portalShouldSuppress(now: 20.02, lastCross: 20.0, cooldown: 0.25, arrival: localArr, side: "left", guardWindow: 0.5),
                 "brief settle floor still suppresses same-frame events")
    precondition(!portalShouldSuppress(now: 20.08, lastCross: 20.0, cooldown: 0.25, arrival: localArr, side: "left", guardWindow: 0.5),
                 "immediate reversal back through arrival edge succeeds without felt cooldown")
    precondition(!portalShouldSuppress(now: 20.08, lastCross: 20.0, cooldown: 0.25, arrival: localArr, side: "right", guardWindow: 0.5),
                 "a different edge is not held for the portal cooldown")
    precondition(!portalShouldSuppress(now: 20.035, lastCross: 20.0, cooldown: 0.03, arrival: localArr, side: "left", guardWindow: 0.5),
                 "a shorter custom cooldown is respected after inward motion")
    precondition(portalAdvanceArrival(localArr, now: 20.6, dx: 0, dy: 0, guardWindow: 0.5) == nil,
                 "arrival guard clears after guardWindow")

    // An ordinary edge never takes the portal settle: full cooldown first, then the arrival guard.
    let ordinaryArrival = PortalArrivalGuard(side: "left", at: 40.0, inward: 12.0)
    precondition(ordinaryShouldSuppress(now: 40.08, lastCross: 40.0, cooldown: 0.25, arrival: ordinaryArrival, side: "left", guardWindow: 0.5),
                 "ordinary edge keeps the full cooldown after inward travel")
    precondition(!ordinaryShouldSuppress(now: 40.301, lastCross: 40.0, cooldown: 0.25, arrival: ordinaryArrival, side: "left", guardWindow: 0.5),
                 "ordinary edge crosses after its cooldown")
    let flickArrival = PortalArrivalGuard(side: "left", at: 40.0, inward: 0.0)
    precondition(ordinaryShouldSuppress(now: 40.251, lastCross: 40.0, cooldown: 0.25, arrival: flickArrival, side: "left", guardWindow: 0.5),
                 "ordinary edge holds a flick without enough inward movement")
    precondition(!ordinaryShouldSuppress(now: 40.501, lastCross: 40.0, cooldown: 0.25, arrival: flickArrival, side: "left", guardWindow: 0.5),
                 "ordinary guard expires at its window")
    // During the cooldown only the arrival edge waits, so a flick across a middle computer does not
    // stop on every edge. Inward travel does not shorten an ordinary edge's cooldown.
    let midArrival = PortalArrivalGuard(side: "left", at: 40.0, inward: 0.0)
    precondition(ordinaryShouldSuppress(now: 40.05, lastCross: 40.0, cooldown: 0.25, arrival: midArrival, side: "left", guardWindow: 0.5),
                 "the arrival edge stays closed during the cooldown")
    precondition(!ordinaryShouldSuppress(now: 40.05, lastCross: 40.0, cooldown: 0.25, arrival: midArrival, side: "right", guardWindow: 0.5),
                 "a different edge is allowed at once")
    let midMovedIn = PortalArrivalGuard(side: "left", at: 40.0, inward: 12.0)
    precondition(ordinaryShouldSuppress(now: 40.05, lastCross: 40.0, cooldown: 0.25, arrival: midMovedIn, side: "left", guardWindow: 0.5),
                 "inward travel does not shorten the arrival edge's ordinary cooldown")
    precondition(!ordinaryShouldSuppress(now: 40.05, lastCross: 40.0, cooldown: 0.25, arrival: midMovedIn, side: "right", guardWindow: 0.5),
                 "a different edge is allowed at once even after inward travel")
    precondition(ordinaryShouldSuppress(now: 40.05, lastCross: 40.0, cooldown: 0.25, arrival: nil, side: "right", guardWindow: 0.5),
                 "with no recorded arrival every edge waits out the cooldown")
    // One 4 pt move is 4 pt for every overlapping rule that reads the same guard.
    var shared: PortalArrivalGuard? = PortalArrivalGuard(side: "left", at: 50.0, inward: 0)
    shared = portalAdvanceArrival(shared, now: 50.01, dx: 4, dy: 0, guardWindow: 0.5)
    precondition(shared?.inward == 4.0, "one move is counted once, not once per rule")
    // A local file drag counts only when it could be handed off; it never starts a portal.
    precondition(portalDragCountsArrival(capturing: false, edgeEnabled: true, dragFiles: true, allowed: true),
                 "an eligible file drag counts its inward travel")
    precondition(!portalDragCountsArrival(capturing: false, edgeEnabled: true, dragFiles: false, allowed: true),
                 "a drag with file drags off does not count")
    precondition(!portalDragCountsArrival(capturing: true, edgeEnabled: true, dragFiles: true, allowed: true),
                 "a drag while capturing does not count")
    precondition(!portalDragCountsArrival(capturing: false, edgeEnabled: true, dragFiles: true, allowed: false),
                 "a blocked crossing does not count")
    // A v1 Direct portal waiting for the first post-accept snapshot: the stop stays in front of the
    // pointer so it cannot step onto the display below, but the same pending state never authorizes
    // the return. The snapshot decides: held keeps the stop, a confirmed release lets the move go.
    precondition(portalStopArmed(pending: true, requiresModifier: true, allowed: false, retainPending: true),
                 "a pending snapshot keeps the portal stop for the walk")
    precondition(!portalStopArmed(pending: true, requiresModifier: true, allowed: false, retainPending: false),
                 "a pending snapshot never authorizes the return")
    precondition(portalStopArmed(pending: false, requiresModifier: true, allowed: true, retainPending: false),
                 "the held snapshot can return")
    precondition(!portalStopArmed(pending: false, requiresModifier: true, allowed: false, retainPending: true),
                 "a confirmed release lets the pointer continue onto the neighbor")
    precondition(portalStopArmed(pending: true, requiresModifier: false, allowed: false, retainPending: false),
                 "without a required key the stop stays as before")
    let upper = CGRect(x: 0, y: 0, width: 100, height: 100), lower = CGRect(x: 0, y: 100, width: 100, height: 100)
    let stacked = [upper, lower]
    let bottomStop = PortalReturnStop(display: upper, side: "bottom", range: 0...1)
    var held = CGPoint(x: 50, y: 98)
    held = Screens.walk(from: held, to: CGPoint(x: 50, y: held.y - 12), stops: [], portalStops: [bottomStop], displays: stacked)
    precondition(held == CGPoint(x: 50, y: 86), "inward travel stays on the selected display")
    held = Screens.walk(from: held, to: CGPoint(x: 50, y: held.y + 16), stops: [], portalStops: [bottomStop], displays: stacked)
    precondition(held == CGPoint(x: 50, y: 99), "a pending stop holds the pointer at the shared edge")
    held = Screens.walk(from: held, to: CGPoint(x: 50, y: held.y + 9), stops: [], portalStops: [bottomStop], displays: stacked)
    precondition(held == CGPoint(x: 50, y: 99), "continued pushing stays on the selected display")
    let released = Screens.walk(from: held, to: CGPoint(x: 50, y: held.y + 9), stops: [], portalStops: [], displays: stacked)
    precondition(released == CGPoint(x: 50, y: 108), "a confirmed release continues onto the display below")
    precondition(Screens.displays().count == 1 && !Screens.isActive(2))
    virtual = right
    reconfigure?(2, .addFlag, nil)
    precondition(Screens.bounds(of: 2) == right && Screens.displays().last == right)
    virtual = bottom
    reconfigure?(2, [.movedFlag, .setModeFlag], nil)
    precondition(Screens.bounds(of: 2) == bottom && Screens.displays().last == bottom)
    precondition(listReads == 6, "one count and one enumeration per configuration")
    removeDuringRead = true
    reconfigure?(2, .setModeFlag, nil)
    precondition(Screens.bounds(of: 2) == nil && Screens.displays().count == 1,
                 "a raced read cannot resurrect a removed display")
    print("shared-edge portal geometry: ok")
  }
}
