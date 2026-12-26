// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// Pure geometry for a shortcut-gated portal on a shared local-display edge.
import CoreGraphics

struct PortalEdgeHit {
  let offset: Double
  let pin: CGPoint
}

struct PortalReturnStop {
  let display: CGRect
  let side: String
  let range: ClosedRange<Double>
}

struct PortalArrivalGuard {
  let side: String
  let at: Double
  var inward: Double
}

/// Accumulates inward motion away from the arrival edge on every pointer move, even during
/// cooldown or while modifiers are released, so an intentional reversal back to the same portal
/// is not blocked for the full guard window. Call it once per move, not once per rule: two
/// overlapping return rules see the same 4 pt of travel as 4 pt, not 8.
func portalAdvanceArrival(_ arrival: PortalArrivalGuard?, now t: Double, dx: Double, dy: Double,
                          guardWindow: Double) -> PortalArrivalGuard? {
  guard var a = arrival else { return nil }
  if t - a.at >= guardWindow { return nil }
  let inward: Double
  switch a.side {
  case "left": inward = dx
  case "right": inward = -dx
  case "top": inward = dy
  case "bottom": inward = -dy
  default: return nil
  }
  if inward > 0 { a.inward += inward }
  return a
}

/// True while a recent crossing or local warp still suppresses re-triggering on `side`.
/// The arrival edge is the one that stays closed: once the pointer has moved at least `minInward`
/// pt away from `arrival.side`, returning through that edge is allowed after a brief settle floor
/// (`min(cooldown, 0.04)` s) instead of waiting out the full cooldown, eliminating felt lag while
/// still preventing ping-pong loops. A different edge is not held by the arrival's cooldown. With
/// no recorded arrival every edge waits out the cooldown.
/// Only an explicit portal reversal may use this: an ordinary edge uses `ordinaryShouldSuppress`.
func portalShouldSuppress(now t: Double, lastCross: Double, cooldown: Double,
                          arrival: PortalArrivalGuard?, side: String, guardWindow: Double,
                          minInward: Double = 8) -> Bool {
  let elapsed = t - lastCross
  guard let a = arrival else { return elapsed < cooldown }
  if a.side != side { return false }
  if a.inward >= minInward {
    return elapsed < min(cooldown, 0.04)
  }
  if elapsed < cooldown || t - a.at < guardWindow { return true }
  return false
}

/// True while an ordinary edge must stay closed: the full cooldown after a crossing, then the
/// arrival guard until the pointer moved `minInward` pt away from the arrival side or `guardWindow`
/// passed. Only the arrival edge is held; a different edge may cross at once, so a flick across a
/// middle computer does not stop on every edge. With no recorded arrival every edge waits out the
/// cooldown. No short settle: that is only for an explicit portal reversal.
func ordinaryShouldSuppress(now t: Double, lastCross: Double, cooldown: Double,
                            arrival: PortalArrivalGuard?, side: String, guardWindow: Double,
                            minInward: Double = 8) -> Bool {
  let elapsed = t - lastCross
  guard let a = arrival else { return elapsed < cooldown }
  if a.side != side { return false }
  if elapsed < cooldown { return true }
  if t - a.at < guardWindow, a.inward < minInward { return true }
  return false
}

/// Whether an armed portal's stop still lies in front of an injected move. `pending` is a v1
/// Direct portal whose post-accept modifier snapshot has not arrived: the walk keeps its stop so
/// the pointer stays on the selected display instead of stepping onto a neighbor, but only the
/// walk passes `retainPending`, so a pending state never authorizes the return itself. Once the
/// snapshot is in, the flags decide: held keeps the stop, a confirmed release lets the pointer
/// continue onto the neighboring display.
func portalStopArmed(pending: Bool, requiresModifier: Bool, allowed: Bool, retainPending: Bool) -> Bool {
  if !requiresModifier || allowed { return true }
  return pending && retainPending
}

/// A local file drag counts its inward travel once per event, like a mouse move, but only when
/// it could be handed off: file drags on, the edge open, and the crossing allowed. A drag never
/// starts a portal; this only feeds the arrival guard.
func portalDragCountsArrival(capturing: Bool, edgeEnabled: Bool, dragFiles: Bool, allowed: Bool) -> Bool {
  !capturing && edgeEnabled && dragFiles && allowed
}

/// Maps a display-local offset from `source` range onto `target` range (matches shared/cursor-portals.js mapOffset).
func portalMapOffset(_ offset: Double, from source: ClosedRange<Double>, to target: ClosedRange<Double>) -> Double? {
  guard offset.isFinite, source.lowerBound.isFinite, source.upperBound.isFinite,
        target.lowerBound.isFinite, target.upperBound.isFinite,
        source.upperBound > source.lowerBound, target.upperBound > target.lowerBound else { return nil }
  let t = min(max((offset - source.lowerBound) / (source.upperBound - source.lowerBound), 0), 1)
  return target.lowerBound + t * (target.upperBound - target.lowerBound)
}

/// Exact destination 2 pt inside `side` of `display` at `offset` (matches shared/cursor-portals.js entryPoint).
func portalEntryPoint(display d: CGRect, side: String, offset: Double) -> CGPoint? {
  guard d.width >= 4, d.height >= 4, offset.isFinite else { return nil }
  let t = CGFloat(min(max(offset, 0), 1))
  let x = min(max(d.minX + t * d.width, d.minX + 2), d.maxX - 2)
  let y = min(max(d.minY + t * d.height, d.minY + 2), d.maxY - 2)
  switch side {
  case "top": return CGPoint(x: x, y: d.minY + 2)
  case "bottom": return CGPoint(x: x, y: d.maxY - 2)
  case "left": return CGPoint(x: d.minX + 2, y: y)
  case "right": return CGPoint(x: d.maxX - 2, y: y)
  default: return nil
  }
}

/// Maps a local portal hit along `sourceRange` to its destination point on `targetDisplay`.
func portalLocalDestination(offset: Double, sourceRange: ClosedRange<Double>,
                            targetDisplay: CGRect, targetSide: String,
                            targetRange: ClosedRange<Double>) -> CGPoint? {
  guard let mapped = portalMapOffset(offset, from: sourceRange, to: targetRange) else { return nil }
  return portalEntryPoint(display: targetDisplay, side: targetSide, offset: mapped)
}

// Tests the selected display and interval, not every outer edge on the same desktop side.
func portalReturnContains(_ p: CGPoint, stop: PortalReturnStop) -> Bool {
  let d = stop.display
  guard d.width >= 4, d.height >= 4, d.contains(p) else { return false }
  let vertical = stop.side == "left" || stop.side == "right"
  let edge: Bool
  switch stop.side {
  case "left": edge = p.x <= d.minX + 0.5
  case "right": edge = p.x >= d.maxX - 1.5
  case "top": edge = p.y <= d.minY + 0.5
  case "bottom": edge = p.y >= d.maxY - 1.5
  default: return false
  }
  let offset = Double(((vertical ? p.y : p.x) - (vertical ? d.minY : d.minX)) / (vertical ? d.height : d.width))
  return edge && offset >= stop.range.lowerBound && offset <= stop.range.upperBound
}

// Where along the stop's display edge p is, 0-1 of that display (the driver maps it back onto its own portal).
func portalLocalOffset(_ p: CGPoint, stop: PortalReturnStop) -> Double {
  let d = stop.display
  let vertical = stop.side == "left" || stop.side == "right"
  let t = vertical ? (p.y - d.minY) / max(1, d.height) : (p.x - d.minX) / max(1, d.width)
  return min(max(Double(t), 0), 1)
}

func portalSharedEdgeHit(from start: CGPoint, to end: CGPoint, display: CGRect, side: String,
                         range: ClosedRange<Double>, displays: @autoclosure () -> [CGRect]) -> PortalEdgeHit? {
  guard display.width >= 4, display.height >= 4, display.contains(start),
        start.x.isFinite, start.y.isFinite, end.x.isFinite, end.y.isFinite else { return nil }
  let dx = end.x - start.x, dy = end.y - start.y
  let t: CGFloat
  switch side {
  case "left": guard dx < 0, end.x < display.minX else { return nil }; t = (display.minX - start.x) / dx
  case "right": guard dx > 0, end.x >= display.maxX else { return nil }; t = (display.maxX - start.x) / dx
  case "top": guard dy < 0, end.y < display.minY else { return nil }; t = (display.minY - start.y) / dy
  case "bottom": guard dy > 0, end.y >= display.maxY else { return nil }; t = (display.maxY - start.y) / dy
  default: return nil
  }
  guard t >= 0, t <= 1 else { return nil }
  let hit = CGPoint(x: start.x + dx * t, y: start.y + dy * t)
  let vertical = side == "left" || side == "right"
  let pos = vertical ? hit.y : hit.x, lo = vertical ? display.minY : display.minX
  let len = vertical ? display.height : display.width
  let offset = Double((pos - lo) / len)
  guard offset >= range.lowerBound, (offset < range.upperBound || (range.upperBound == 1 && offset == 1)) else { return nil }
  let probe: CGPoint
  switch side {
  case "left": probe = CGPoint(x: display.minX - 0.5, y: hit.y)
  case "right": probe = CGPoint(x: display.maxX + 0.5, y: hit.y)
  case "top": probe = CGPoint(x: hit.x, y: display.minY - 0.5)
  default: probe = CGPoint(x: hit.x, y: display.maxY + 0.5)
  }
  // Only take the display snapshot lock for a crossing inside the portal's range.
  guard displays().contains(where: { $0 != display && $0.contains(probe) }) else { return nil }
  let x = min(max(hit.x, display.minX + 2), display.maxX - 2)
  let y = min(max(hit.y, display.minY + 2), display.maxY - 2)
  return PortalEdgeHit(offset: offset, pin: CGPoint(x: x, y: y))
}
