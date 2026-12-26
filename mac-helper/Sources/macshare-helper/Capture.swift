// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Event tap for shared cursor/keyboard: edge push at home, Right-Option double-tap,
// capture (swallow + report as `ev`) per device class, dead-man, return edge while driven.
// Safety rules from Beamer's design: the callback only does cheap work and enqueues output; our
// own injections are skipped; the hotkey stops capture locally first; releases of keys pressed
// remotely are swallowed at home; no crossing during a drag.
import Cocoa
import Darwin

/// A stretch of a side where the pointer may cross (kvmConfig / armReturn zones): side nil = every side.
struct Zone {
  let side: String?
  let range: ClosedRange<Double>
}

private let tapCallback: CGEventTapCallBack = { _, type, event, _ in
  Capture.shared.handle(type, event)
}

private let sessionTapCallback: CGEventTapCallBack = { _, type, event, _ in
  Capture.shared.handleSession(type, event)
}

// CLOCK_UPTIME_RAW is the awake clock behind ProcessInfo.systemUptime, without the singleton hop.
private func now() -> Double { Double(clock_gettime_nsec_np(CLOCK_UPTIME_RAW)) * 1e-9 }

// Hiding the pointer from a background process needs the window server's "SetsCursorInBackground"
// connection property (private; the same call Synergy/Barrier-style tools use).
@_silgen_name("_CGSDefaultConnection") private func _CGSDefaultConnection() -> Int32
@_silgen_name("CGSSetConnectionProperty")
private func CGSSetConnectionProperty(_ cid: Int32, _ target: Int32, _ key: CFString, _ value: CFTypeRef) -> CGError

/// The pointer is hidden on this Mac while it is on the other computer. Balanced: one hide, one show.
enum PointerVisibility {
  private static var hidden = false
  private static var allowed = false

  static func hide() {
    guard !hidden else { return }
    if !allowed {
      let cid = _CGSDefaultConnection()
      _ = CGSSetConnectionProperty(cid, cid, "SetsCursorInBackground" as CFString, kCFBooleanTrue)
      allowed = true
    }
    CGDisplayHideCursor(CGMainDisplayID())
    hidden = true
  }

  static func show() {
    guard hidden else { return }
    CGDisplayShowCursor(CGMainDisplayID())
    hidden = false
  }
}

final class Capture {
  static let shared = Capture()

  private var tap: CFMachPort?
  private var sessionTap: CFMachPort?
  private let ownPid = Int32(getpid())
  private var syntheticMods = SyntheticMods()
  private var deferredKeys = DeferredSyntheticKeys()
  // kvmConfig. The parts inside #if MULTI are Multi-device's helper (macshare-helper-multi, built with
  // -D MULTI, docs/multi-device.md): several watched edges. The #else parts are the one-to-one helper's.
#if MULTI
  private var sides = ["right"]     // the edges watched (kvmConfig `sides`)
#else
  private var side = "right"
#endif
  private var resistance = 120.0
  private var edgeEnabled = false   // driveOther && mouse && link up (main decides)
  private var cfgKeyboard = true    // capture the keyboard when crossing at the edge
  private var dragFiles = true      // carry file drags across the edge (drag.policy, both sides)
  var crossingModifier = ""         // empty: the normal edge needs no held modifier
  var stayFullscreen = false {
    didSet { if stayFullscreen != oldValue { FullscreenGuard.setEnabled(stayFullscreen) } }
  }
  var returnRequiresModifier = false // false for an older driver without modifier-state support
  var remoteCrossingFlags: CGEventFlags = []
  /// True from an accepted v1 portal take until the driver's first post-accept modifier snapshot.
  /// While it is set the portal stop stays in front of the walk, so the pointer cannot step onto a
  /// neighboring display, but it never authorizes a return: only the snapshot can.
  var crossingFlagsPending = false
  private var crossingWatch = false
  // capture
  private(set) var capturing = false
  private var capMouse = false, capKeyboard = false
  var gestures = true // Send trackpad gestures (k.ge) while capturing
  private var dock: (motion: Int64, progress: Double)? = nil // the dock swipe in progress
  private var pinnedAt: CGPoint?            // where the pointer stays (hidden) while it is on the other computer
  private var leftAt: CGPoint?              // where it left (pinnedAt moves with our own injected pointer)
  private var captureSide: String?          // edge we left through, for the return arrival guard when stopCapture gets no side
  private var lastCommand = 0.0
  private var deadman: Timer?
#if MULTI
  // edge / return edge push, one state per side
  private var edgeBy: [String: (push: Double, at: Double, since: Double)] = [:]
  private var retBy: [String: (push: Double, at: Double, since: Double)] = [:]
  private var returnSides: [String] = []
#else
  // edge / return edge push
  private var edge = (push: 0.0, at: 0.0, since: 0.0)
  private var ret = (push: 0.0, at: 0.0, since: 0.0)
  private var returnSide: String?
#endif
  // The emergency return shortcut (#178), one-to-one and Multi-device.
  var emergencyActive = false
  var emergencyShortcut = EmergencyShortcut(EmergencyShortcut.fallback)
  private var emergencyGate = EmergencyInputGate()
  var allowsRemoteInput: Bool { emergencyGate.allowsInput }

  func setEmergencyActive(_ on: Bool) {
    emergencyActive = on
    emergencyGate.session(active: on)
  }
  private var returnResistance = 120.0
  // Driven (armReturn on): the first input from this Mac's own mouse or trackpad takes the Mac back
  // (`local`): main sends the input home, so the driver gets its own pointer again where it left
  // and the two pointers stay apart. A move counts once it went `localPx` (not a resting palm), and
  // nothing counts in the first `localGrace` after the watch began.
  private var localWatch = false
  private var localSince = 0.0, localAt = 0.0, localAcc = 0.0
  private let localPx = 6.0, localGrace = 0.3
  // kvmConfig takeBack (off with Sync touchpads): our own input never takes the Mac back, the return
  // watch stays on and either mouse crosses.
  var takeBack = true {
    didSet { if !takeBack { localWatch = false } }
  }
  // Where along the side the other computer's monitors touch ours (shared/kvm-geom.js zones, 0–1 of
  // the bounding box, as `offset`): the edge and the way back only cross inside them. nil: anywhere.
  var edgeZones: [Zone]?
  var returnZones: [Zone]?
  // Explicit portals are opt-in (one-to-one and Multi-device). Invalid or disconnected displays are ignored by the callback.
  struct PortalTarget {
    let display: CGDirectDisplayID
    let side: String
    let from: Double, to: Double
  }
  struct Portal {
    let id: String, side: String
    let display: CGDirectDisplayID
    let from: Double, to: Double
    let flags: CGEventFlags
    let key: UInt16?
    let localTarget: PortalTarget?
  }
  struct PortalReturn {
    let display: CGDirectDisplayID
    let side: String
    let from: Double, to: Double
    var modifiers: [String] = [] // held to go back through it (Multi-device, kvm.portalKeys)
    var key: UInt16? = nil // the rest of that shortcut (Command-K); nil when the portal is modifiers only
  }
  var portalReturn: PortalReturn?
#if MULTI
  // Came in through a portal: every portal from the driver to this Mac is a way back, each to its own place there.
  var portalReturns: [PortalReturn] = []
  // false: come over an ordinary edge, so the edges lead back too, beside the portals
  var portalOnly = true
  // true when the active driver can answer keyed return portal chord checks from its physical keyboard.
  var remoteChordCheck = false
  private var portalCheck = PortalReturnCheckState()
  private var lastReturnPoint: CGPoint?
  private var returnArmEpoch: Int = 0
#endif
  var portals: [Portal] = [] { didSet { portalPush.removeAll(); lastPortalPoint = nil } }
  private var portalPush: [String: (push: Double, at: Double, since: Double)] = [:]
  private var lastPortalPoint: (point: CGPoint, at: Double)?
  // No new crossing on the arrival edge within `cooldown` of the last one (kvmConfig `cooldownMs`,
  // KVM_CROSS_COOLDOWN_MS); a different edge may cross at once. After arriving, the edge it came
  // through stays guarded until the pointer moved 8 pt inward (then a brief 40 ms settle for an
  // explicit portal reversal) or `guardWindow` passed, so the end of a flick doesn't bounce straight
  // back. An ordinary arrival edge always keeps the full cooldown; with no recorded arrival every
  // edge keeps it.
  private var cooldown = 0.25
  private let guardWindow = 0.5
  // A push crosses once it went `resistance` outward and lasted `dwell` (kvmConfig `dwellMs`,
  // KVM_EDGE_DWELL_MS; none with no resistance): the end of a quick flick that reaches the edge
  // is over by then, a push meant to cross goes on.
  var dwell = 0.15
  private var lastCross = 0.0
  private var arrival: PortalArrivalGuard?
  private var dragPbCount = -1             // drag pasteboard changeCount when the left button went down
  // hotkey: a right-hand modifier, double-tapped (kvmConfig `hotkey`; default Right Option, kVK 0x3D, device flag 0x40)
  private var hkStage = 0, hkAt = 0.0
  private var hkKeys: [UInt16: UInt64] = [0x3D: 0x40] // keycode -> device flag ("Alt" = both Option keys)
  // While capturing, a hotkey press waits: sent (k.kd) only if another key or a click follows, so
  // shortcuts with it work on the other computer and a plain tap never reaches it.
  private var hkPending: UInt16?
  // keys
  private var remoteDown = Set<UInt16>()  // pressed while capturing (went to the other machine)
  private var swallowUps = Set<UInt16>()  // their releases, to swallow at home
  private var localDown = Set<UInt16>()   // pressed at home (their releases stay local)
  private var physicalKeys = PhysicalKeyState() // this Mac's own physical keyboard state (non-injected)
#if MULTI
  private var screenInputEpoch: Int?
  private var retiredScreenInputEpoch = 0
  private var localMouseButtons = Set<Int64>()
  private var lastLocalScreenEvent: TimeInterval = -.infinity

  func allowScreenInput(epoch: Int) -> Bool {
    guard epoch > retiredScreenInputEpoch, !capturing, startTap() else { return false }
    guard now() - lastLocalScreenEvent >= 0.35,
          localDown.isEmpty, localMouseButtons.isEmpty else {
      retireScreenInput(epoch: epoch)
      return false
    }
    screenInputEpoch = epoch
    return true
  }

  func clearScreenInput() { screenInputEpoch = nil }

  private func retireScreenInput(epoch: Int) {
    retiredScreenInputEpoch = max(epoch, retiredScreenInputEpoch)
    if screenInputEpoch != nil { injector.releaseAll() }
    emit(["event": "screenInputLocal", "epoch": epoch])
  }

  private func localScreenActivity(_ type: CGEventType, _ event: CGEvent) {
    switch type {
    case .leftMouseDown, .rightMouseDown, .otherMouseDown:
      localMouseButtons.insert(event.getIntegerValueField(.mouseEventButtonNumber))
    case .leftMouseUp, .rightMouseUp, .otherMouseUp:
      localMouseButtons.remove(event.getIntegerValueField(.mouseEventButtonNumber))
    default: break
    }
    lastLocalScreenEvent = now()
    if let epoch = screenInputEpoch { retireScreenInput(epoch: epoch) }
  }
#endif

  /// Any command from main counts as a keepalive.
  func touch() { lastCommand = now() }

  func startTap() -> Bool {
    if tap != nil { return true }
    let types: [CGEventType] = [.mouseMoved, .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp,
                                .otherMouseDown, .otherMouseUp, .leftMouseDragged, .rightMouseDragged,
                                .otherMouseDragged, .scrollWheel, .keyDown, .keyUp, .flagsChanged]
    var mask = types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << $1.rawValue) }
    for raw in Capture.gestureTypes { mask |= CGEventMask(1) << CGEventMask(raw) } // trackpad gestures
    mask |= CGEventMask(1) << CGEventMask(Capture.systemDefined) // volume, brightness, media keys
    guard let t = CGEvent.tapCreate(tap: .cghidEventTap, place: .headInsertEventTap, options: .defaultTap,
                                    eventsOfInterest: mask, callback: tapCallback, userInfo: nil) else {
      log("event tap failed: Accessibility / Input Monitoring not granted?")
      return false
    }
    _ = Screens.displays() // register for display changes and warm the geometry before the first event
    tap = t
    CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, t, 0), .commonModes)
    CGEvent.tapEnable(tap: t, enable: true)
    syncPhysicalKeys()
    log("event tap on")
    return true
  }

  /// Resyncs `physicalKeys` from macOS's hardware HID state (`.hidSystemState`) at tap startup and
  /// tap recovery. `Injector` posts from a `.privateState` source, so injected holds stay out of
  /// `.hidSystemState` without masking simultaneous physical holds on the same key code.
  func syncPhysicalKeys(
    isKeyDown: (UInt16) -> Bool = { CGEventSource.keyState(.hidSystemState, key: $0) },
    flags: CGEventFlags = CGEventSource.flagsState(.hidSystemState)
  ) {
    physicalKeys.sync(isKeyDown: isKeyDown, flags: flags)
  }

  private func startSessionTap() {
    guard sessionTap == nil, tap != nil else { return }
    let mask = CGEventMask(1) << CGEventType.keyDown.rawValue | CGEventMask(1) << CGEventType.keyUp.rawValue
    guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap,
                                    eventsOfInterest: mask, callback: sessionTapCallback, userInfo: nil) else {
      return // still handle keys at HID if the session tap is unavailable
    }
    // Keep filtering retired markers after Stop in case WindowServer still has a queued key.
    sessionTap = t
    CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, t, 0), .commonModes)
    CGEvent.tapEnable(tap: t, enable: true)
  }

#if MULTI
  func configure(sides: [String], resistance: Double, edgeEnabled: Bool, keyboard: Bool, dragFiles: Bool, hotkey: String, cooldown: Double) {
    // "AltRight", "AltLeft" or "Alt" (either side); same for Control, Shift, Meta.
    let names = ["Alt", "Control", "Shift", "Meta"].contains(hotkey) ? [hotkey + "Left", hotkey + "Right"] : [hotkey]
    var keys: [UInt16: UInt64] = [:]
    for n in names { if let kc = KeyCodes.toMac[n], let m = KeyCodes.modifiers[n] { keys[kc] = m.device } }
    if !keys.isEmpty && keys != hkKeys {
      hkKeys = keys
      hkStage = 0
      hkPending = nil
    }
    self.sides = sides
    self.resistance = resistance
    noteDragPolicy(edgeEnabled: edgeEnabled, dragFiles: dragFiles)
    self.cfgKeyboard = keyboard
    self.cooldown = cooldown
    edgeBy.removeAll()
  }
#else
  func configure(side: String, resistance: Double, edgeEnabled: Bool, keyboard: Bool, dragFiles: Bool, hotkey: String, cooldown: Double) {
    // "AltRight", "AltLeft" or "Alt" (either side); same for Control, Shift, Meta.
    let names = ["Alt", "Control", "Shift", "Meta"].contains(hotkey) ? [hotkey + "Left", hotkey + "Right"] : [hotkey]
    var keys: [UInt16: UInt64] = [:]
    for n in names { if let kc = KeyCodes.toMac[n], let m = KeyCodes.modifiers[n] { keys[kc] = m.device } }
    if !keys.isEmpty && keys != hkKeys {
      hkKeys = keys
      hkStage = 0
      hkPending = nil
    }
    self.side = side
    self.resistance = resistance
    noteDragPolicy(edgeEnabled: edgeEnabled, dragFiles: dragFiles)
    self.cfgKeyboard = keyboard
    self.cooldown = cooldown
    edge.push = 0
  }
#endif

  /// A drag that starts while crossing is off has no pasteboard baseline. Arm a fresh one when
  /// either gate opens, so the next real drag is measured from a new left button.
  private func noteDragPolicy(edgeEnabled: Bool, dragFiles: Bool) {
    if (edgeEnabled && !self.edgeEnabled) || (dragFiles && !self.dragFiles) { dragPbCount = -1 }
    self.dragFiles = dragFiles
    self.edgeEnabled = edgeEnabled
  }

  // MARK: capture

  func startCapture(mouse: Bool, keyboard: Bool, pin: CGPoint? = nil, side: String? = nil) {
    if capturing { stopCapture(side: nil, offset: nil) }
    capturing = true
    capMouse = mouse
    capKeyboard = keyboard
    captureSide = side
    crossingWatch = false
    crossingFlagsPending = false
    lastCross = now()
    arrival = nil
    if mouse {
      CGAssociateMouseAndMouseCursorPosition(0) // pointer frozen, deltas still arrive
      if let pin = pin { CGWarpMouseCursorPosition(pin) }
      pinnedAt = pin ?? CGEvent(source: nil)?.location
      leftAt = pinnedAt
      lastPortalPoint = nil
      // Hide it once the leaving animation and a drag hand-off at the edge had their moment.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak self] in
        if let self = self, self.capturing, self.capMouse { PointerVisibility.hide() }
      }
    }
    touch()
    deadman?.invalidate()
    deadman = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
      guard let self = self, self.capturing, now() - self.lastCommand > 1.5 else { return }
      self.stopCapture(side: nil, offset: nil)
      emit(["event": "captureEnded", "reason": "deadman"])
    }
    if keyboard { startSessionTap() }
  }

  func stopCapture(side: String?, offset: Double?) {
    guard capturing else { return }
    capturing = false
    crossingWatch = false
    crossingFlagsPending = false
    hkPending = nil
    deferredKeys.reset()
    for action in syntheticMods.releaseAll(remoteDown: &remoteDown) {
      ev(["t": action.down ? "k.kd" : "k.ku", "code": action.domCode])
    }
    deadman?.invalidate()
    deadman = nil
    if capMouse { CGAssociateMouseAndMouseCursorPosition(1) }
    var moved: CGPoint? = nil // our injected pointer moved the pin: where it left
    if let p = pinnedAt, let l = leftAt, abs(p.x - l.x) > 0.5 || abs(p.y - l.y) > 0.5 { moved = l }
    pinnedAt = nil
    leftAt = nil
    PointerVisibility.show()
    if let side = side, let offset = offset {
      let p = Screens.edgePoint(side: side, offset: offset)
      warp(p)
      Flash.shared.arrive(at: p, side: side) // back on this Mac
    } else if let back = moved {
      warp(back) // our injected pointer moved it (a moved window used over there): back where it left
      Flash.shared.arrive(at: back, side: nil)
    } else {
      Flash.shared.arrive(at: CGEvent(source: nil)?.location ?? .zero, side: nil)
    }
    swallowUps.formUnion(remoteDown)
    remoteDown.removeAll()
    let arriveSide = side ?? captureSide
    captureSide = nil
    arrived(side: arriveSide)
  }

  func watchCrossingFlags() {
    guard capturing && capMouse else { return }
    crossingWatch = true
    ev(["t": "k.mod", "flags": crossingBits(CGEventSource.flagsState(.combinedSessionState))])
  }

  /// Our own injected pointer (a window moved to the other computer, used from its copy there while
  /// this Mac drives it) put the hidden pointer at `p`: it stays there, not warped back to the pin.
  /// Warping back fought every injected move, and each warp held the mouse still for a moment, so
  /// this Mac's pointer couldn't get into that copy.
  func injectedPointer(at p: CGPoint) {
    if capturing && capMouse && pinnedAt != nil { pinnedAt = p }
  }

  /// The pointer came to this computer (back home, or placed by the driver) through `side`, or by
  /// the hotkey (nil). Starts the cooldown and the arrival guard, and clears every push.
  func arrived(side: String?) {
    lastCross = now()
    arrival = side.map { PortalArrivalGuard(side: $0, at: lastCross, inward: 0.0) }
    portalPush.removeAll()
    lastPortalPoint = nil
#if MULTI
    edgeBy.removeAll()
    retBy.removeAll()
    lastReturnPoint = nil
    portalCheck.clearPrepared()
    if let retired = portalCheck.retire() { emit(["event": "portalReturnRetire", "token": retired]) }
#else
    edge.push = 0
    ret.push = 0
#endif
  }

  /// The sides where an injected move must stop at the edge rather than jump onto a display past it.
  /// Read for every injected move: the same array until the side changes, never a new one per move.
#if !MULTI
  private var stopsSide: String?
  private var stopsKnown = false
  private var stopsList: [String] = []
#endif
  var returnStops: [String] {
#if MULTI
    return portalReturns.isEmpty || !portalOnly ? returnSides : []
#else
    if portalReturn != nil { return [] }
    if !stopsKnown || stopsSide != returnSide {
      stopsKnown = true
      stopsSide = returnSide
      stopsList = returnSide.map { [$0] } ?? []
    }
    return stopsList
#endif
  }

  func portalReturnStops(for flags: CGEventFlags, retainPending: Bool = false) -> [PortalReturnStop] {
#if MULTI
    // The return chord is checked against this Mac's own physical keys (or asked of the driver) in
    // evaluatePortalReturn, so every portal range still stops an injected move.
    guard !returnSides.isEmpty || !portalReturns.isEmpty else { return [] }
    return portalReturns.compactMap(Capture.stop)
#else
    guard let portal = portalReturn, returnSide != nil, let stop = Capture.stop(portal),
          portalStopArmed(pending: crossingFlagsPending, requiresModifier: returnRequiresModifier,
                          allowed: allowsCrossing(required: crossingModifier, flags: flags),
                          retainPending: retainPending) else { return [] }
    return [stop]
#endif
  }

  private static func stop(_ portal: PortalReturn) -> PortalReturnStop? {
    guard let rect = Screens.bounds(of: portal.display) else { return nil }
    return PortalReturnStop(display: rect, side: portal.side, range: portal.from...portal.to)
  }

  func warp(_ p: CGPoint) {
    CGWarpMouseCursorPosition(p)
    CGAssociateMouseAndMouseCursorPosition(1) // also ends the ~0.25 s local-event suppression after a warp
#if MULTI
    updateReturnPosition(p)
#endif
  }

#if MULTI
  func armReturn(on: Bool, sides: [String], resistance: Double, epoch: Int? = nil) {
    watchLocal(on)
    portalCheck.reset()
    lastReturnPoint = nil
    if !on {
      portalReturns = []
      remoteChordCheck = false
      returnArmEpoch = 0
    } else {
      returnArmEpoch = epoch ?? 0
    }
    returnSides = on ? sides : []
    returnResistance = resistance
    retBy.removeAll()
  }

  func portalChordHeldReply(_ msg: [String: Any]) -> [String: Any] {
    portalChordHeldReplyFields(msg: msg, physical: physicalKeys)
  }

  private func portalReturnRules() -> [PortalReturnRule] {
    portalReturns.map { PortalReturnRule(side: $0.side, modifiers: $0.modifiers, key: $0.key, stop: Capture.stop($0)) }
  }

  private func disarmReturnWatch(resetCheck: Bool = true) {
    returnSides = []
    portalReturns = []
    remoteChordCheck = false
    returnArmEpoch = 0
    if resetCheck { portalCheck.reset() }
    lastReturnPoint = nil
    lastCross = now()
  }

  private func finishPortalReturn(at p: CGPoint, index: Int, side: String, offset: Double, local: Double,
                                  fallbackToken: Int? = nil, armEpoch: Int? = nil) {
    let stampedEpoch = armEpoch ?? (returnArmEpoch > 0 ? returnArmEpoch : nil)
    disarmReturnWatch()
    var out = buildPortalReturnOutcome(
      at: p, side: side,
      leaveFlash: { Flash.shared.leave(at: $0, side: $1) },
      returnDrag: { self.returnDrag(at: $0) },
      takeWindowGrab: { (WindowGrab.shared.take(keepUp: false), WindowGrab.shared.pid) }
    )
    out["event"] = "return"
    out["side"] = side
    out["offset"] = offset
    out["portal"] = index
    out["portalOffset"] = local
    if let token = fallbackToken { out["fallbackToken"] = token }
    if let epoch = stampedEpoch { out["armEpoch"] = epoch }
    emit(out)
  }

  func commitPortalReturn(token: Int, portal index: Int, deadlineMs: Double? = nil) -> [String: Any] {
    performPortalReturnCommit(
      token: token, portal: index,
      armed: !returnSides.isEmpty || !portalReturns.isEmpty,
      currentPoint: lastReturnPoint,
      rules: portalReturnRules(),
      state: &portalCheck,
      now: now(),
      deadlineMs: deadlineMs,
      screenOffset: { Screens.offset($0, side: $1) },
      peekWindowGrab: { (WindowGrab.shared.activeWindowID, WindowGrab.shared.pid) }
    )
  }

  @discardableResult
  func finishCommittedPortalReturn(token: Int) -> [String: Any]? {
    performPortalReturnFinish(
      token: token,
      currentPoint: lastReturnPoint,
      state: &portalCheck,
      disarm: { self.disarmReturnWatch(resetCheck: false) },
      leaveFlash: { Flash.shared.leave(at: $0, side: $1) },
      returnDrag: { self.returnDrag(at: $0) },
      takeWindowGrab: { (WindowGrab.shared.take(keepUp: false), WindowGrab.shared.pid) }
    )
  }

  func cancelPortalReturn(token: Int, denied: Bool, timeout: Bool, epoch: Int? = nil) {
    if let epoch = epoch, returnArmEpoch > 0, epoch != returnArmEpoch { return }
    let stampedEpoch = epoch ?? (returnArmEpoch > 0 ? returnArmEpoch : nil)
    guard let fallback = performPortalReturnCancel(
      token: token, denied: denied, timeout: timeout, now: now(),
      armed: !returnSides.isEmpty || !portalReturns.isEmpty,
      currentPoint: lastReturnPoint,
      rules: portalReturnRules(),
      physical: physicalKeys,
      state: &portalCheck,
      screenOffset: { Screens.offset($0, side: $1) }
    ) else { return }
    finishPortalReturn(at: fallback.point, index: fallback.candidate.index,
                       side: fallback.candidate.side, offset: fallback.candidate.offset,
                       local: fallback.candidate.local,
                       fallbackToken: token, armEpoch: stampedEpoch)
  }

  /// Updates the return position and retires departed portal hits for non-crossing pointer events
  /// (such as local mouse drags when Sync touchpads is enabled, or pointer warps).
  func updateReturnPosition(_ p: CGPoint) {
    guard !returnSides.isEmpty || !portalReturns.isEmpty else { return }
    lastReturnPoint = p
    guard !portalReturns.isEmpty else { return }
    updatePortalReturnPosition(
      point: p,
      rules: portalReturnRules(),
      state: &portalCheck,
      screenOffset: { Screens.offset($0, side: $1) },
      resetPortalPush: { i in self.retBy["portal\(i)"] = nil },
      onRetire: { token in emit(["event": "portalReturnRetire", "token": token]) }
    )
  }

  /// Return-edge check while driven; called for local moves and for injected relative moves.
  /// Any armed side counts: the way back to the driver, or an edge that leads on to another device.
  func checkReturn(_ p: CGPoint, dx: Double, dy: Double, flags: CGEventFlags) {
    if arrival != nil, dx != 0 || dy != 0 {
      arrival = portalAdvanceArrival(arrival, now: now(), dx: dx, dy: dy, guardWindow: guardWindow)
    }
    guard !returnSides.isEmpty || !portalReturns.isEmpty else { return }
    lastReturnPoint = p
    guard !returnRequiresModifier || allowsCrossing(required: crossingModifier, flags: flags) else {
      retBy.removeAll()
      if let retired = portalCheck.retire() { emit(["event": "portalReturnRetire", "token": retired]) }
      return
    }
    // Came in through a portal: the ways back are the portals' ranges only, each with its own keys.
    if !portalReturns.isEmpty {
      let step = evaluatePortalReturn(
        point: p,
        rules: portalReturnRules(),
        portalOnly: portalOnly,
        remoteChordCheck: remoteChordCheck,
        physical: physicalKeys,
        legacyFlags: flags,
        legacyDown: localDown,
        now: now(),
        state: &portalCheck,
        screenOffset: { Screens.offset($0, side: $1) },
        pushPortal: { i, side, onEdge in
          let key = "portal\(i)"
          var st = self.retBy[key] ?? (push: 0.0, at: 0.0, since: 0.0)
          // A return portal with its own key chord crosses without resistance lag: the chord itself
          // (held here or answered by the driver) is what gates it. A plain return keeps resistance.
          let portal = i >= 0 && i < self.portalReturns.count ? self.portalReturns[i] : nil
          let keyed = portal.map { !$0.modifiers.isEmpty || $0.key != nil } ?? false
          let effResistance = (keyed || !self.remoteCrossingFlags.isEmpty) ? 0.0 : self.returnResistance
          let off = self.push(&st, p, dx, dy, side, effResistance, nil, edgeOverride: onEdge, fastReturn: true)
          self.retBy[key] = st
          return off
        },
        resetPortalPush: { i in self.retBy["portal\(i)"] = nil },
        checkOrdinaryEdges: { self.checkEdges(p, dx: dx, dy: dy, resetCheck: false) },
        onRetire: { token in emit(["event": "portalReturnRetire", "token": token]) }
      )
      switch step {
      case .localPortal(let index, let side, let offset, let local):
        finishPortalReturn(at: p, index: index, side: side, offset: offset, local: local)
      case .askDriver(let req):
        var msg: [String: Any] = [
          "event": "portalReturnCheck",
          "token": req.token,
          "candidates": req.candidates.map { [
            "portal": $0.index, "side": $0.side, "offset": $0.offset, "portalOffset": $0.local,
          ] },
        ]
        if returnArmEpoch > 0 { msg["armEpoch"] = returnArmEpoch }
        emit(msg)
      case .ordinaryEdgeCrossed, .none:
        break
      }
      return
    }
    _ = checkEdges(p, dx: dx, dy: dy)
  }

  /// The ordinary return edges: back to the driver, or on to the device behind one.
  @discardableResult
  private func checkEdges(_ p: CGPoint, dx: Double, dy: Double, resetCheck: Bool = true) -> Bool {
    var hit: (side: String, offset: Double)? = nil
    for side in returnSides {
      var st = retBy[side] ?? (push: 0.0, at: 0.0, since: 0.0)
      let off = push(&st, p, dx, dy, side, returnResistance, returnZones)
      retBy[side] = st
      if hit == nil, let off = off { hit = (side: side, offset: off) }
    }
    guard let found = hit else { return false }
    let stampedEpoch = returnArmEpoch > 0 ? returnArmEpoch : nil
    disarmReturnWatch(resetCheck: resetCheck)
    Flash.shared.leave(at: p, side: found.side)
    var out: [String: Any] = ["event": "return", "side": found.side, "offset": found.offset]
    if let epoch = stampedEpoch { out["armEpoch"] = epoch }
    if let d = returnDrag(at: p) { out["drag"] = d }
    let moving = WindowGrab.shared.take(keepUp: false)
    if moving != 0 { out["moving"] = moving; out["movingPid"] = WindowGrab.shared.pid } // a grabbed window goes along
    emit(out)
    return true
  }

  /// The first watched edge the pointer pushed through (its side and offset), if any.
  private func edgeCrossing(_ p: CGPoint, dx: Double, dy: Double) -> (side: String, offset: Double)? {
    var hit: (side: String, offset: Double)? = nil
    for side in sides {
      if !portals.isEmpty && portalCovers(p, side: side) { edgeBy[side] = nil; continue } // a portal owns its range
      var st = edgeBy[side] ?? (push: 0.0, at: 0.0, since: 0.0)
      let off = push(&st, p, dx, dy, side, resistance, edgeZones)
      edgeBy[side] = st
      if hit == nil, let off = off { hit = (side: side, offset: off) }
    }
    return hit
  }
#else
  func armReturn(on: Bool, side: String, resistance: Double) {
    watchLocal(on)
    if !on { portalReturn = nil }
    returnSide = on ? side : nil
    returnResistance = resistance
    ret.push = 0
  }

  /// Return-edge check while driven; called for local moves and for injected relative moves.
  func checkReturn(_ p: CGPoint, dx: Double, dy: Double, flags: CGEventFlags) {
    if arrival != nil, dx != 0 || dy != 0 {
      arrival = portalAdvanceArrival(arrival, now: now(), dx: dx, dy: dy, guardWindow: guardWindow)
    }
    guard !returnRequiresModifier || allowsCrossing(required: crossingModifier, flags: flags) else { ret.push = 0; return }
    let portalEdge: Bool? = portalReturn == nil ? nil : (portalReturnStops(for: flags).first.map { portalReturnContains(p, stop: $0) } ?? false)
    // Holding the crossing modifier (sent with the handover) crosses without resistance lag. Only a
    // return through the portal is softened: an ordinary edge keeps its resistance and full cooldown.
    let throughPortal = portalEdge == true
    let effResistance = (throughPortal && !remoteCrossingFlags.isEmpty) ? 0.0 : returnResistance
    guard let side = returnSide, let off = push(&ret, p, dx, dy, side, effResistance, returnZones,
                                               edgeOverride: portalEdge, fastReturn: throughPortal) else { return }
    returnSide = nil
    lastCross = now()
    Flash.shared.leave(at: p, side: side)
    var out: [String: Any] = ["event": "return", "offset": off]
    if let d = returnDrag(at: p) { out["drag"] = d }
    let moving = WindowGrab.shared.take(keepUp: false)
    if moving != 0 { out["moving"] = moving; out["movingPid"] = WindowGrab.shared.pid } // a grabbed window goes along
    emit(out)
  }
#endif

  private func watchLocal(_ on: Bool) {
    localWatch = on && takeBack
    localSince = now()
    localAcc = 0
  }

  /// This Mac's own mouse or trackpad while driven (injected events never get here): true once it
  /// takes the Mac back. The return watch stops with it, so this same motion can't send a `return`.
  private func noteLocal(_ type: CGEventType, _ dx: Double, _ dy: Double) -> Bool {
    guard localWatch, !capturing else { return false }
    let down = type == .leftMouseDown || type == .rightMouseDown || type == .otherMouseDown
    let moved = type == .mouseMoved || type == .leftMouseDragged || type == .rightMouseDragged || type == .otherMouseDragged
    guard down || moved else { return false }
    let t = now()
    if t - localSince < localGrace { return false }
    if moved {
      if t - localAt > 0.3 { localAcc = 0 }
      localAt = t
      localAcc += abs(dx) + abs(dy)
      if localAcc < localPx { return false }
    }
    localWatch = false
#if MULTI
    returnSides = []
    portalReturns = []
    remoteChordCheck = false
    returnArmEpoch = 0
    portalCheck.reset()
    lastReturnPoint = nil
#else
    returnSide = nil
#endif
    emit(["event": "local"])
    return true
  }

  /// The driver's left button still held in a file drag as the pointer goes back: it carries on
  /// there. Our drag in from it (DragIn) comes back (`back`: main cancels it here); a Finder drag
  /// ends on a catcher here and its files go over (`paths`).
  private func returnDrag(at p: CGPoint) -> [String: Any]? {
    guard injector.heldButtons.contains(0) else { return nil }
    if DragIn.shared.active { return ["back": true] }
    guard dragFiles else { return nil }
    let paths = draggedFiles()
    guard !paths.isEmpty else { return nil }
    injector.heldButtons.remove(0) // the catcher's button-up releases it
    DragIn.shared.swallowLocalDrag(at: p)
    log("return: drag through the edge, \(paths.count) file(s) on the drag pasteboard")
    return ["paths": paths]
  }

  /// The driver pressed the left button here (injected, so the tap doesn't see it): a drag that
  /// starts now is a new one (draggedFiles).
  func injectedLeftDown() {
    dragPbCount = NSPasteboard(name: .drag).changeCount
  }

  /// Accumulate outward motion on an outer edge; returns the offset when it went through.
  /// `fastReturn` is for an explicit portal reversal only: an ordinary edge keeps the full
  /// cooldown and the arrival guard, whatever its resistance.
  private func push(_ st: inout (push: Double, at: Double, since: Double), _ p: CGPoint, _ dx: Double, _ dy: Double,
                    _ side: String, _ resistance: Double, _ zones: [Zone]?, edgeOverride: Bool? = nil,
                    fastReturn: Bool = false) -> Double? {
    let out = side == "right" ? dx : side == "left" ? -dx : side == "bottom" ? dy : -dy
    // An inward move or a known portal miss breaks the push regardless of timing.
    guard out > 0, edgeOverride != false else { st.push = 0; return nil }
    let t = now()
    if t - st.at > 0.3 { st.push = 0 }
    let suppressed = fastReturn
      ? portalShouldSuppress(now: t, lastCross: lastCross, cooldown: cooldown,
                             arrival: arrival, side: side, guardWindow: guardWindow)
      : ordinaryShouldSuppress(now: t, lastCross: lastCross, cooldown: cooldown,
                               arrival: arrival, side: side, guardWindow: guardWindow)
    if suppressed {
      st.push = 0
      return nil
    }
    guard edgeOverride == true || Screens.isOuterEdge(p, side: side),
          zones.map({ z in z.contains { ($0.side == nil || $0.side == side) && $0.range.contains(Screens.offset(p, side: side)) } }) ?? true else {
      st.push = 0
      return nil
    }
    if st.push == 0 { st.since = t }
    st.push += out
    st.at = t
    guard st.push >= resistance, resistance <= 0 || t - st.since >= dwell else { return nil }
    st.push = 0
    return Screens.offset(p, side: side)
  }

  private func portalBounds(_ portal: Portal) -> CGRect? {
    if let target = portal.localTarget,
       target.display == portal.display || !Screens.isActive(target.display) { return nil }
    return Screens.bounds(of: portal.display)
  }

  private func portalCovers(_ p: CGPoint, side: String) -> Bool {
    portals.contains { portal in
      guard portal.side == side, let rect = portalBounds(portal) else { return false }
      guard rect.contains(p) else { return false }
      let vertical = side == "left" || side == "right"
      let length = vertical ? rect.height : rect.width
      guard length > 0 else { return false }
      let offset = Double(((vertical ? p.y : p.x) - (vertical ? rect.minY : rect.minX)) / length)
      return offset >= portal.from && (offset < portal.to || (portal.to == 1 && offset == 1))
    }
  }

  private func portalCrossing(_ event: CGEvent, dx: Double, dy: Double, previous: CGPoint?) -> (id: String, side: String, offset: Double, pin: CGPoint?, sourceRange: ClosedRange<Double>, localTarget: PortalTarget?)? {
    let p = event.location
    for portal in portals {
      guard let rect = portalBounds(portal) else { portalPush.removeValue(forKey: portal.id); continue }
      let vertical = portal.side == "left" || portal.side == "right"
      let coord = vertical ? p.y : p.x
      let origin = vertical ? rect.minY : rect.minX
      let length = vertical ? rect.height : rect.width
      if let previous = previous, (portal.flags.rawValue != 0 || portal.key != nil),
         event.flags.contains(portal.flags), portal.key.map({ localDown.contains($0) }) ?? true,
         !portalShouldSuppress(now: now(), lastCross: lastCross, cooldown: cooldown,
                               arrival: arrival, side: portal.side, guardWindow: guardWindow),
         let hit = portalSharedEdgeHit(from: previous, to: p, display: rect, side: portal.side,
                                       range: portal.from...portal.to, displays: Screens.displays()) {
        portalPush.removeValue(forKey: portal.id)
        // A fast move can jump the entire proximity band onto the next display.
        if stayFullscreen && FullscreenGuard.active() { return nil }
        return (portal.id, portal.side, hit.offset, hit.pin, portal.from...portal.to, portal.localTarget)
      }
      guard rect.contains(p), length > 0 else { portalPush.removeValue(forKey: portal.id); continue }
      let offset = Double((coord - origin) / length)
      guard offset >= portal.from, (offset < portal.to || (portal.to == 1 && offset == 1)),
            event.flags.contains(portal.flags), portal.key.map({ localDown.contains($0) }) ?? true else {
        portalPush.removeValue(forKey: portal.id)
        continue
      }
      var state = portalPush[portal.id] ?? (push: 0.0, at: 0.0, since: 0.0)
      // A portal with its own key chord crosses without resistance lag once that chord is held;
      // a shortcut-free portal keeps the normal edge resistance.
      let portalResistance = (portal.flags.rawValue != 0 || portal.key != nil) ? 0.0 : resistance
      let hit = push(&state, p, dx, dy, portal.side, portalResistance, nil, fastReturn: true)
      portalPush[portal.id] = state
      if hit != nil { return (portal.id, portal.side, offset, nil, portal.from...portal.to, portal.localTarget) }
    }
    return nil
  }

  private func handlePortalHit(_ hit: (id: String, side: String, offset: Double, pin: CGPoint?,
                                       sourceRange: ClosedRange<Double>, localTarget: PortalTarget?),
                               at location: CGPoint, flags: CGEventFlags) -> Bool {
    if let target = hit.localTarget {
      guard let targetRect = Screens.bounds(of: target.display),
            let to = portalLocalDestination(offset: hit.offset, sourceRange: hit.sourceRange,
                                            targetDisplay: targetRect,
                                            targetSide: target.side, targetRange: target.from...target.to) else {
        return false
      }
      Flash.shared.leave(at: hit.pin ?? location, side: hit.side)
      warp(to)
      arrived(side: target.side)
      Flash.shared.arrive(at: to, side: target.side)
      return true
    }
    startCapture(mouse: true, keyboard: cfgKeyboard, pin: hit.pin, side: hit.side)
    Flash.shared.leave(at: hit.pin ?? location, side: hit.side)
    emit(["event": "portal", "id": hit.id, "offset": hit.offset, "crossingFlags": crossingBits(flags)])
    return true
  }

  // MARK: tap callback

  private var lastSlowTap: UInt64 = 0
  static let tick: (UInt64, UInt64) = {
    var tb = mach_timebase_info_data_t()
    mach_timebase_info(&tb)
    return (UInt64(max(tb.numer, 1)), UInt64(max(tb.denom, 1)))
  }()

  // How long ago the event was made, in nanoseconds. Its timestamp is documented as nanoseconds
  // since startup, but may come in mach ticks (125/3 ns each on Apple silicon): take the reading
  // that is a possible age, nil when neither is.
  static func eventAge(now: UInt64, timestamp: UInt64, tick: (UInt64, UInt64) = Capture.tick) -> UInt64? {
    guard timestamp > 0 else { return nil }
    let limit: UInt64 = 10_000_000_000
    if now >= timestamp, now - timestamp < limit { return now - timestamp }
    let (n, d) = tick
    let scaled = timestamp / d * n + timestamp % d * n / d
    if now >= scaled, now - scaled < limit { return now - scaled }
    return nil
  }

  func handle(_ type: CGEventType, _ event: CGEvent) -> Unmanaged<CGEvent>? {
    let pass = Unmanaged.passUnretained(event)
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      if let t = tap { CGEvent.tapEnable(tap: t, enable: true) }
      syncPhysicalKeys()
      return pass
    }
    let marker = event.getIntegerValueField(.eventSourceUserData)
    if marker == injectedMark || deferredKeys.owns(marker) { return pass }
#if MULTI
    localScreenActivity(type, event)
#endif
    let arrived = DispatchTime.now().uptimeNanoseconds
    if let age = Capture.eventAge(now: arrived, timestamp: event.timestamp), age > 50_000_000,
       lastSlowTap == 0 || arrived - lastSlowTap >= 5_000_000_000 {
      lastSlowTap = arrived
      let ms = Double(age) / 1_000_000
      writerQueue.async { log(String(format: "input tap event age %.1f ms", ms)) }
    }
    if Capture.gestureTypes.contains(type.rawValue) { return onGesture(event) ? nil : pass }
    if type.rawValue == Capture.systemDefined { return onSystemKey(event) ? nil : pass }
    switch type {
    case .flagsChanged: return onFlags(event) ? nil : pass
    case .keyDown, .keyUp: return onKey(event, down: type == .keyDown) ? nil : pass
    default: return onMouse(type, event) ? nil : pass
    }
  }

  func handleSession(_ type: CGEventType, _ event: CGEvent) -> Unmanaged<CGEvent>? {
    let pass = Unmanaged.passUnretained(event)
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      deferredKeys.reset()
      if let t = sessionTap { CGEvent.tapEnable(tap: t, enable: true) }
      return pass
    }
    guard type == .keyDown || type == .keyUp else { return pass }
    let marker = event.getIntegerValueField(.eventSourceUserData)
    guard deferredKeys.owns(marker) else { return pass }
    // A key retired by Stop must not reach a new crossing or the local app.
    guard capturing, capKeyboard else { return nil }
    let kc = UInt16(event.getIntegerValueField(.keyboardEventKeycode))
    let down = type == .keyDown
    let key = deferredKey(event, vk: kc, down: down)
    guard deferredKeys.consume(marker, key: key) else { return nil }
    if stopForEmergencyKey(event, vk: kc, down: down) { return nil }
    forwardCapturedKey(event, keyVK: kc, down: down)
    return nil
  }

  private func deferredKey(_ event: CGEvent, vk: UInt16, down: Bool) -> DeferredSyntheticKeys.Key {
    DeferredSyntheticKeys.Key(pid: Int32(clamping: event.getIntegerValueField(.eventSourceUnixProcessID)),
                              vk: vk, down: down, timestamp: event.timestamp)
  }

  private func ev(_ fields: [String: Any]) {
#if TDFAST
    var f = fields
    NativeLane.shared.fence(&f) // a click, key, wheel or gesture: its event number and fence (Lane.swift)
    emit(["event": "ev", "ev": f])
#else
    emit(["event": "ev", "ev": fields])
#endif
  }

  /// Returns true to swallow.
  private func onFlags(_ e: CGEvent) -> Bool {
    let kc = UInt16(e.getIntegerValueField(.keyboardEventKeycode))
    physicalKeys.recordFlags(keyCode: kc, flags: e.flags)
    if !capturing && edgeEnabled { _ = crossingAllowed(e.flags) }
    if capturing && capMouse && crossingWatch {
      ev(["t": "k.mod", "flags": crossingBits(e.flags)])
    }
    let flags = e.flags.rawValue
    if let dev = hkKeys[kc] { // the hotkey
      let down = flags & dev != 0
      if hotkeyStep(down: down) {
        hkPending = nil
        if capturing {
          stopCapture(side: nil, offset: nil) // stop locally first, even if main is stuck
          emit(["event": "hotkey", "local": true])
          return true
        }
        emit(["event": "hotkey"])
      }
      guard capturing && capKeyboard, let code = KeyCodes.code(kc, kbType: e.getIntegerValueField(.keyboardEventKeyboardType)) else {
        if down { localDown.insert(kc) } else { localDown.remove(kc); swallowUps.remove(kc) }
        return false
      }
      if down {
        hkPending = kc // wait: a shortcut sends it, a tap doesn't
      } else if localDown.remove(kc) != nil {
        return false // pressed at home: release at home
      } else if remoteDown.remove(kc) != nil {
        ev(["t": "k.ku", "code": code])
      } else if hkPending == kc {
        hkPending = nil
      }
      return true
    }
    hkStage = 0
    flushHotkey()
    guard let code = KeyCodes.code(kc, kbType: e.getIntegerValueField(.keyboardEventKeyboardType)) else { return capturing && capKeyboard }
    if kc == 0x39 { // Caps Lock toggles: send a full press
      if capturing && capKeyboard { ev(["t": "k.kd", "code": code]); ev(["t": "k.ku", "code": code]); return true }
      return false
    }
    if code == "Fn" { // 🌐: the other computer switches its layout on a tap of it (Inject.key)
      guard capturing && capKeyboard else { return false }
      ev(["t": e.flags.contains(.maskSecondaryFn) ? "k.kd" : "k.ku", "code": code])
      return true
    }
    guard let m = KeyCodes.modifiers[code] else { return capturing && capKeyboard }
    let down = flags & m.device != 0
    if capturing && capKeyboard {
      if down { syntheticMods.relinquishModifier(vk: kc, remoteDown: &remoteDown) }
      if !down && localDown.remove(kc) != nil { return false } // pressed at home: release at home
      if down { remoteDown.insert(kc) } else { remoteDown.remove(kc) }
      ev(["t": down ? "k.kd" : "k.ku", "code": code])
      return true
    }
    if down { localDown.insert(kc) } else { localDown.remove(kc); swallowUps.remove(kc) }
    return false
  }

  // Trackpad gestures. Event types outside CGEventType: 18 rotate, 19/20 begin/end
  // gesture, 29 gesture (pinch, smart zoom, swipe), 30 dock control (the system's 3/4-finger swipes
  // and pinches: Mission Control, Spaces, App Exposé, Launchpad, Show Desktop), 31 swipe, 32 smart zoom.
  static let gestureTypes: Set<UInt32> = [18, 19, 20, 29, 30, 31, 32]
  static let systemDefined: UInt32 = 14 // NX_SYSDEFINED
  // Private gesture fields (as WindowServer fills them for dock swipes).
  private static let fHidType = CGEventField(rawValue: 110)!, fMotion = CGEventField(rawValue: 123)!,
    fProgress = CGEventField(rawValue: 124)!, fPhase = CGEventField(rawValue: 132)!, fExit = CGEventField(rawValue: 129)!

  /// While capturing: send what the gesture means (k.ge) and swallow it, so it doesn't also act on
  /// this Mac. At home: pass it through.
  private func onGesture(_ e: CGEvent) -> Bool {
    guard capturing && capMouse else { return false }
    guard gestures else { return true }
    if e.getIntegerValueField(Capture.fHidType) == 23 { // dock swipe
      // Streamed as it happens (a Mac on the other side replays it, so Spaces and Mission Control
      // follow the fingers); the end also says what it meant, for a PC (`mean`).
      let ph = e.getIntegerValueField(Capture.fPhase) // 1 began, 2 changed, 4 ended, 8 cancelled
      let motion = e.getIntegerValueField(Capture.fMotion) // 1 horizontal, 2 vertical, 3/4 pinch
      let progress = e.getDoubleValueField(Capture.fProgress)
      if ph == 1 || dock == nil { dock = (motion, 0) }
      let m = dock?.motion ?? motion
      var out: [String: Any] = ["t": "k.ge", "g": "dock", "motion": m, "v": progress,
                                "phase": ph == 1 ? "begin" : ph == 4 ? "end" : ph == 8 ? "cancel" : "change"]
      if ph == 1 || ph == 2 { dock = (m, progress) }
      if ph == 4 || ph == 8 {
        let p = ph == 4 ? progress : 0
        out["exit"] = e.getDoubleValueField(Capture.fExit)
        if ProcessInfo.processInfo.environment["MACSHARE_DEBUG_GESTURES"] != nil { log("dock swipe motion \(m) progress \(p)") }
        if abs(p) > 0.1 {
          out["mean"] = m == 1 ? (p < 0 ? "spaceLeft" : "spaceRight") // sign swapped: the PC went the wrong way
            : m == 2 ? (p < 0 ? "overview" : "appWindows") // up: Mission Control; down: App Exposé
            : (p < 0 ? "launcher" : "desktop") // pinch in: Launchpad; spread: desktop
        }
        dock = nil
      }
      ev(out)
      return true
    }
    guard let n = NSEvent(cgEvent: e) else { return true }
    let phase = n.phase.contains(.began) ? "begin" : n.phase.contains(.ended) || n.phase.contains(.cancelled) ? "end" : "change"
    switch n.type {
    case .magnify: ev(["t": "k.ge", "g": "zoom", "v": Double(n.magnification), "phase": phase])
    case .smartMagnify: ev(["t": "k.ge", "g": "smartZoom"])
    case .rotate: ev(["t": "k.ge", "g": "rotate", "v": Double(n.rotation), "phase": phase])
    case .swipe: if n.deltaX != 0 { ev(["t": "k.ge", "g": n.deltaX > 0 ? "back" : "forward"]) }
    default: break
    }
    return true
  }

  /// The held hotkey turned out to be part of a shortcut: send its press now, before the key.
  private func flushHotkey() {
    guard let kc = hkPending, capturing && capKeyboard, let code = KeyCodes.code(kc) else { hkPending = nil; return }
    hkPending = nil
    syntheticMods.relinquishModifier(vk: kc, remoteDown: &remoteDown)
    remoteDown.insert(kc)
    ev(["t": "k.kd", "code": code])
  }

  @discardableResult
  private func forwardCapturedKey(_ e: CGEvent, keyVK: UInt16, down: Bool) -> Bool {
    let kbType = e.getIntegerValueField(.keyboardEventKeyboardType)
    guard let code = KeyCodes.code(keyVK, kbType: kbType) else { return true }
    let pid = Int32(clamping: e.getIntegerValueField(.eventSourceUnixProcessID))
    let repeatFlag = e.getIntegerValueField(.keyboardEventAutorepeat) != 0
    if down {
      if let planned = syntheticMods.planKeyDown(
        sourcePid: pid, ownPid: ownPid, flags: e.flags.rawValue, keyVK: keyVK, keyDom: code,
        isAutorepeat: repeatFlag, remoteDown: remoteDown, localDown: localDown) {
        for action in planned {
          if action.down { remoteDown.insert(action.vk) }
          ev(["t": action.down ? "k.kd" : "k.ku", "code": action.domCode])
        }
        return true
      }
      remoteDown.insert(keyVK)
      ev(["t": "k.kd", "code": code])
    } else {
      if let planned = syntheticMods.planKeyUp(
        sourcePid: pid, ownPid: ownPid, keyVK: keyVK, keyDom: code, remoteDown: &remoteDown) {
        for action in planned {
          ev(["t": action.down ? "k.kd" : "k.ku", "code": action.domCode])
        }
        return true
      }
      remoteDown.remove(keyVK)
      ev(["t": "k.ku", "code": code])
    }
    return true
  }

  private func stopForEmergencyKey(_ e: CGEvent, vk kc: UInt16, down: Bool) -> Bool {
    // Stop locally before asking main to release the peer. A synthetic event's flags may
    // only be available at the session tap.
    guard emergencyActive || capturing,
          emergencyShortcut.matches(keyCode: kc, flags: e.flags, down: down,
                                    kbType: e.getIntegerValueField(.keyboardEventKeyboardType)) else { return false }
    let wasCapturing = capturing
    emergencyGate.stop()
    if wasCapturing { stopCapture(side: nil, offset: nil) }
    else {
      DragIn.shared.cancel() // avoid dropping a file when releasing the injected mouse button
      injector.releaseAll()
    }
#if MULTI
    returnSides = []
    portalReturns = []
    remoteChordCheck = false
    returnArmEpoch = 0
    portalCheck.reset()
    lastReturnPoint = nil
    edgeBy.removeAll()
#else
    returnSide = nil
#endif
    localWatch = false
    emergencyActive = false
    edgeEnabled = false
    swallowUps.insert(kc)
    emit(["event": "emergency"])
    return true
  }

  private func onKey(_ e: CGEvent, down: Bool) -> Bool {
    let kc = UInt16(e.getIntegerValueField(.keyboardEventKeycode))
    physicalKeys.recordKey(kc, down: down)
    hkStage = 0
    if down { flushHotkey() }
    if stopForEmergencyKey(e, vk: kc, down: down) { return true }
    if down && swallowUps.contains(kc) { return true } // suppress autorepeat until the release
    if capturing && capKeyboard {
      if !down && localDown.remove(kc) != nil { return false }
      if let t = sessionTap, CGEvent.tapIsEnabled(tap: t) {
        let key = deferredKey(e, vk: kc, down: down)
        let waiting = deferredKeys.hasPendingDown(pid: key.pid, vk: kc)
        if waiting || (down && shouldDeferSyntheticKeyDown(
          sourcePid: key.pid, ownPid: ownPid, flags: e.flags.rawValue)) {
          if let marker = deferredKeys.insert(key) {
            e.setIntegerValueField(.eventSourceUserData, value: marker)
            return false
          }
          if waiting { deferredKeys.discard(pid: key.pid, vk: kc) }
        }
      }
      return forwardCapturedKey(e, keyVK: kc, down: down)
    }
    if !down && swallowUps.remove(kc) != nil { return true } // pressed on the other machine
    if down { localDown.insert(kc) } else { localDown.remove(kc) }
    return false
  }

  // Volume, brightness and media keys (NX_SYSDEFINED, subtype 8): to the other computer while the
  // keyboard is there, as k.kd / k.ku with their codes (KeyCodes.system). Anything else stays here.
  private func onSystemKey(_ e: CGEvent) -> Bool {
    guard capturing && capKeyboard, let ns = NSEvent(cgEvent: e), ns.subtype.rawValue == 8 else { return false }
    let d = ns.data1
    guard let code = KeyCodes.fromSystem[(d & 0xFFFF0000) >> 16] else { return false }
    let state = (d & 0xFF00) >> 8 // 0x0A down, 0x0B up
    guard state == 0x0A || state == 0x0B else { return false }
    hkStage = 0
    ev(["t": state == 0x0A ? "k.kd" : "k.ku", "code": code])
    return true
  }

  // Warm the snapshot on approach, including shortcut portals on shared display seams.
  private func nearCrossing(_ p: CGPoint) -> Bool {
    let margin: CGFloat = 32
#if MULTI
    if sides.contains(where: { Screens.isOuterEdge(p, side: $0, margin: margin) }) { return true }
#else
    if Screens.isOuterEdge(p, side: side, margin: margin) { return true }
#endif
    return portals.contains { portal in
      guard let d = portalBounds(portal), d.contains(p) else { return false }
      switch portal.side {
      case "right": return p.x >= d.maxX - margin
      case "left": return p.x <= d.minX + margin
      case "bottom": return p.y >= d.maxY - margin
      default: return p.y <= d.minY + margin
      }
    }
  }

  private func crossingAllowed(_ flags: CGEventFlags, at point: CGPoint? = nil) -> Bool {
    if stayFullscreen, let point, nearCrossing(point), FullscreenGuard.active() {
      portalPush.removeAll()
#if MULTI
      edgeBy.removeAll()
#else
      edge.push = 0
#endif
      return false
    }
    return crossingModifierGate(required: crossingModifier, flags: flags) {
#if MULTI
      edgeBy.removeAll()
#else
      edge.push = 0
#endif
    }
  }

  private func onMouse(_ type: CGEventType, _ e: CGEvent) -> Bool {
    var type = type
    let dx = e.getDoubleValueField(.mouseEventDeltaX), dy = e.getDoubleValueField(.mouseEventDeltaY)
    // Move windows (Grab.swift): the move key and a click grab a window, never while capturing.
    let grab = WindowGrab.shared
    if type == .leftMouseUp && grab.upPending { _ = grab.up(); return true }
    if !capturing {
      if type == .leftMouseDown && grab.tryGrab(at: e.location, flags: e.flags.rawValue) { return true }
      if grab.grabbing && type == .leftMouseDragged { e.type = .mouseMoved; type = .mouseMoved } // the system never saw the press
      if grab.grabbing && type == .mouseMoved { grab.move(to: e.location) }
    }
    let isDown = type == .leftMouseDown || type == .rightMouseDown || type == .otherMouseDown
    let isUp = type == .leftMouseUp || type == .rightMouseUp || type == .otherMouseUp
    if isDown {
      hkStage = 0
      flushHotkey() // Ctrl/⌘-click with the hotkey key
    }

    if capturing && capMouse {
      // Keep the hidden pointer where it left, even if the freeze lapsed (it moved on its own before).
      if let pin = pinnedAt, abs(e.location.x - pin.x) > 0.5 || abs(e.location.y - pin.y) > 0.5 {
        CGWarpMouseCursorPosition(pin)
        CGAssociateMouseAndMouseCursorPosition(0)
      }
      if isDown || isUp {
        let b = type == .leftMouseDown || type == .leftMouseUp ? 0
          : type == .rightMouseDown || type == .rightMouseUp ? 1 : Int(e.getIntegerValueField(.mouseEventButtonNumber))
        ev(["t": isDown ? "k.md" : "k.mu", "b": b])
      } else if type == .scrollWheel {
        if e.getIntegerValueField(.scrollWheelEventIsContinuous) != 0 {
          ev(["t": "k.wh", "mode": "pixel",
              "dx": -e.getDoubleValueField(.scrollWheelEventPointDeltaAxis2),
              "dy": -e.getDoubleValueField(.scrollWheelEventPointDeltaAxis1),
              "momentum": e.getIntegerValueField(.scrollWheelEventMomentumPhase) != 0])
        } else {
          ev(["t": "k.wh", "mode": "line",
              "dx": -e.getDoubleValueField(.scrollWheelEventFixedPtDeltaAxis2),
              "dy": -e.getDoubleValueField(.scrollWheelEventFixedPtDeltaAxis1)])
        }
      } else if dx != 0 || dy != 0 {
#if TDFAST
        switch NativeLane.shared.move(dx, dy) {
        case .sent: break // it went on the input lane (Lane.swift)
        case .plain: emitPointerMove(dx: dx, dy: dy)
        case .fields(let fields): ev(fields)
        }
#else
        emitPointerMove(dx: dx, dy: dy)
#endif
        Shake.feed(dx, dy) // after it went: shaken, the pointer comes home (Shake.swift)
      }
      return true
    }

    if noteLocal(type, dx, dy) { return false } // ours again: the event goes on here as it is
#if MULTI
    if type != .mouseMoved { updateReturnPosition(e.location) }
#endif
    let moving = type == .mouseMoved || (type == .leftMouseDragged && dragFiles)
    let allowed = !capturing && edgeEnabled ? crossingAllowed(e.flags, at: moving ? e.location : nil) : true
    // A local file drag moves the pointer like a mouse move (which checkReturn counts): count its
    // inward travel once per event, so dragging back through the edge is not held to the full guard
    // window. It never starts a portal.
    if type == .leftMouseDragged,
       portalDragCountsArrival(capturing: capturing, edgeEnabled: edgeEnabled, dragFiles: dragFiles, allowed: allowed) {
      arrival = portalAdvanceArrival(arrival, now: now(), dx: dx, dy: dy, guardWindow: guardWindow)
    }
    if type == .leftMouseDown && edgeEnabled && dragFiles { dragPbCount = NSPasteboard(name: .drag).changeCount }
    // A file drag pushed through the crossing edge carries the files over.
#if MULTI
    if type == .leftMouseDragged, !capturing, edgeEnabled, dragFiles, allowed,
       let hit = edgeCrossing(e.location, dx: dx, dy: dy) {
      let paths = draggedFiles()
      log("edge: drag through the edge, \(paths.count) file(s) on the drag pasteboard")
      if !paths.isEmpty {
        startCapture(mouse: true, keyboard: cfgKeyboard, side: hit.side)
        DragIn.shared.swallowLocalDrag(at: e.location) // Finder's drag ends here, quietly
        Flash.shared.leave(at: e.location, side: hit.side)
        emit(["event": "edge", "side": hit.side, "offset": hit.offset, "drag": ["paths": paths]])
        return true
      }
    }
#else
    if type == .leftMouseDragged, !capturing, edgeEnabled, dragFiles, allowed, !portalCovers(e.location, side: side),
       let off = push(&edge, e.location, dx, dy, side, resistance, edgeZones) {
      let paths = draggedFiles()
      log("edge: drag through the edge, \(paths.count) file(s) on the drag pasteboard")
      if !paths.isEmpty {
        startCapture(mouse: true, keyboard: cfgKeyboard, side: side)
        DragIn.shared.swallowLocalDrag(at: e.location) // Finder's drag ends here, quietly
        Flash.shared.leave(at: e.location, side: side)
        emit(["event": "edge", "offset": off, "crossingFlags": crossingBits(e.flags), "drag": ["paths": paths]])
        return true
      }
    }
#endif
    if type == .mouseMoved {
      // The system's own button state: counting downs and ups here stuck at 1 when the tap missed
      // an up (disabled by a timeout meanwhile), and nothing crossed again until a restart.
      let previous = lastPortalPoint.flatMap { now() - $0.at <= 0.25 ? $0.point : nil }
      lastPortalPoint = (e.location, now())
      let canCross = !capturing && edgeEnabled && allowed
      let buttonsUp = canCross && NSEvent.pressedMouseButtons == 0
      if buttonsUp, !portals.isEmpty, let hit = portalCrossing(e, dx: dx, dy: dy, previous: previous) {
        return handlePortalHit(hit, at: e.location, flags: e.flags)
      }
#if MULTI
      if canCross, buttonsUp || grab.grabbing,
         let hit = edgeCrossing(e.location, dx: dx, dy: dy) {
        startCapture(mouse: true, keyboard: cfgKeyboard, side: hit.side) // capture first, so no motion leaks
        Flash.shared.leave(at: e.location, side: hit.side)
        var out: [String: Any] = ["event": "edge", "side": hit.side, "offset": hit.offset]
        let moving = grab.take(keepUp: true)
        if moving != 0 { out["moving"] = moving; out["movingPid"] = WindowGrab.shared.pid } // a grabbed window goes along
        emit(out)
        return true
      }
#else
      // A portal owns its range: the automatic path must not bypass its shortcut.
      if portalCovers(e.location, side: side) { checkReturn(e.location, dx: dx, dy: dy, flags: e.flags); return false }
      if canCross, buttonsUp || grab.grabbing,
         let off = push(&edge, e.location, dx, dy, side, resistance, edgeZones) {
        startCapture(mouse: true, keyboard: cfgKeyboard, side: side) // capture first, so no motion leaks
        Flash.shared.leave(at: e.location, side: side)
        var out: [String: Any] = ["event": "edge", "offset": off, "crossingFlags": crossingBits(e.flags)]
        let moving = grab.take(keepUp: true)
        if moving != 0 { out["moving"] = moving; out["movingPid"] = WindowGrab.shared.pid } // a grabbed window goes along
        emit(out)
        return true
      }
#endif
      checkReturn(e.location, dx: dx, dy: dy, flags: e.flags)
    }
    return false
  }

  /// Files on the drag pasteboard, if a drag started since the left button went down.
  private func draggedFiles() -> [String] {
    let pb = NSPasteboard(name: .drag)
    guard pb.changeCount != dragPbCount else { return [] }
    let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    return urls.map { $0.path }
  }

  /// Double-tap: down, up, down, up — each step within the double-tap window.
  private func hotkeyStep(down: Bool) -> Bool {
    let t = now(), win = 0.4
    switch hkStage {
    case 0: if down { hkStage = 1; hkAt = t }
    case 1: if !down { hkStage = t - hkAt < win ? 2 : 0; hkAt = t }
    case 2: if down { if t - hkAt < win { hkStage = 3 } else { hkStage = 1 }; hkAt = t }
    case 3:
      if !down {
        hkStage = 0
        return t - hkAt < win
      }
    default: hkStage = 0
    }
    return false
  }
}
