// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// macshare-helper: JSON lines on stdin (requests) / stdout (replies + events). Logs go to stderr.
// Request {"id":1,"cmd":"...",...} -> {"id":1,"ok":true,...} | {"id":1,"ok":false,"error":"..."}.
// Requests without "id" get no reply. Events: {"event":"..."}. Exits when stdin closes.
import Cocoa
import ClipboardImageBridge
import IOKit.hid

// One serial queue writes stdout, so lines never interleave.
let writerQueue = DispatchQueue(label: "macshare.writer")
private let stdoutNewline = Data([0x0A])

func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj) else {
    log("cannot encode \(obj)")
    return
  }
  writerQueue.async {
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(stdoutNewline)
  }
}

/// Captured k.mm. Same parsed object as emit(["event":"ev","ev":["t":"k.mm","dx":dx,"dy":dy]]).
func emitPointerMove(dx: Double, dy: Double) {
  guard let data = helperPointerMoveJSON(dx: dx, dy: dy) else {
    emit(["event": "ev", "ev": ["t": "k.mm", "dx": dx, "dy": dy]])
    return
  }
  writerQueue.async {
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(stdoutNewline)
  }
}

func log(_ s: String) {
  FileHandle.standardError.write(Data("[helper] \(s)\n".utf8))
}

func reply(_ id: Any?, _ fields: [String: Any] = [:]) {
  guard let id = id else { return }
  emit(helperReplyObject(id: id, fields: fields))
}

func replyError(_ id: Any?, _ message: String) {
  if id == nil { log("error: \(message)"); return }
  emit(["id": id!, "ok": false, "error": message])
}

/// Why remote input is paused. Hidden while a switch is still opening stays
/// "overview": that read is not a safe place to send a touch.
func spaceHoldWhy(_ input: PollInput) -> String {
  switch input {
  case .unreadable, .ambiguousHost:
    return "accessibility"
  case .show:
    return "overview"
  }
}

private let spacesLookQueue = DispatchQueue(label: "macshare.spaces-look", qos: .userInitiated)
private let helperWorkQueue = DispatchQueue(label: "macshare.work", qos: .userInitiated)
private var lastSlowLook: TimeInterval = -.infinity
private var lastSlowHandle: TimeInterval = -.infinity

private func readSpacesLook(_ id: Any?) {
  let hosts = MissionControlAccess.hosts()
  let recovery = SpaceOverview.shared.lookRecovery()
  spacesLookQueue.async {
    let started = ProcessInfo.processInfo.systemUptime
    let result = MacSpaces.look()
    let overview: PollInput = result["error"] == nil || recovery != nil
      ? MissionControlAccess.snapshot(hosts: hosts) : .unreadable
    let move = InputRecovery.allowRestore(phase: .releasing, input: overview)
      ? recovery?.checkMove?() ?? .pending : .pending
    let trusted = AXIsProcessTrusted()
    let finished = ProcessInfo.processInfo.systemUptime
    let ms = (finished - started) * 1000
    if ms > 50 && finished - lastSlowLook >= 5 {
      lastSlowLook = finished
      log(String(format: "spacesLook took %.1f ms", ms))
    }
    DispatchQueue.main.async {
      recovery?.finish(overview, move)
      if let err = result["error"] as? String { replyError(id, err); return }
      var looked = result
      let held = injector.remoteOverview
      looked["ax"] = trusted
      looked["inputHeld"] = held
      looked["overview"] = OverviewReport.token(overview)
      if held { looked["holdWhy"] = spaceHoldWhy(overview) }
      reply(id, looked)
    }
  }
}

let virtualDisplays = VirtualDisplays()
let injector = Injector()
let pasteboardWatch = PasteboardWatch()

/// kvmConfig / armReturn `zones` (shared/kvm-geom.js zonesText, shared/layout-world.js): "0.1-0.5,0.7-1"
/// (a little wider, for rounding), "none" (nothing crosses), anything else nil (the whole side). An entry
/// may name its side, "top:0.56-0.94" (the Multi-device monitor map, #225): it counts only there.
func zones(_ v: Any?) -> [Zone]? {
  guard let text = v as? String else { return nil }
  if text == "none" { return [] }
  let sides: Set<String> = ["left", "right", "top", "bottom"]
  var out: [Zone] = []
  for part in text.split(separator: ",") {
    var side: String? = nil
    var range = Substring(part)
    if let colon = part.firstIndex(of: ":") {
      let name = String(part[..<colon])
      guard sides.contains(name) else { continue }
      side = name
      range = part[part.index(after: colon)...]
    }
    let ab = range.split(separator: "-").compactMap { Double($0) }
    if ab.count == 2 && ab[0] <= ab[1] { out.append(Zone(side: side, range: (ab[0] - 0.002)...(ab[1] + 0.002))) }
  }
  return out.isEmpty ? nil : out
}

func handle(_ line: String) {
  if let move = helperInjectMove(line) {
    Capture.shared.touch()
    injector.moveRel(move.dx, move.dy)
    return
  }
  if let move = helperInputMove(line) {
    Capture.shared.touch()
    injector.moveAbsolute(x: move.x, y: move.y, bounds: CGRect(x: move.minX, y: move.minY, width: move.width, height: move.height))
    return
  }
  guard let data = line.data(using: .utf8),
        let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
        let cmd = msg["cmd"] as? String
  else {
    log("bad line: \(line.prefix(200))")
    return
  }
  let id = msg["id"]
  Capture.shared.touch() // every command is a keepalive for the capture dead-man
  let num = { (k: String, d: Double) in (msg[k] as? NSNumber)?.doubleValue ?? d }
  let started = ProcessInfo.processInfo.systemUptime
  defer {
    let finished = ProcessInfo.processInfo.systemUptime
    let ms = (finished - started) * 1000
    if ms > 50 && finished - lastSlowHandle >= 5 {
      lastSlowHandle = finished
      let name = cmd
      writerQueue.async { log(String(format: "main handle %@ took %.1f ms", name, ms)) }
    }
  }
  switch cmd {
  case "portalCapabilities":
#if MULTI
    reply(id, ["version": 3, "chordCheck": true, "localDisplays": true])
#else
    reply(id, ["version": 3, "localDisplays": true])
#endif
  case "kvmConfig":
    Capture.shared.emergencyShortcut = EmergencyShortcut((msg["emergencyKeys"] as? String) ?? EmergencyShortcut.fallback)
    Capture.shared.edgeZones = zones(msg["zones"])
    Capture.shared.crossingModifier = (msg["crossingModifier"] as? String) ?? ""
    Capture.shared.stayFullscreen = (msg["stayFullscreen"] as? Bool) ?? false // #373
    Capture.shared.takeBack = (msg["takeBack"] as? Bool) ?? true
    Capture.shared.portals = ((msg["portals"] as? [[String: Any]]) ?? []).compactMap { value in
      guard let id = value["id"] as? String, let source = value["source"] as? [String: Any],
            let display = source["display"] as? String, let displayID = UInt32(display),
            let side = source["side"] as? String, ["left", "right", "top", "bottom"].contains(side),
            let from = (source["from"] as? NSNumber)?.doubleValue,
            let to = (source["to"] as? NSNumber)?.doubleValue, from >= 0, to <= 1, from < to,
            let mods = value["modifiers"] as? [String], let key = value["key"] as? String else { return nil }
      var flags: CGEventFlags = []
      for mod in mods {
        switch mod {
        case "Command": flags.insert(.maskCommand)
        case "Control": flags.insert(.maskControl)
        case "Alt": flags.insert(.maskAlternate)
        case "Shift": flags.insert(.maskShift)
        default: return nil
        }
      }
      let vk = key.isEmpty ? nil : KeyCodes.vk(key)
      if !key.isEmpty && vk == nil { return nil }
      var localTarget: Capture.PortalTarget? = nil
      if (value["local"] as? Bool) == true {
        guard let target = value["target"] as? [String: Any],
              let tDisplay = target["display"] as? String, let tDisplayID = UInt32(tDisplay),
              tDisplayID != displayID,
              let tSide = target["side"] as? String, ["left", "right", "top", "bottom"].contains(tSide),
              let tFrom = (target["from"] as? NSNumber)?.doubleValue,
              let tTo = (target["to"] as? NSNumber)?.doubleValue, tFrom >= 0, tTo <= 1, tFrom < tTo else { return nil }
        localTarget = Capture.PortalTarget(display: tDisplayID, side: tSide, from: tFrom, to: tTo)
      }
      return Capture.Portal(id: id, side: side, display: displayID, from: from, to: to, flags: flags, key: vk, localTarget: localTarget)
    }
    guard Capture.shared.startTap() else { return replyError(id, "event tap failed (Accessibility / Input Monitoring)") }
    Flash.shared.prepare()
#if MULTI
    // `sides` (every edge with a device behind it, Multi-device); `side` alone is one edge.
    let sides = (msg["sides"] as? [String]) ?? [(msg["side"] as? String) ?? "right"]
    Capture.shared.configure(sides: sides, resistance: num("resistancePx", 120),
                             edgeEnabled: (msg["driveOther"] as? Bool) ?? false, keyboard: (msg["keyboard"] as? Bool) ?? true,
                             dragFiles: (msg["dragFiles"] as? Bool) ?? true, hotkey: (msg["hotkey"] as? String) ?? "AltRight",
                             cooldown: num("cooldownMs", 250) / 1000)
#else
    Capture.shared.configure(side: (msg["side"] as? String) ?? "right", resistance: num("resistancePx", 120),
                             edgeEnabled: (msg["driveOther"] as? Bool) ?? false, keyboard: (msg["keyboard"] as? Bool) ?? true,
                             dragFiles: (msg["dragFiles"] as? Bool) ?? true, hotkey: (msg["hotkey"] as? String) ?? "AltRight",
                             cooldown: num("cooldownMs", 250) / 1000)
#endif
    Capture.shared.gestures = (msg["gestures"] as? Bool) ?? true
    Capture.shared.dwell = num("dwellMs", 150) / 1000
    reply(id)
  case "gesture": // A gesture from the other computer, done by macOS itself
    GesturePost.handle(msg)
  case "capture":
    if (msg["on"] as? Bool) == true {
      Capture.shared.startCapture(mouse: (msg["mouse"] as? Bool) ?? true, keyboard: (msg["keyboard"] as? Bool) ?? true)
      let at = CGEvent(source: nil)?.location ?? .zero
      // File Shelf's portal: the files dragged from the shelf go on as a drag there, so the drag here ends quietly.
      if (msg["swallowDrag"] as? Bool) == true { DragIn.shared.swallowLocalDrag(at: at) }
      Flash.shared.leave(at: at, side: nil) // the hotkey
    } else {
      Capture.shared.stopCapture(side: msg["side"] as? String, offset: (msg["offset"] as? NSNumber)?.doubleValue)
    }
    reply(id)
  case "keepalive":
    break
  case "crossingWatch":
    Capture.shared.watchCrossingFlags()
  case "crossingFlags":
    Capture.shared.remoteCrossingFlags = crossingFlags((msg["flags"] as? Int) ?? 0)
    Capture.shared.crossingFlagsPending = (msg["pending"] as? Bool) ?? false
  case "emergencyActive":
    Capture.shared.setEmergencyActive((msg["on"] as? Bool) ?? false)
    reply(id)
  case "place":
    let center = (msg["center"] as? Bool) == true
    let side = center ? nil : msg["side"] as? String
    let to = Screens.edgePoint(side: side, offset: center ? nil : (msg["offset"] as? NSNumber)?.doubleValue)
    Capture.shared.warp(to)
    Capture.shared.arrived(side: side)
    Flash.shared.arrive(at: to, side: side) // the PC's pointer arrives here
    reply(id)
  case "placePortal":
    guard let display = msg["display"] as? String, let displayID = UInt32(display),
          CGDisplayIsActive(displayID) != 0,
          let side = msg["side"] as? String, ["left", "right", "top", "bottom"].contains(side),
          let deadline = (msg["deadlineMs"] as? NSNumber)?.doubleValue,
          portalPlacementIsFresh(deadlineMs: deadline, nowMs: Date().timeIntervalSince1970 * 1000),
          let offset = (msg["offset"] as? NSNumber)?.doubleValue, offset.isFinite, offset >= 0, offset <= 1 else {
      return replyError(id, "invalid portal destination")
    }
    let rect = CGDisplayBounds(displayID)
    guard let to = portalEntryPoint(display: rect, side: side, offset: offset) else {
      return replyError(id, "display unavailable")
    }
    Capture.shared.warp(to)
    Capture.shared.arrived(side: side)
    Flash.shared.arrive(at: to, side: side)
    reply(id)
  case "armReturn":
    Capture.shared.returnZones = zones(msg["zones"])
    Capture.shared.returnRequiresModifier = (msg["requireModifier"] as? Bool) ?? false
#if MULTI
    // Came in through a portal (kvm.take portal): the ways back are the driver's portals to this Mac (portals,
    // in order; a return names one by its index), or from an older app the one it came through (portal).
    let listed = (msg["portals"] as? [[String: Any]]) ?? (msg["portal"] as? [String: Any]).map { [$0] } ?? []
    let on = (msg["on"] as? Bool) == true
    Capture.shared.portalReturns = on ? listed.compactMap(portalReturn) : []
    Capture.shared.portalOnly = (msg["portalOnly"] as? Bool) ?? true
    Capture.shared.remoteChordCheck = on && ((msg["remoteChordCheck"] as? Bool) == true)
    let sides = (msg["sides"] as? [String]) ?? [(msg["side"] as? String) ?? "right"]
    Capture.shared.armReturn(on: on, sides: sides, resistance: num("resistancePx", 120),
                             epoch: (msg["epoch"] as? NSNumber)?.intValue)
#else
    if (msg["on"] as? Bool) == true, let value = msg["portal"] as? [String: Any] {
      guard let display = value["display"] as? String, let displayID = UInt32(display), CGDisplayIsActive(displayID) != 0,
            let side = value["side"] as? String, side == (msg["side"] as? String), ["left", "right", "top", "bottom"].contains(side),
            let from = (value["from"] as? NSNumber)?.doubleValue, let to = (value["to"] as? NSNumber)?.doubleValue,
            from.isFinite, to.isFinite, from >= 0, to <= 1, from < to else {
        Capture.shared.armReturn(on: false, side: "right", resistance: 0)
        return replyError(id, "invalid portal return edge")
      }
      Capture.shared.portalReturn = Capture.PortalReturn(display: displayID, side: side, from: from, to: to)
    } else {
      Capture.shared.portalReturn = nil
    }
    Capture.shared.armReturn(on: (msg["on"] as? Bool) ?? false, side: (msg["side"] as? String) ?? "right",
                             resistance: num("resistancePx", 120))
#endif
    reply(id)
  case "inject":
    if let ev = msg["ev"] as? [String: Any] { injector.injectRel(ev) }
#if MULTI
  case "portalChordHeld":
    reply(id, Capture.shared.portalChordHeldReply(msg))
  case "portalReturnCommit":
    guard let token = (msg["token"] as? NSNumber)?.intValue,
          let index = (msg["portal"] as? NSNumber)?.intValue else {
      return reply(id, ["stale": true])
    }
    let deadline = (msg["deadlineMs"] as? NSNumber)?.doubleValue
    reply(id, Capture.shared.commitPortalReturn(token: token, portal: index, deadlineMs: deadline))
  case "portalReturnFinish":
    if let token = (msg["token"] as? NSNumber)?.intValue {
      _ = Capture.shared.finishCommittedPortalReturn(token: token)
    }
    reply(id)
  case "portalReturnCancel":
    if let token = (msg["token"] as? NSNumber)?.intValue {
      Capture.shared.cancelPortalReturn(token: token,
                                        denied: (msg["denied"] as? Bool) == true,
                                        timeout: (msg["timeout"] as? Bool) == true,
                                        epoch: (msg["epoch"] as? NSNumber)?.intValue)
    }
    reply(id)
#endif
#if TDFAST
  case "lane": // the input lane (Lane.swift, native/tdfast)
    NativeLane.shared.handle(msg, id: id)
#endif
  case "ping":
    reply(id)
  case "caps": // Caps Lock, as the other computer's (#131)
    reply(id, ["on": injector.caps(set: msg["set"] as? Bool)])
  case "keyLayout": // what each key types alone and with Shift in the current layout (shared/keylayout.js); type: it takes "type"
    let source = msg["source"] as? String
    var r: [String: Any] = ["layout": KeyLayout.current(sourceID: source), "shift": KeyLayout.current(sourceID: source, shift: true),
                            "type": true, "selectInput": true]
    if let im = InputSources.currentIM() { r["im"] = im } // typing with an input method: its language
    reply(id, r)
  case "selectInput": // an input method of the other computer's language ({lang}), or back to ours ({restore})
    if (msg["restore"] as? Bool) == true { InputSources.restore(); reply(id) }
    else { reply(id, ["found": InputSources.select(language: (msg["lang"] as? String) ?? "")]) }
  case "type": // text as it is, whatever the layout
    if let text = msg["text"] as? String { injector.type(text) }
  case "permissions":
    reply(id, [
      "accessibility": AXIsProcessTrusted(),
      "inputMonitoring": IOHIDCheckAccess(kIOHIDRequestTypeListenEvent) == kIOHIDAccessTypeGranted,
      "screen": CGPreflightScreenCaptureAccess(),
      "location": WifiCtl.shared.locationState(watchChanges: true),
    ])
  case "textFocus":
    // With an iPhone tap's point and its display (as `input` got them), also whether that tap was in a field;
    // only for the release (`probe`) the injector really posted, else no `text` (the phone keeps its keyboard).
    if msg["probe"] != nil && !injector.tapRelease.answers(msg) {
      reply(id, ["editable": false, "secure": false])
      return
    }
    var tap: CGPoint?
    if let b = msg["bounds"] as? [String: Any], msg["x"] is NSNumber, msg["y"] is NSNumber,
       let x = (b["x"] as? NSNumber)?.doubleValue, let y = (b["y"] as? NSNumber)?.doubleValue,
       let w = (b["width"] as? NSNumber)?.doubleValue, let h = (b["height"] as? NSNumber)?.doubleValue, w > 0, h > 0 {
      tap = Injector.point(msg, in: CGRect(x: x, y: y, width: w, height: h))
    }
    helperWorkQueue.async { reply(id, textFocus(at: tap)) }
  case "otpTarget":
    let front = NSWorkspace.shared.frontmostApplication
    let frontPid = front?.processIdentifier ?? 0
    let frontBundleId = front?.bundleIdentifier ?? ""
    let overview = injector.remoteOverview
    helperWorkQueue.async {
      reply(id, OtpTargetController.shared.capture(frontPid: frontPid, frontBundleId: frontBundleId, remoteOverview: overview))
    }
  case "otpCancel":
    if let token = msg["token"] as? String { OtpTargetController.shared.cancel(token) }
    reply(id)
  case "otpFill":
    let code = (msg["code"] as? String) ?? ""
    let token = (msg["token"] as? String) ?? ""
    let front = NSWorkspace.shared.frontmostApplication
    let frontPid = front?.processIdentifier ?? 0
    let frontBundleId = front?.bundleIdentifier ?? ""
    let overview = injector.remoteOverview
    helperWorkQueue.async {
      let result = OtpTargetController.shared.fill(
        code: code, token: token, frontPid: frontPid, frontBundleId: frontBundleId, remoteOverview: overview
      ) {
        DispatchQueue.main.sync {
          let current = NSWorkspace.shared.frontmostApplication
          return !injector.remoteOverview && current?.processIdentifier == frontPid && current?.bundleIdentifier == frontBundleId
        }
      }
      reply(id, result)
    }
  case "shelfWatch": // File Shelf: shake a dragged file to open it (ShelfShake.swift)
    ShelfShake.set(on: (msg["on"] as? Bool) ?? false)
  case "notifWatch":
    NotifWatch.shared.set(on: (msg["on"] as? Bool) ?? false) { readable in
      reply(id, ["readable": readable])
    }
  case "pasteFilesHere":
    let front = NSWorkspace.shared.frontmostApplication
    guard let pid = (msg["pid"] as? NSNumber)?.int32Value, pid > 0,
          let app = msg["app"] as? String, !app.isEmpty,
          front?.processIdentifier == pid, front?.bundleIdentifier == app,
          Capture.shared.allowsRemoteInput, !injector.remoteOverview,
          let key = KeyCodes.vk("KeyV"),
          let down = CGEvent(keyboardEventSource: injector.source, virtualKey: key, keyDown: true),
          let up = CGEvent(keyboardEventSource: injector.source, virtualKey: key, keyDown: false)
    else { return reply(id, ["pasted": false]) }
    for event in [down, up] {
      event.flags = .maskCommand
      event.setIntegerValueField(.eventSourceUserData, value: injectedMark)
      event.postToPid(pid)
    }
    injector.declareActivity()
    reply(id, ["pasted": true])
  case "fileSource":
    if (msg["frontOnly"] as? Bool) == true {
      let front = NSWorkspace.shared.frontmostApplication
      return reply(id, ["front": front?.bundleIdentifier ?? "", "pid": front?.processIdentifier ?? 0])
    }
    // Copy shortcut: who is in front, and the files on the clipboard (if any).
    let pb = NSPasteboard.general
    let count = msg["changeCount"] as? Int
    if let count {
      // Automatic clipboard sharing sampled a local item before asking for its files.
      let info = PasteboardWatch.info()
      guard info["changeCount"] as? Int == count, info["remote"] as? Bool == false,
            pb.changeCount == count else { return reply(id, ["changed": true]) }
    }
    let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    if let count, pb.changeCount != count { return reply(id, ["changed": true]) }
    reply(id, ["front": NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "",
               "files": urls.map { $0.path }])
  case "requestAccess":
    // Asking registers TwinDesk (our responsible app) in that System Settings list, so the person
    // only flips a switch instead of adding the app with + and a file browser.
    var granted = false
    switch (msg["kind"] as? String) ?? "" {
    case "screen": granted = CGRequestScreenCaptureAccess()
    case "inputMonitoring": granted = IOHIDRequestAccess(kIOHIDRequestTypeListenEvent)
    case "accessibility":
      let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
      granted = AXIsProcessTrustedWithOptions(opts)
    default: break
    }
    reply(id, ["granted": granted])
  case "virtualDisplaySlots":
#if MULTI
    reply(id, ["maxSlot": VirtualDisplays.maxSlot, "guardedInput": true])
#else
    reply(id, ["maxSlot": 0])
#endif
  case "createDisplay":
    guard let slot = VirtualDisplays.slot(msg["slot"]) else { return replyError(id, "invalid display slot") }
#if !MULTI
    guard slot == 0 else { return replyError(id, "invalid display slot") }
#endif
    let width = (msg["width"] as? NSNumber)?.intValue ?? 1920
    let height = (msg["height"] as? NSNumber)?.intValue ?? 1080
    let hiDPI = (msg["hiDPI"] as? Bool) ?? false
    let hz = (msg["hz"] as? NSNumber)?.doubleValue ?? 60
    let name = (msg["name"] as? String) ?? "TwinDesk"
    let instance = msg["instance"] as? Int
    // reshape: slot 0's new shape goes to the live display in place (its id and windows stay); the
    // reply then has reshaped: true, once macOS shows the asked mode. Absent, refused by macOS or the
    // mode not applied, the display is made again. Slot 0's reply has modeApplied either way.
    let reshape = (msg["reshape"] as? Bool) == true
    virtualDisplays.at(slot).create(width: width, height: height, hiDPI: hiDPI, hz: hz, name: name, instance: instance,
                                    reshape: reshape) { result in
      switch result {
      case .success(let info): reply(id, info)
      case .failure(let err): replyError(id, err.message)
      }
    }
  case "spacesLook": // read which desktops each display owns; does not move one.
    // A hidden read may resume remote input. An unknown read does not. This
    // command never opens Mission Control or presses a thumbnail.
    // overview is a fresh accessibility read, including when TwinDesk itself is not
    // holding input. inputHeld is not that read: a Mission Control the person opened
    // leaves it false. "unknown" is not hidden.
    readSpacesLook(id)
  case "spacesAbort": // before AXPress. A replaced session is this command, not a check after the press.
    SpaceOverview.shared.abort(id: id, token: (msg["token"] as? String) ?? "")
  case "spacesCommit": // next turn presses unless abort already settled it. The reply waits for the postcheck.
    SpaceOverview.shared.commit(id: id, token: (msg["token"] as? String) ?? "")
  case "spacesSwitch": // arms the overview. The reply is phase armed, or a why. It does not press.
    guard let displayId = (msg["displayId"] as? NSNumber)?.uint32Value, displayId != 0,
          let space = msg["spaceId"] as? String, !space.isEmpty, space.allSatisfy({ $0.isNumber }),
          let spaceId = UInt64(space), spaceId != 0,
          let index = (msg["index"] as? NSNumber)?.intValue, index >= 0,
          let count = (msg["count"] as? NSNumber)?.intValue, count > index,
          let token = msg["token"] as? String
    else { return replyError(id, "unavailable") }
    SpaceOverview.shared.begin(id: id, displayId: displayId, spaceId: spaceId, index: index, count: count, token: token)
  case "input":
    guard let ev = msg["ev"] as? [String: Any], let b = msg["bounds"] as? [String: Any],
          let x = (b["x"] as? NSNumber)?.doubleValue, let y = (b["y"] as? NSNumber)?.doubleValue,
          let w = (b["width"] as? NSNumber)?.doubleValue, let h = (b["height"] as? NSNumber)?.doubleValue
    else { return replyError(id, "input needs ev and bounds") }
    let bounds = CGRect(x: x, y: y, width: w, height: h)
    if msg["virtualDisplay"] != nil {
#if MULTI
      // WebHub has already authorized the exact request socket. Its input
      // needs the same slot identity and bounds check without a native viewer epoch.
      guard msg["meshScreen"] is Int || (msg["webScreen"] as? Bool) == true,
            let target = msg["virtualDisplay"] as? [String: Any], let slot = VirtualDisplays.slot(target["slot"]), slot > 0,
            let display = target["id"] as? UInt32, let instance = target["instance"] as? Int,
            virtualDisplays.matches(slot, id: display, instance: instance), CGDisplayBounds(display) == bounds else { return }
#else
      return
#endif
    }
#if MULTI
    if let epoch = msg["meshScreen"] as? Int, !Capture.shared.allowScreenInput(epoch: epoch) { return }
#endif
    injector.input(ev, bounds: bounds)
  case "releaseAll":
    DragIn.shared.cancel() // first: its button must not come up as a drop
    injector.releaseAll()
    reply(id)
  case "clipboardWatch":
    // JSON true bridges to NSNumber. A bool is not a period; keep the 0.25 s default.
    let every = (msg["every"] is Bool) ? 0.25 : ((msg["every"] as? NSNumber)?.doubleValue ?? 0.25)
    pasteboardWatch.set(on: (msg["on"] as? Bool) ?? false, every: every)
    reply(id)
  case "frontWatch": // ReZume: the app or window in front changed (FrontWatch.swift), so main looks only then
    reply(id, ["ax": FrontWatch.shared.set(on: (msg["on"] as? Bool) ?? false)])
  case "usbWatch": // a phone with USB debugging plugged in or out (UsbWatch.swift): events, not polling
    reply(id, ["present": UsbWatch.shared.start()])
  case "clipboardInfo":
    reply(id, PasteboardWatch.info())
  case "clipboardText":
    // A Universal Clipboard item is fetched from the other device when it is first read, which can
    // take seconds: read it off the main thread so input and other requests go on meanwhile (#364).
    let now = { clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) }
    let nativeLimit = now() + 3_000_000_000 // also bound requests from older callers
    let deadline = min((msg["deadlineNs"] as? String).flatMap { UInt64($0) } ?? nativeLimit, nativeLimit)
    let count = NSPasteboard.general.changeCount
    let picture = msg["picture"] as? Bool == true
    let checkFiles = msg["checkFiles"] as? Bool == true
    let protocolTextLimit = 256 * 1024 // shared/protocol.js
    let maxTextBytes = min(protocolTextLimit, max(0, msg["maxTextBytes"] as? Int ?? protocolTextLimit))
    DispatchQueue.global(qos: .userInitiated).async {
      let pb = NSPasteboard.general
      func read(_ count: Int) -> [String: Any]? {
        guard pb.changeCount == count, now() < deadline else { return nil }
        let text = pasteboardPlainText(pb)
        guard pb.changeCount == count, now() < deadline else { return nil }
        let urls = checkFiles
          ? (pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? [])
          : []
        guard pb.changeCount == count, now() < deadline else { return nil }
        let textBytes = text.utf8.count
        var item: [String: Any] = ["changeCount": count]
        if textBytes <= maxTextBytes {
          item["text"] = text
        } else {
          item["textBytes"] = textBytes
        }
        var files: [String] = []
        var fileBudget = protocolTextLimit
        for url in urls {
          let path = url.path
          fileBudget -= path.utf8.count + 3 // quotes and comma in the JSON list
          if fileBudget < 0 || textBytes > maxTextBytes {
            // Clipboard sharing only needs to know that Files should handle this copy.
            item["hasFiles"] = true
            files.removeAll()
            break
          }
          files.append(path)
        }
        item["files"] = files
        if picture && text.isEmpty && urls.isEmpty {
          // Match the Mac clipboard's PNG read: prefer its PNG and convert other NSImage formats.
          if let png = TDClipboardImagePNG(pb, deadline) {
            guard pb.changeCount == count, now() < deadline else { return nil }
            if let fitted = fitClipboardPNG(png, deadline: deadline) {
              guard pb.changeCount == count, now() < deadline else { return nil }
              item["png"] = fitted.base64EncodedString()
            } else {
              item["pictureTooLarge"] = true
            }
          }
        }
        // A text, file list or picture from a replacement copy must never be mixed with this item.
        guard pb.changeCount == count, now() < deadline else { return nil }
        return item
      }
      reply(id, read(count) ?? read(pb.changeCount) ?? ["changed": true])
    }
  case "audioCapture":
    AudioCapture.shared.set(on: (msg["on"] as? Bool) ?? false) { err in
      if let err = err { replyError(id, err) } else { reply(id) }
    }
  case "windowAt":
    // Frontmost normal window under a global point (for "drop here"): owner, title, bounds.
    let pt = CGPoint(x: num("x", 0), y: num("y", 0))
    helperWorkQueue.async {
      let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [NSDictionary]) ?? []
      for w in list where (w[kCGWindowLayer as String] as? Int) == 0 {
        guard let b = w[kCGWindowBounds as String] as? [String: Double],
              CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0).contains(pt) else { continue }
        return reply(id, ["owner": w[kCGWindowOwnerName as String] as? String ?? "", "title": w[kCGWindowName as String] as? String ?? "",
                          "bounds": ["x": b["X"] ?? 0, "y": b["Y"] ?? 0, "width": b["Width"] ?? 0, "height": b["Height"] ?? 0]])
      }
      reply(id, ["owner": ""]) // nothing but the desktop
    }
  case "smbMount":
    Smb.mount(url: (msg["url"] as? String) ?? "", user: (msg["user"] as? String) ?? "", password: (msg["password"] as? String) ?? "") { r in
      switch r {
      case .success(let path): reply(id, ["path": path])
      case .failure(let e): replyError(id, e.message)
      }
    }
  case "smbUnmount":
    let path = (msg["path"] as? String) ?? ""
    helperWorkQueue.async {
      if let err = Smb.unmount(path: path) { replyError(id, err) } else { reply(id) }
    }
  case "appsList":
    let running = Apps.runningRegular()
    helperWorkQueue.async { reply(id, ["apps": Apps.list(running: running)]) }
  case "appLaunch":
    Apps.launch(id: (msg["appId"] as? String) ?? "") { r in
      switch r {
      case .success(let pid): reply(id, ["pid": pid])
      case .failure(let e): replyError(id, e.message)
      }
    }
  case "appActivate": // the Apps row: a witnessed running process, or a dormant launch
    let pid = (msg["pid"] as? NSNumber)?.intValue ?? 0
    Apps.activate(id: (msg["appId"] as? String) ?? "", pid: pid) { r in
      switch r {
      case .success(let p): reply(id, ["pid": p])
      case .failure(let e): replyError(id, e.message)
      }
    }
  case "deckAudio", "deckAudioDefault", "deckVolume", "deckBt", "deckBtRadio", "deckBtConnect", "deckBright", "deckBrightSet",
       "deckWins", "deckWinFrame", "deckWinOp", "deckSys", "deckState": // the Deck (Deck.swift)
    Deck.handle(cmd, msg, id)
  case "touchCan", "touchCreate", "touchWrap", "touchSign", "touchDelete": // Biometric unlock from this Mac (Unlock.swift)
    TouchUnlock.handle(cmd, msg, id)
  case "appWindows":
    let pids = Set(((msg["pids"] as? [NSNumber]) ?? []).map { $0.intValue })
    let popups = (msg["popups"] as? Bool) ?? false
    helperWorkQueue.async { reply(id, ["windows": Apps.windows(pids: pids, popups: popups)]) }
  case "appResize":
    let wid = (msg["wid"] as? NSNumber)?.intValue ?? 0
    let w = (msg["w"] as? NSNumber)?.doubleValue ?? 0
    let h = (msg["h"] as? NSNumber)?.doubleValue ?? 0
    let owners = Apps.ownerPids()
    helperWorkQueue.async { reply(id, ["done": Apps.resize(wid: wid, w: w, h: h, owners: owners)]) }
  case "appMove":
    let pid = (msg["pid"] as? NSNumber)?.intValue ?? 0
    let bounds = (msg["bounds"] as? [String: NSNumber]).map { b in
      CGRect(x: b["x"]?.doubleValue ?? 0, y: b["y"]?.doubleValue ?? 0,
             width: b["width"]?.doubleValue ?? 0, height: b["height"]?.doubleValue ?? 0)
    }
    helperWorkQueue.async {
      if let bounds { Apps.moveOnto(pid: pid, bounds: bounds) }
      reply(id)
    }
  case "appPlace":
    let wid = (msg["wid"] as? NSNumber)?.intValue ?? 0
    let x = (msg["x"] as? NSNumber)?.doubleValue ?? 0
    let y = (msg["y"] as? NSNumber)?.doubleValue ?? 0
    let owners = Apps.ownerPids()
    helperWorkQueue.async { reply(id, ["done": Apps.place(wid: wid, x: x, y: y, owners: owners)]) }
  case "moveWin": // Apps › Move windows: the key held to grab a window, "" = off
    WindowGrab.shared.setKey((msg["key"] as? String) ?? "")
    reply(id)
  case "appFocus":
    let wid = (msg["wid"] as? NSNumber)?.intValue ?? 0
    let owners = Apps.ownerPids()
    helperWorkQueue.async { reply(id, ["done": Apps.focus(wid: wid, owners: owners)]) }
  case "appClose":
    let wid = (msg["wid"] as? NSNumber)?.intValue ?? 0
    let owners = Apps.ownerPids()
    helperWorkQueue.async { reply(id, ["done": Apps.close(wid: wid, owners: owners)]) }
  case "dragStart":
    DragIn.shared.start(drag: (msg["drag"] as? String) ?? "", items: (msg["items"] as? [[String: Any]]) ?? [])
    reply(id)
  case "dragCancel":
    DragIn.shared.cancel()
    reply(id)
  case "dragLocal": // our own files, dragged back home with the button still held: a drag of them here
    DragIn.shared.startLocal(drag: (msg["drag"] as? String) ?? "local", paths: (msg["paths"] as? [String]) ?? [])
    reply(id)
  case "dragWritten":
    DragIn.shared.written(drag: (msg["drag"] as? String) ?? "", index: (msg["index"] as? NSNumber)?.intValue ?? -1,
                          error: msg["error"] as? String)
  case "destroyDisplay":
    guard let slot = VirtualDisplays.slot(msg["slot"]) else { return replyError(id, "invalid display slot") }
#if !MULTI
    guard slot == 0 else { return replyError(id, "invalid display slot") }
#else
    if slot > 0, let value = msg["instance"] {
      guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
            let instance = Int(exactly: number.doubleValue), instance > 0 else {
        return replyError(id, "invalid display instance")
      }
      switch virtualDisplays.destroy(slot, instance: instance) {
      case .success(let displayID):
        if let displayID { return reply(id, ["displayId": Int(displayID)]) }
        return reply(id, ["displayId": NSNull()])
      case .failure(let error):
        return replyError(id, error.message)
      }
    }
#endif
    virtualDisplays.destroy(slot)
    reply(id)
  case "bleStart":
    BlePeripheral.shared.start(info: Data(((msg["info"] as? String) ?? "{}").utf8))
    reply(id)
  case "bleStop":
    BlePeripheral.shared.stop()
    reply(id)
  case "bleHold":
    BlePeripheral.shared.hold(advertise: (msg["advertise"] as? Bool) ?? false)
    reply(id)
  case "bleSend":
    if let dev = msg["dev"] as? String, let b64 = msg["data"] as? String, let data = Data(base64Encoded: b64) {
      BlePeripheral.shared.send(dev: dev, data: data)
    }
  case "bleCtrl":
    if let dev = msg["dev"] as? String, let text = msg["msg"] as? String { BlePeripheral.shared.ctrl(dev: dev, text: text) }
  case "bleLook":
    BleLook.shared.look((msg["on"] as? Bool) ?? false)
    reply(id)
  case "bleInvite":
    if let dev = msg["dev"] as? String, let text = msg["msg"] as? String { BleLook.shared.invite(dev: dev, text: text) }
    reply(id)
  case "wifiInfo":
    WifiCtl.shared.info { dict in reply(id, dict) }
  case "wifiLocation":
    WifiCtl.shared.askLocation()
    reply(id)
  case "requestLocation":
    WifiCtl.shared.requestLocation { openSettings in reply(id, ["openSettings": openSettings]) }
  case "wifiJoin":
    WifiCtl.shared.join(ssid: (msg["ssid"] as? String) ?? "", password: (msg["password"] as? String) ?? "") { err in
      if let err = err { replyError(id, err) } else { reply(id) }
    }
  case "wifiLeave":
    WifiCtl.shared.leave { reply(id) }
  default:
    replyError(id, "unknown cmd \(cmd)")
  }
}

DispatchQueue.global().async {
  while let line = readLine() {
    if line.isEmpty { continue }
    DispatchQueue.main.async { handle(line) }
  }
  DispatchQueue.main.async {
    // The app connection is gone. Drop overview ownership first: close only when a
    // fresh read shows an overview we opened, never toggle on an unknown tree, and
    // leave remote input held unless that read is already a hidden confirmation.
    SpaceOverview.shared.shutdown()
    Capture.shared.stopCapture(side: nil, offset: nil) // also shows the pointer again
    injector.releaseAll()
    virtualDisplays.destroyAll()
    exit(0)
  }
}

// Killed or hung up: never leave the pointer hidden or frozen. A signal has no fresh
// accessibility read, so it does not toggle Mission Control; an unknown tree stays
// untouched. (A crash ends our WindowServer connection, which shows the pointer and
// frees it by itself; main's helper.on('exit') goes home.)
for sig in [SIGTERM, SIGINT, SIGHUP] {
  signal(sig) { _ in
    CGAssociateMouseAndMouseCursorPosition(1)
    PointerVisibility.show()
    exit(0)
  }
}
signal(SIGPIPE, SIG_IGN) // main closed a pipe (e.g. the audio fd): just stop writing
let activeSpaceObserver = NSWorkspace.shared.notificationCenter.addObserver(
  forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main
) { _ in emit(["event": "activeSpaceChanged"]) }
NSApplication.shared.setActivationPolicy(.prohibited)
log("ready")
NSApplication.shared.run()

#if MULTI
/// One way back through a portal (armReturn portals): a display's edge range and the keys held to cross it.
func portalReturn(_ value: [String: Any]) -> Capture.PortalReturn? {
  guard let display = value["display"] as? String, let displayID = UInt32(display), CGDisplayIsActive(displayID) != 0,
        let side = value["side"] as? String, ["left", "right", "top", "bottom"].contains(side),
        let from = (value["from"] as? NSNumber)?.doubleValue, let to = (value["to"] as? NSNumber)?.doubleValue,
        from.isFinite, to.isFinite, from >= 0, to <= 1, from < to else { return nil }
  let modifiers = (value["modifiers"] as? [String]) ?? []
  guard modifiers.allSatisfy({ ["Command", "Control", "Alt", "Shift"].contains($0) }) else { return nil }
  let keyName = value["key"] as? String ?? ""
  let key = keyName.isEmpty ? nil : KeyCodes.vk(keyName)
  guard keyName.isEmpty || key != nil else { return nil }
  return Capture.PortalReturn(display: displayID, side: side, from: from, to: to, modifiers: modifiers, key: key)
}
#endif
