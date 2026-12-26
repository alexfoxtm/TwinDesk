// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Desktop geometry for KVM: outer edges, offsets along the crossing side,
// where to land the pointer, and clamping moves to the desktop. Global CG coordinates
// (top-left origin, points).
import AppKit
import os

enum Screens {
  // One published value. A pointer sample retains this instead of copying a dictionary of rects.
  private final class Snapshot {
    let rects: [CGRect] // desktop geometry excludes mirrors
    let active: [CGRect] // in CG order, including mirrors, for fullscreen detection
    let ids: [CGDirectDisplayID]
    let idRects: [CGRect]

    init() {
      rects = []
      active = []
      ids = []
      idRects = []
    }

    init<S: Sequence>(displayIDs: S) where S.Element == CGDirectDisplayID {
      var ids: [CGDirectDisplayID] = []
      var idRects: [CGRect] = []
      var rects: [CGRect] = []
      var active: [CGRect] = []
      for id in displayIDs {
        let rect = CGDisplayBounds(id)
        ids.append(id)
        idRects.append(rect)
        active.append(rect)
        if CGDisplayMirrorsDisplay(id) == kCGNullDirectDisplay { rects.append(rect) }
      }
      self.ids = ids
      self.idRects = idRects
      self.rects = rects
      self.active = active
    }

    // Last match wins, matching the dictionary this list replaced.
    func bounds(of id: CGDirectDisplayID) -> CGRect? {
      var found: CGRect?
      var i = 0
      let n = ids.count
      while i < n {
        if ids[i] == id { found = idRects[i] }
        i += 1
      }
      return found
    }
  }

  private struct Store {
    var cache: Snapshot?
    var revision: UInt64 = 0
  }

  private static let lock = OSAllocatedUnfairLock(initialState: Store())
  static var generation: UInt64 { lock.withLock { $0.revision } }

  private static let observe: Void = {
    if CGDisplayRegisterReconfigurationCallback({ _, _, _ in Screens.invalidate() }, nil) != .success {
      _ = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification,
                                                  object: nil, queue: nil) { _ in Screens.invalidate() }
    }
  }()

  static func invalidate() {
    lock.withLock { state in
      state.revision &+= 1
      state.cache = nil
    }
  }

  static func displays() -> [CGRect] {
    _ = observe
    if let rects = lock.withLock({ $0.cache?.rects }) { return rects }
    return snapshot().rects
  }

  static func activeDisplays() -> [CGRect] {
    _ = observe
    if let active = lock.withLock({ $0.cache?.active }) { return active }
    return snapshot().active
  }

  static func bounds(of id: CGDirectDisplayID) -> CGRect? {
    _ = observe
    let hit: CGRect?? = lock.withLock { state in
      guard let cache = state.cache else { return nil }
      return .some(cache.bounds(of: id))
    }
    if let hit { return hit }
    return snapshot().bounds(of: id)
  }

  static func isActive(_ id: CGDirectDisplayID) -> Bool { bounds(of: id) != nil }

  private static func snapshot() -> Snapshot {
    _ = observe
    while true {
      let (cached, version) = lock.withLock { ($0.cache, $0.revision) }
      if let cached { return cached }
      // Never hold the lock across CG calls. Discard a read raced by a reconfiguration.
      guard let fresh = readDisplays() else { return Snapshot() }
      if lock.withLock({ state -> Bool in
        guard version == state.revision else { return false }
        state.cache = fresh
        return true
      }) { return fresh }
    }
  }

  private static func readDisplays() -> Snapshot? {
    var count: UInt32 = 0
    guard CGGetActiveDisplayList(0, nil, &count) == .success, count > 0 else { return nil }
    var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
    guard CGGetActiveDisplayList(count, &ids, &count) == .success, count > 0 else { return nil }
    return Snapshot(displayIDs: ids.prefix(Int(count)))
  }

  static func union(_ ds: [CGRect] = displays()) -> CGRect {
    ds.reduce(CGRect.null) { $0.union($1) }
  }

  private static func containing(_ p: CGPoint, _ ds: [CGRect]) -> CGRect? {
    ds.first { p.x >= $0.minX && p.x < $0.maxX && p.y >= $0.minY && p.y < $0.maxY }
  }

  /// True when `p` sits on `side`'s edge of its display (within ~1 pt) and no other display
  /// continues past that edge at that point.
  static func isOuterEdge(_ p: CGPoint, side: String, margin: CGFloat = 0) -> Bool {
    isOuterEdge(p, side: side, displays: displays(), margin: margin)
  }

  private static func isOuterEdge(_ p: CGPoint, side: String, displays ds: [CGRect], margin: CGFloat = 0) -> Bool {
    guard let d = containing(p, ds) else { return false }
    let tol: CGFloat = 1.5 + margin
    switch side {
    case "right":
      return p.x >= d.maxX - tol && !ds.contains { abs($0.minX - d.maxX) < 1 && p.y >= $0.minY && p.y < $0.maxY }
    case "left":
      return p.x <= d.minX + tol - 1 && !ds.contains { abs($0.maxX - d.minX) < 1 && p.y >= $0.minY && p.y < $0.maxY }
    case "bottom":
      return p.y >= d.maxY - tol && !ds.contains { abs($0.minY - d.maxY) < 1 && p.x >= $0.minX && p.x < $0.maxX }
    case "top":
      return p.y <= d.minY + tol - 1 && !ds.contains { abs($0.maxY - d.minY) < 1 && p.x >= $0.minX && p.x < $0.maxX }
    default:
      return false
    }
  }

  /// 0–1 position of `p` along `side`, measured on the bounding box of all displays.
  static func offset(_ p: CGPoint, side: String) -> Double {
    let u = union()
    let v = (side == "left" || side == "right") ? (p.y - u.minY) / max(1, u.height) : (p.x - u.minX) / max(1, u.width)
    return Double(min(max(v, 0), 1))
  }

  /// A point 2 pt inside `side`'s outer edge at `offset` (or the main display's centre).
  static func edgePoint(side: String?, offset: Double?) -> CGPoint {
    let ds = displays()
    guard let side = side, let off = offset, !ds.isEmpty else {
      let m = CGDisplayBounds(CGMainDisplayID())
      return CGPoint(x: m.midX, y: m.midY)
    }
    let u = union(ds)
    let o = CGFloat(min(max(off, 0), 1))
    if side == "left" || side == "right" {
      var y = u.minY + o * u.height
      var cands = ds.filter { y >= $0.minY && y < $0.maxY }
      if cands.isEmpty, let near = ds.min(by: { dist(y, $0.minY, $0.maxY) < dist(y, $1.minY, $1.maxY) }) {
        cands = [near]
        y = min(max(y, near.minY), near.maxY - 1)
      }
      let d = side == "right" ? cands.max { $0.maxX < $1.maxX }! : cands.min { $0.minX < $1.minX }!
      return CGPoint(x: side == "right" ? d.maxX - 2 : d.minX + 2, y: min(max(y, d.minY + 1), d.maxY - 2))
    } else {
      var x = u.minX + o * u.width
      var cands = ds.filter { x >= $0.minX && x < $0.maxX }
      if cands.isEmpty, let near = ds.min(by: { dist(x, $0.minX, $0.maxX) < dist(x, $1.minX, $1.maxX) }) {
        cands = [near]
        x = min(max(x, near.minX), near.maxX - 1)
      }
      let d = side == "bottom" ? cands.max { $0.maxY < $1.maxY }! : cands.min { $0.minY < $1.minY }!
      return CGPoint(x: min(max(x, d.minX + 1), d.maxX - 2), y: side == "bottom" ? d.maxY - 2 : d.minY + 2)
    }
  }

  private static func dist(_ v: CGFloat, _ lo: CGFloat, _ hi: CGFloat) -> CGFloat {
    v < lo ? lo - v : v >= hi ? v - hi + 1 : 0
  }

  /// Where a relative move from `from` to `to` ends: like `clamp`, but it follows the path display
  /// by display and stops on the edge of a `stops` side where it is an outer edge, so a large jump
  /// can't land on a display past the return edge (the rest counts toward the resistance).
  static func walk(from: CGPoint, to: CGPoint, stops: [String], portalStops: [PortalReturnStop] = []) -> CGPoint {
    walk(from: from, to: to, stops: stops, portalStops: portalStops, displays: displays())
  }

  // Geometry with an explicit display list also allows deterministic tests without an event tap.
  static func walk(from: CGPoint, to: CGPoint, stops: [String], portalStops: [PortalReturnStop] = [], displays ds: [CGRect]) -> CGPoint {
    if stops.isEmpty && portalStops.isEmpty { return clamp(to, from: from, displays: ds) }
    var p = from
    for _ in 0..<8 {
      guard let d = containing(p, ds) else { break }
      if containing(to, ds) == d { return to }
      let vx = to.x - p.x, vy = to.y - p.y
      var t: CGFloat = 1, side = ""
      if vx > 0, to.x >= d.maxX { let k = (d.maxX - p.x) / vx; if k < t { t = k; side = "right" } }
      if vx < 0, to.x < d.minX { let k = (d.minX - p.x) / vx; if k < t { t = k; side = "left" } }
      if vy > 0, to.y >= d.maxY { let k = (d.maxY - p.y) / vy; if k < t { t = k; side = "bottom" } }
      if vy < 0, to.y < d.minY { let k = (d.minY - p.y) / vy; if k < t { t = k; side = "top" } }
      if side.isEmpty { break }
      let e = CGPoint(x: min(max(p.x + vx * t, d.minX), d.maxX - 1), y: min(max(p.y + vy * t, d.minY), d.maxY - 1))
      if portalStops.contains(where: { $0.display == d && $0.side == side && portalReturnContains(e, stop: $0) }) { return e }
      if stops.contains(side) && isOuterEdge(e, side: side, displays: ds) { return e }
      // Step just over the edge, onto the next display (or off the desktop: clamp below).
      let next = CGPoint(x: side == "right" ? d.maxX : side == "left" ? d.minX - 1 : e.x,
                         y: side == "bottom" ? d.maxY : side == "top" ? d.minY - 1 : e.y)
      if containing(next, ds) == nil { break }
      p = next
    }
    return clamp(to, from: from, displays: ds)
  }

  /// `to` if it is on a display, else `to` clamped into the display that holds `from`.
  static func clamp(_ to: CGPoint, from: CGPoint) -> CGPoint {
    clamp(to, from: from, displays: displays())
  }

  private static func clamp(_ to: CGPoint, from: CGPoint, displays ds: [CGRect]) -> CGPoint {
    if containing(to, ds) != nil { return to }
    guard let d = containing(from, ds) ?? ds.first else { return to }
    return CGPoint(x: min(max(to.x, d.minX), d.maxX - 1), y: min(max(to.y, d.minY), d.maxY - 1))
  }
}
