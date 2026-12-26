// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Physical keyboard state, helper IPC reply formatting, and remote-chord gating
// for Multi-device keyed return portals.
import CoreGraphics
import Foundation

/// Creates an isolated private Quartz event source for remote input injection so posted events
/// keep their own state table rather than mutating `.hidSystemState` (which `Capture` reads
/// when seeding or recovering physical keyboard state).
func makeInjectorEventSource() -> CGEventSource? {
  let source = CGEventSource(stateID: .privateState)
  // Don't suppress the local mouse/keyboard for 0.25 s after each injected event.
  source?.localEventsSuppressionInterval = 0
  let permitLocal: CGEventFilterMask = [
    .permitLocalMouseEvents,
    .permitLocalKeyboardEvents,
    .permitSystemDefinedEvents,
  ]
  source?.setLocalEventsFilterDuringSuppressionState(permitLocal, state: .eventSuppressionStateSuppressionInterval)
  source?.setLocalEventsFilterDuringSuppressionState(permitLocal, state: .eventSuppressionStateRemoteMouseDrag)
  return source
}

/// A queued `portalReturnCommit` must not disarm or run drag handoff after the requester's deadline.
func portalCommitIsFresh(deadlineMs: Double, nowMs: Double) -> Bool {
  deadlineMs.isFinite && nowMs.isFinite && deadlineMs > nowMs && deadlineMs - nowMs <= 10_000
}

/// Builds the JSON-line reply envelope written by macshare-helper (`reply()`).
/// Kept here so tests exercise the exact production envelope writer that stamps `id` and `ok`.
func helperReplyObject(id: Any, fields: [String: Any] = [:]) -> [String: Any] {
  var o = fields
  o["id"] = id
  o["ok"] = true
  return o
}

/// Evaluates a `portalChordHeld` command payload against `physical` and returns its reply fields.
/// Uses `chordId` (never `id`) for the matched portal rule so `helperReplyObject` keeps the numeric
/// JSON-RPC request `id` intact.
func portalChordHeldReplyFields(
  msg: [String: Any],
  physical: PhysicalKeyState,
  vkLookup: (String) -> UInt16? = { KeyCodes.vk($0) }
) -> [String: Any] {
  let raw = (msg["chords"] as? [[String: Any]]) ?? []
  let chords: [(id: String, modifiers: [String], key: UInt16?)] = raw.prefix(32).compactMap { entry in
    guard let cid = entry["id"] as? String, !cid.isEmpty,
          let mods = entry["modifiers"] as? [String],
          mods.allSatisfy({ ["Command", "Control", "Alt", "Shift"].contains($0) }) else { return nil }
    let keyName = (entry["key"] as? String) ?? ""
    let vk = keyName.isEmpty ? nil : vkLookup(keyName)
    guard keyName.isEmpty || vk != nil else { return nil }
    guard !mods.isEmpty || vk != nil else { return nil }
    return (cid, mods, vk)
  }
  if let matched = physical.firstHeld(chords) {
    return ["held": true, "chordId": matched]
  }
  return ["held": false]
}

/// Tracks physical keys and modifiers currently held on this Mac's own keyboard.
/// Seeded and recovered from authoritative hardware HID state (`.hidSystemState`, isolated from
/// `Injector`'s `.privateState` event source) and updated from non-injected HID tap events so it
/// stays accurate across startup, tap timeouts, same-code injected overlap, capture entry/exit,
/// autorepeats, keyboard-sharing-off, layout changes, and other sessions' injected keys.
struct PhysicalKeyState {
  private(set) var downKeys = Set<UInt16>()
  // Command, Control, Alt, Shift. Refreshed when the key set changes, read on every pointer sample.
  private var modifierMask: UInt8 = 0

  static let trackedVirtualKeys: [UInt16] = Array(Set(KeyCodes.toMac.values)).sorted()

  private static let commandVKs: Set<UInt16> = [0x37, 0x36]
  private static let controlVKs: Set<UInt16> = [0x3B, 0x3E]
  private static let alternateVKs: Set<UInt16> = [0x3A, 0x3D]
  private static let shiftVKs: Set<UInt16> = [0x38, 0x3C]
  private static let modifierInfo: [UInt16: (flag: CGEventFlags, device: UInt64, pair: UInt64)] = [
    0x38: (.maskShift, 0x02, 0x02 | 0x04),
    0x3C: (.maskShift, 0x04, 0x02 | 0x04),
    0x3B: (.maskControl, 0x01, 0x01 | 0x2000),
    0x3E: (.maskControl, 0x2000, 0x01 | 0x2000),
    0x3A: (.maskAlternate, 0x20, 0x20 | 0x40),
    0x3D: (.maskAlternate, 0x40, 0x20 | 0x40),
    0x37: (.maskCommand, 0x08, 0x08 | 0x10),
    0x36: (.maskCommand, 0x10, 0x08 | 0x10),
  ]

  var modifierFlags: CGEventFlags {
    var flags: CGEventFlags = []
    if modifierMask & 1 != 0 { flags.insert(.maskCommand) }
    if modifierMask & 2 != 0 { flags.insert(.maskControl) }
    if modifierMask & 4 != 0 { flags.insert(.maskAlternate) }
    if modifierMask & 8 != 0 { flags.insert(.maskShift) }
    return flags
  }

  private mutating func refreshModifierMask() {
    var mask: UInt8 = 0
    if !downKeys.isDisjoint(with: Self.commandVKs) { mask |= 1 }
    if !downKeys.isDisjoint(with: Self.controlVKs) { mask |= 2 }
    if !downKeys.isDisjoint(with: Self.alternateVKs) { mask |= 4 }
    if !downKeys.isDisjoint(with: Self.shiftVKs) { mask |= 8 }
    modifierMask = mask
  }

  /// Replaces the cached state from an authoritative hardware HID snapshot (`.hidSystemState`) at
  /// tap startup or tap recovery. Because `Injector` uses a `.privateState` source, injected keys
  /// do not enter `.hidSystemState`, so simultaneous physical holds on the same key code are preserved.
  mutating func sync(
    trackedKeys: [UInt16] = PhysicalKeyState.trackedVirtualKeys,
    isKeyDown: (UInt16) -> Bool,
    flags: CGEventFlags
  ) {
    var next = Set<UInt16>()
    for vk in trackedKeys {
      if isKeyDown(vk) { next.insert(vk) }
    }
    let families: [(flag: CGEventFlags, vks: Set<UInt16>, left: UInt16, leftDev: UInt64, right: UInt16, rightDev: UInt64)] = [
      (.maskCommand, Self.commandVKs, 0x37, 0x08, 0x36, 0x10),
      (.maskControl, Self.controlVKs, 0x3B, 0x01, 0x3E, 0x2000),
      (.maskAlternate, Self.alternateVKs, 0x3A, 0x20, 0x3D, 0x40),
      (.maskShift, Self.shiftVKs, 0x38, 0x02, 0x3C, 0x04),
    ]
    for fam in families {
      guard flags.contains(fam.flag) else { continue }
      if !next.isDisjoint(with: fam.vks) { continue }
      let raw = flags.rawValue
      if raw & fam.leftDev != 0 { next.insert(fam.left) }
      if raw & fam.rightDev != 0 { next.insert(fam.right) }
      if next.isDisjoint(with: fam.vks) { next.insert(fam.left) }
    }
    downKeys = next
    refreshModifierMask()
  }

  mutating func recordKey(_ vk: UInt16, down: Bool) {
    if down { downKeys.insert(vk) } else { downKeys.remove(vk) }
    refreshModifierMask()
  }

  mutating func recordFlags(keyCode vk: UInt16, flags: CGEventFlags) {
    if let info = Self.modifierInfo[vk] {
      let down = (flags.rawValue & info.pair) != 0 ? (flags.rawValue & info.device) != 0 : flags.contains(info.flag)
      if down { downKeys.insert(vk) } else { downKeys.remove(vk) }
    }
    reconcileModifiers(flags)
  }

  mutating func reconcileModifiers(_ flags: CGEventFlags) {
    if !flags.contains(.maskCommand) { downKeys.subtract(Self.commandVKs) }
    if !flags.contains(.maskControl) { downKeys.subtract(Self.controlVKs) }
    if !flags.contains(.maskAlternate) { downKeys.subtract(Self.alternateVKs) }
    if !flags.contains(.maskShift) { downKeys.subtract(Self.shiftVKs) }
    refreshModifierMask()
  }

  func satisfies(modifiers: [String], key: UInt16?) -> Bool {
    for name in modifiers {
      let bit: UInt8
      switch name {
      case "": continue
      case "Command": bit = 1
      case "Control": bit = 2
      case "Alt": bit = 4
      case "Shift": bit = 8
      default: return false
      }
      if modifierMask & bit == 0 { return false }
    }
    if let key { return downKeys.contains(key) }
    return true
  }

  /// Returns the first chord id in rule order currently held on this Mac's physical keyboard.
  func firstHeld(_ chords: [(id: String, modifiers: [String], key: UInt16?)]) -> String? {
    for chord in chords {
      if satisfies(modifiers: chord.modifiers, key: chord.key) { return chord.id }
    }
    return nil
  }
}

enum PortalChordAccess: Equatable {
  case allowed    // no chord, locally held, or legacy-satisfied for an older driver
  case askDriver  // capable driver; not held on the receiver's own keyboard
  case denied     // older driver and build-118 legacy check did not match
}

/// Decides whether a return portal may cross locally, needs the current driver's answer, or is denied.
/// When `remoteChordCheck` is false (older driver), preserves build 118's exact decision.
/// When `remoteChordCheck` is true (capable driver), shared injector flags are never trusted.
func portalChordAccess(modifiers: [String], key: UInt16?, remoteChordCheck: Bool,
                       physical: PhysicalKeyState, legacyFlags: CGEventFlags,
                       legacyDown: Set<UInt16>) -> PortalChordAccess {
  if !remoteChordCheck {
    return portalReturnAllowed(modifiers: modifiers, key: key, flags: legacyFlags, down: legacyDown) ? .allowed : .denied
  }
  if modifiers.isEmpty && key == nil { return .allowed }
  if physical.satisfies(modifiers: modifiers, key: key) { return .allowed }
  return .askDriver
}

struct PortalReturnRule {
  let side: String
  let modifiers: [String]
  let key: UInt16?
  let stop: PortalReturnStop?
}

struct PortalReturnCandidate: Equatable {
  let index: Int
  let side: String
  let offset: Double
  let local: Double
  let modifiers: [String]
  let key: UInt16?
}

struct PortalReturnPending: Equatable {
  let token: Int
  let point: CGPoint
  let candidates: [PortalReturnCandidate]
  let at: Double
}

struct PortalReturnPrepared: Equatable {
  let token: Int
  let point: CGPoint
  let candidate: PortalReturnCandidate
  let at: Double
}

enum PortalReturnStepResult: Equatable {
  case none
  case localPortal(index: Int, side: String, offset: Double, local: Double)
  case ordinaryEdgeCrossed
  case askDriver(PortalReturnPending)
}

enum PortalReturnCommitResult: Equatable {
  case committed(point: CGPoint, candidate: PortalReturnCandidate)
  case stale(remaining: [Int])
}

struct PortalReturnCheckState {
  private var nextToken = 0
  private(set) var pending: PortalReturnPending?
  private(set) var prepared: PortalReturnPrepared?
  private var deniedUntil: [Int: Double] = [:]
  let denyCooldown: Double = 0.08
  let maxPendingAge: Double = 1.0

  mutating func reset() {
    pending = nil
    prepared = nil
    deniedUntil.removeAll()
  }

  mutating func clearPrepared() {
    prepared = nil
  }

  /// Retires any active pending ask and returns its token if one was cleared.
  @discardableResult
  mutating func retire() -> Int? {
    guard let p = pending else { return nil }
    pending = nil
    return p.token
  }

  mutating func clearDenied(index: Int) {
    deniedUntil.removeValue(forKey: index)
  }

  func isDenied(index: Int, now: Double) -> Bool {
    guard let until = deniedUntil[index] else { return false }
    return now < until
  }

  mutating func hasPrepared(now: Double) -> Bool {
    guard let prep = prepared else { return false }
    if now - prep.at > maxPendingAge {
      prepared = nil
      return false
    }
    return true
  }

  mutating func isBusy(now: Double) -> Bool {
    let hasPrep = hasPrepared(now: now)
    if let p = pending {
      if now - p.at > maxPendingAge {
        pending = nil
      } else {
        return true
      }
    }
    return hasPrep
  }

  /// Updates an active pending ask after pointer motion, pruning candidates whose hit the pointer left.
  /// Returns the retired token if no valid candidates remain.
  @discardableResult
  mutating func prune(
    point: CGPoint,
    update: (PortalReturnCandidate) -> (offset: Double, local: Double)?
  ) -> Int? {
    guard let p = pending else { return nil }
    let kept: [PortalReturnCandidate] = p.candidates.compactMap { cand in
      guard let fresh = update(cand) else { return nil }
      return PortalReturnCandidate(
        index: cand.index, side: cand.side, offset: fresh.offset, local: fresh.local,
        modifiers: cand.modifiers, key: cand.key)
    }
    if kept.isEmpty {
      pending = nil
      return p.token
    }
    pending = PortalReturnPending(token: p.token, point: point, candidates: kept, at: p.at)
    return nil
  }

  mutating func begin(point: CGPoint, candidates: [PortalReturnCandidate], now: Double) -> PortalReturnPending? {
    guard !candidates.isEmpty, !isBusy(now: now) else { return nil }
    nextToken += 1
    let p = PortalReturnPending(token: nextToken, point: point, candidates: candidates, at: now)
    pending = p
    return p
  }

  /// Attempts to commit `index` on the active pending token. On success, moves the token to
  /// `prepared` so irreversible side effects wait for Node's `portalReturnFinish`. If `index` was
  /// pruned or its hit is no longer valid while other overlapping candidates on the same token
  /// still contain the pointer, preserves the pending request with those surviving candidates so
  /// KVM can continue asking them.
  mutating func commit(
    token: Int,
    portal index: Int,
    now: Double? = nil,
    stillValid: (PortalReturnCandidate) -> (point: CGPoint, offset: Double, local: Double)?
  ) -> PortalReturnCommitResult {
    guard let p = pending, p.token == token else { return .stale(remaining: []) }
    if let hit = p.candidates.first(where: { $0.index == index }),
       let fresh = stillValid(hit) {
      pending = nil
      deniedUntil.removeAll()
      let updated = PortalReturnCandidate(
        index: hit.index, side: hit.side, offset: fresh.offset, local: fresh.local,
        modifiers: hit.modifiers, key: hit.key)
      prepared = PortalReturnPrepared(token: token, point: fresh.point, candidate: updated, at: now ?? p.at)
      return .committed(point: fresh.point, candidate: updated)
    }
    var latestPoint = p.point
    let remaining: [PortalReturnCandidate] = p.candidates.compactMap { cand in
      guard cand.index != index, let fresh = stillValid(cand) else { return nil }
      latestPoint = fresh.point
      return PortalReturnCandidate(
        index: cand.index, side: cand.side, offset: fresh.offset, local: fresh.local,
        modifiers: cand.modifiers, key: cand.key)
    }
    if remaining.isEmpty {
      pending = nil
      return .stale(remaining: [])
    }
    pending = PortalReturnPending(token: p.token, point: latestPoint, candidates: remaining, at: p.at)
    return .stale(remaining: remaining.map { $0.index })
  }

  /// Consumes a previously prepared commit matching `token` so `portalReturnFinish` executes
  /// irreversible watch/drag/window-grab side effects at most once.
  mutating func finish(token: Int) -> PortalReturnPrepared? {
    guard let prep = prepared, prep.token == token else { return nil }
    prepared = nil
    return prep
  }

  /// Clears a prepared commit or pending ask on cancel, denial, or timeout. On timeout of an
  /// active pending ask, falls back to checking the receiver's own physical keyboard only for
  /// candidates whose hit is still valid.
  mutating func cancel(
    token: Int,
    denied: Bool,
    timeout: Bool,
    now: Double,
    physical: PhysicalKeyState,
    stillValid: (PortalReturnCandidate) -> (point: CGPoint, offset: Double, local: Double)?
  ) -> (point: CGPoint, candidate: PortalReturnCandidate)? {
    if let prep = prepared, prep.token == token {
      prepared = nil
      return nil
    }
    guard let p = pending, p.token == token else { return nil }
    pending = nil
    if timeout {
      for cand in p.candidates {
        guard let fresh = stillValid(cand),
              physical.satisfies(modifiers: cand.modifiers, key: cand.key) else { continue }
        deniedUntil.removeAll()
        let updated = PortalReturnCandidate(
          index: cand.index, side: cand.side, offset: fresh.offset, local: fresh.local,
          modifiers: cand.modifiers, key: cand.key)
        return (fresh.point, updated)
      }
      for c in p.candidates { deniedUntil[c.index] = now + denyCooldown }
      return nil
    }
    if denied {
      for c in p.candidates { deniedUntil[c.index] = now + denyCooldown }
    }
    return nil
  }
}

/// Updates pending portal return state when pointer position changes without triggering a new
/// crossing (for example a local mouse drag with Sync touchpads on, or a pointer warp).
/// Clears denial cooldown and accumulated push for portals the pointer left, and prunes/retires
/// any pending ask whose candidates no longer contain `point`.
func updatePortalReturnPosition(
  point p: CGPoint,
  rules: [PortalReturnRule],
  state: inout PortalReturnCheckState,
  screenOffset: (_ point: CGPoint, _ side: String) -> Double,
  resetPortalPush: (_ index: Int) -> Void,
  onRetire: (_ token: Int) -> Void = { _ in }
) {
  for (i, rule) in rules.enumerated() {
    if let stop = rule.stop, portalReturnContains(p, stop: stop) { continue }
    state.clearDenied(index: i)
    resetPortalPush(i)
  }
  if let retired = state.prune(point: p, update: { cand in
    guard cand.index >= 0, cand.index < rules.count,
          let stop = rules[cand.index].stop,
          portalReturnContains(p, stop: stop) else { return nil }
    return (offset: screenOffset(p, rules[cand.index].side), local: portalLocalOffset(p, stop: stop))
  }) {
    onRetire(retired)
  }
}

/// Evaluates a pointer move while return portals are armed.
/// - Retires pending candidates whose hit the move just left.
/// - Clears denial cooldown for any portal the pointer left, so retreating and pushing again asks immediately.
/// - Crosses locally satisfied portals first, then checks eligible ordinary edges (when `!portalOnly`)
///   without losing or delaying them behind a remote keyed ask, and only starts a remote ask when no
///   local portal or ordinary edge crossed.
func evaluatePortalReturn(
  point p: CGPoint,
  rules: [PortalReturnRule],
  portalOnly: Bool,
  remoteChordCheck: Bool,
  physical: PhysicalKeyState,
  legacyFlags: CGEventFlags,
  legacyDown: Set<UInt16>,
  now t: Double,
  state: inout PortalReturnCheckState,
  screenOffset: (_ point: CGPoint, _ side: String) -> Double,
  pushPortal: (_ index: Int, _ side: String, _ onEdge: Bool) -> Double?,
  resetPortalPush: (_ index: Int) -> Void,
  checkOrdinaryEdges: () -> Bool,
  onRetire: (_ token: Int) -> Void = { _ in }
) -> PortalReturnStepResult {
  if let retired = state.prune(point: p, update: { cand in
    guard cand.index >= 0, cand.index < rules.count,
          let stop = rules[cand.index].stop,
          portalReturnContains(p, stop: stop) else { return nil }
    return (offset: screenOffset(p, rules[cand.index].side), local: portalLocalOffset(p, stop: stop))
  }) {
    onRetire(retired)
  }

  if state.hasPrepared(now: t) { return .none }
  let busy = state.isBusy(now: t)
  var hit: (index: Int, side: String, offset: Double, local: Double)? = nil
  var remoteCandidates: [PortalReturnCandidate] = []

  for (i, portal) in rules.enumerated() {
    guard let stop = portal.stop else {
      state.clearDenied(index: i)
      resetPortalPush(i)
      continue
    }
    let onEdge = portalReturnContains(p, stop: stop)
    if !onEdge { state.clearDenied(index: i) }
    let access = portalChordAccess(modifiers: portal.modifiers, key: portal.key,
                                   remoteChordCheck: remoteChordCheck,
                                   physical: physical,
                                   legacyFlags: legacyFlags, legacyDown: legacyDown)
    switch access {
    case .denied:
      resetPortalPush(i)
      continue
    case .allowed:
      let off = pushPortal(i, portal.side, onEdge)
      if hit == nil, let off = off { hit = (i, portal.side, off, portalLocalOffset(p, stop: stop)) }
    case .askDriver:
      if busy || state.isDenied(index: i, now: t) {
        resetPortalPush(i)
        continue
      }
      let off = pushPortal(i, portal.side, onEdge)
      if let off = off {
        remoteCandidates.append(PortalReturnCandidate(
          index: i, side: portal.side, offset: off, local: portalLocalOffset(p, stop: stop),
          modifiers: portal.modifiers, key: portal.key))
      }
    }
  }

  if let portal = hit {
    return .localPortal(index: portal.index, side: portal.side, offset: portal.offset, local: portal.local)
  }
  if !portalOnly, checkOrdinaryEdges() {
    state.reset()
    return .ordinaryEdgeCrossed
  }
  if !remoteCandidates.isEmpty, let req = state.begin(point: p, candidates: remoteCandidates, now: t) {
    return .askDriver(req)
  }
  return .none
}

/// Shared completion hook for local portal returns, timeout fallbacks, and committed remote-chord
/// returns: runs edge flash, Finder/TwinDesk drag handoff (`returnDrag`), and grabbed-window handoff.
func buildPortalReturnOutcome(
  at point: CGPoint,
  side: String,
  leaveFlash: (CGPoint, String) -> Void,
  returnDrag: (CGPoint) -> [String: Any]?,
  takeWindowGrab: () -> (moving: Int, pid: Int)
) -> [String: Any] {
  leaveFlash(point, side)
  var out: [String: Any] = [:]
  if let d = returnDrag(point) { out["drag"] = d }
  let grab = takeWindowGrab()
  if grab.moving != 0 {
    out["moving"] = grab.moving
    out["movingPid"] = grab.pid
  }
  return out
}

/// Validates that the committed portal hit is still active at `currentPoint` (and within
/// `deadlineMs` when supplied) and moves the token to `prepared` without disarming or mutating
/// Finder drag / window-grab state. Irreversible side effects run in `performPortalReturnFinish`
/// only after Node accepts this reply, so a delayed or expired commit reply never releases an
/// active drag while the cursor stays on the receiving Mac. When another overlapping candidate on
/// the same token survived, keeps that token alive and returns `["stale": true, "remaining": [...]]`.
func performPortalReturnCommit(
  token: Int,
  portal index: Int,
  armed: Bool,
  currentPoint: CGPoint?,
  rules: [PortalReturnRule],
  state: inout PortalReturnCheckState,
  now: Double? = nil,
  deadlineMs: Double? = nil,
  nowMs: Double = Date().timeIntervalSince1970 * 1000,
  screenOffset: (_ point: CGPoint, _ side: String) -> Double,
  peekWindowGrab: () -> (moving: Int, pid: Int) = { (0, 0) }
) -> [String: Any] {
  if let deadline = deadlineMs, !portalCommitIsFresh(deadlineMs: deadline, nowMs: nowMs) {
    if state.pending?.token == token { _ = state.retire() }
    return ["stale": true]
  }
  guard armed, let p = currentPoint else {
    if state.pending?.token == token { _ = state.retire() }
    return ["stale": true]
  }
  let result = state.commit(token: token, portal: index, now: now, stillValid: { cand in
    guard cand.index >= 0, cand.index < rules.count,
          let stop = rules[cand.index].stop,
          portalReturnContains(p, stop: stop) else { return nil }
    return (point: p, offset: screenOffset(p, rules[cand.index].side), local: portalLocalOffset(p, stop: stop))
  })
  switch result {
  case .stale(let remaining):
    if remaining.isEmpty { return ["stale": true] }
    return ["stale": true, "remaining": remaining]
  case .committed(_, let candidate):
    var out: [String: Any] = [
      "stale": false,
      "side": candidate.side,
      "offset": candidate.offset,
      "portalOffset": candidate.local,
    ]
    let grab = peekWindowGrab()
    if grab.moving != 0 {
      out["moving"] = grab.moving
      out["movingPid"] = grab.pid
    }
    return out
  }
}

/// Finalizes a prepared `portalReturnCommit` after Node accepts it and begins handing control home:
/// disarms return watching and runs the exact same flash / drag / window-grab handoff as a local
/// return. Returns `nil` without side effects if the token was cancelled, reset, or already finished.
@discardableResult
func performPortalReturnFinish(
  token: Int,
  currentPoint: CGPoint?,
  state: inout PortalReturnCheckState,
  disarm: () -> Void,
  leaveFlash: (CGPoint, String) -> Void,
  returnDrag: (CGPoint) -> [String: Any]?,
  takeWindowGrab: () -> (moving: Int, pid: Int)
) -> [String: Any]? {
  guard let prep = state.finish(token: token) else { return nil }
  let point = currentPoint ?? prep.point
  disarm()
  return buildPortalReturnOutcome(
    at: point,
    side: prep.candidate.side,
    leaveFlash: leaveFlash,
    returnDrag: returnDrag,
    takeWindowGrab: takeWindowGrab
  )
}

/// Cancels a pending ask on cancel, denial, or timeout. A timeout falls back to `physical` only if
/// return watching is still armed and `currentPoint` still sits inside the candidate's portal hit.
func performPortalReturnCancel(
  token: Int,
  denied: Bool,
  timeout: Bool,
  now t: Double,
  armed: Bool,
  currentPoint: CGPoint?,
  rules: [PortalReturnRule],
  physical: PhysicalKeyState,
  state: inout PortalReturnCheckState,
  screenOffset: (_ point: CGPoint, _ side: String) -> Double
) -> (point: CGPoint, candidate: PortalReturnCandidate)? {
  guard let fallback = state.cancel(token: token, denied: denied, timeout: timeout, now: t,
                                    physical: physical, stillValid: { cand in
    guard armed, let p = currentPoint,
          cand.index >= 0, cand.index < rules.count,
          let stop = rules[cand.index].stop,
          portalReturnContains(p, stop: stop) else { return nil }
    return (point: p, offset: screenOffset(p, rules[cand.index].side), local: portalLocalOffset(p, stop: stop))
  }) else { return nil }
  guard armed else { return nil }
  return fallback
}
