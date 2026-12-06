// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: swiftc -o /tmp/portal-return-chord Sources/macshare-helper/CrossingModifier.swift \
//   Sources/macshare-helper/PortalEdge.swift Sources/macshare-helper/PortalReturnChord.swift \
//   Sources/macshare-helper/KeyCodes.swift Sources/macshare-helper/InputSourceShortcut.swift \
//   test/portal-return-chord.swift && /tmp/portal-return-chord
import CoreGraphics
import Foundation

// InputSourceShortcut.shouldSwitch(heldKinds:) links against InputSources.selectableCount();
// this test calls the pure shouldSwitch(heldKinds:bindings:selectableSourceCount:) overload directly.
enum InputSources {
  static func selectableCount() -> Int { 2 }
}

private func runNodeBoundaryCheck(repoRoot: String, swiftReplyLine: String, expectHeld: Bool) {
  let script = """
  'use strict';
  const assert = require('node:assert/strict');
  const os = require('node:os');
  const path = require('node:path');
  const Module = require('node:module');
  const origLoad = Module._load;
  Module._load = function (name, ...args) {
    if (name === 'electron') return { app: { getPath: () => os.tmpdir() } };
    return origLoad.call(this, name, ...args);
  };
  const root = process.argv[1];
  const swiftLine = process.argv[2];
  const expectHeld = process.argv[3] === 'true';
  const { Helper } = require(path.join(root, 'mac/helper.js'));
  const { Kvm } = require(path.join(root, 'mac/mesh/kvm.js'));
  (async () => {
    const helper = new Helper();
    let seenReq = null;
    helper._write = (obj) => {
      seenReq = obj;
      queueMicrotask(() => helper._onLine(swiftLine));
      return true;
    };
    const sent = [];
    const driver = Object.assign(Object.create(Kvm.prototype), {
      mode: 'driving',
      partner: 'B',
      route: 1,
      helperChordCheck: true,
      helper,
      drivingPortalExits: [{ id: 'pK', modifiers: ['Command'], key: 'KeyK' }],
      _send: (_, msg) => sent.push(msg),
    });
    driver._onPortalCheck({ route: 1, req: 8, id: 'pK' }, 'B');
    await new Promise((r) => setImmediate(r));
    assert.ok(seenReq && seenReq.cmd === 'portalChordHeld' && seenReq.id === 1, 'real Helper.request wrote numeric id 1');
    assert.strictEqual(sent.length, 1, 'driver emitted one kvm.portal.chord reply');
    assert.deepStrictEqual(sent[0], { t: 'kvm.portal.chord', route: 1, req: 8, held: expectHeld });
  })().catch((e) => { console.error(e); process.exit(1); });
  """
  let proc = Process()
  proc.executableURL = URL(fileURLWithPath: "/usr/bin/env")
  proc.arguments = ["node", "-e", script, repoRoot, swiftReplyLine, expectHeld ? "true" : "false"]
  let errPipe = Pipe()
  proc.standardError = errPipe
  try! proc.run()
  proc.waitUntilExit()
  let stderr = String(data: errPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
  precondition(proc.terminationStatus == 0, "Swift -> Helper -> Kvm boundary check failed: \(stderr)")
}

@main
struct PortalReturnChordTest {
  static func main() {
    let cmdLeft: UInt16 = 0x37
    let cmdRight: UInt16 = 0x36
    let ctrlLeft: UInt16 = 0x3B
    let altRight: UInt16 = 0x3D
    let keyK = KeyCodes.toMac["KeyK"]!
    let keyY = KeyCodes.toMac["KeyY"]!
    let keyZ = KeyCodes.toMac["KeyZ"]!
    let space = KeyCodes.toMac["Space"]!

    // Helper: emit one JSON reply line for `portalChordHeld` using the production serializer (for external probes).
    if CommandLine.arguments.count >= 2 && CommandLine.arguments[1] == "--emit-chord-reply" {
      let heldArg = CommandLine.arguments.count >= 3 ? CommandLine.arguments[2] : "held"
      var phys = PhysicalKeyState()
      if heldArg == "held" {
        phys.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
        phys.recordKey(keyK, down: true)
      }
      let msg: [String: Any] = ["chords": [["id": "pK", "modifiers": ["Command"], "key": "KeyK"]]]
      let fields = portalChordHeldReplyFields(msg: msg, physical: phys)
      let envelope = helperReplyObject(id: 1, fields: fields)
      let data = try! JSONSerialization.data(withJSONObject: envelope)
      print(String(data: data, encoding: .utf8)!)
      return
    }

    // ---- Fix round 2, Finding 1: real serialization boundary (Swift command + reply writer + JSON + mac/helper.js + Kvm) ----
    var driver = PhysicalKeyState()
    driver.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    driver.recordKey(keyK, down: true)
    let chordCmd: [String: Any] = ["chords": [["id": "pK", "modifiers": ["Command"], "key": "KeyK"]]]
    let heldFields = portalChordHeldReplyFields(msg: chordCmd, physical: driver)
    let heldEnvelope = helperReplyObject(id: 1, fields: heldFields)
    let heldJsonData = try! JSONSerialization.data(withJSONObject: heldEnvelope)
    let heldJsonLine = String(data: heldJsonData, encoding: .utf8)!
    let parsedHeld = (try! JSONSerialization.jsonObject(with: heldJsonData)) as! [String: Any]
    precondition((parsedHeld["id"] as? Int) == 1, "numeric JSON-RPC request id must be preserved")
    precondition((parsedHeld["ok"] as? Bool) == true, "reply envelope sets ok=true")
    precondition((parsedHeld["held"] as? Bool) == true, "held chord reports held=true")
    precondition((parsedHeld["chordId"] as? String) == "pK", "matched rule uses its own chordId field")

    driver.recordKey(keyK, down: false)
    let releasedEnvelope = helperReplyObject(id: 1, fields: portalChordHeldReplyFields(msg: chordCmd, physical: driver))
    let releasedJsonLine = String(data: try! JSONSerialization.data(withJSONObject: releasedEnvelope), encoding: .utf8)!
    driver.recordFlags(keyCode: cmdLeft, flags: [])

    let repoRoot = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .path
    if FileManager.default.fileExists(atPath: repoRoot + "/mac/helper.js") {
      runNodeBoundaryCheck(repoRoot: repoRoot, swiftReplyLine: heldJsonLine, expectHeld: true)
      runNodeBoundaryCheck(repoRoot: repoRoot, swiftReplyLine: releasedJsonLine, expectHeld: false)
    }

    // ---- Original Finding 1: phone or web injected keys/modifiers never satisfy a capable driver's chord ----
    let receiverEmpty = PhysicalKeyState()
    precondition(
      portalChordAccess(modifiers: ["Command"], key: keyK, remoteChordCheck: true,
                        physical: receiverEmpty, legacyFlags: [.maskCommand], legacyDown: [keyK]) == .askDriver,
      "capable receiver must ask the driver instead of trusting shared injector flags or stale down state"
    )
    precondition(
      portalChordAccess(modifiers: ["Command"], key: nil, remoteChordCheck: true,
                        physical: receiverEmpty, legacyFlags: [.maskCommand], legacyDown: []) == .askDriver,
      "a web viewer's Command in shared injector flags must not satisfy a modifier-only return portal"
    )
    var receiverLocal = PhysicalKeyState()
    receiverLocal.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    receiverLocal.recordKey(keyK, down: true)
    precondition(
      portalChordAccess(modifiers: ["Command"], key: keyK, remoteChordCheck: true,
                        physical: receiverLocal, legacyFlags: [], legacyDown: []) == .allowed,
      "receiver's own physical keyboard still authorizes the return immediately"
    )
    driver.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    precondition(!driver.satisfies(modifiers: ["Command"], key: keyK), "Command alone on driver fails Command-K")
    driver.recordFlags(keyCode: cmdLeft, flags: [])
    driver.recordKey(keyK, down: true)
    precondition(!driver.satisfies(modifiers: ["Command"], key: keyK), "K alone on driver fails Command-K")
    driver.recordKey(keyK, down: false)

    // ---- Original Finding 2: chord held before entry, autorepeat + release, both modifier sides, hotkey modifier ----
    driver.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    driver.recordKey(keyK, down: true)
    precondition(driver.satisfies(modifiers: ["Command"], key: keyK), "chord held before entry counts")
    driver.recordKey(keyK, down: true) // autorepeat after capture starts
    precondition(driver.satisfies(modifiers: ["Command"], key: keyK), "autorepeat keeps key held")
    driver.recordKey(keyK, down: false) // physical key-up while capturing
    precondition(!driver.satisfies(modifiers: ["Command"], key: keyK),
                 "releasing K closes the return gate even while Command remains held")
    driver.recordFlags(keyCode: cmdLeft, flags: [])
    driver.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    precondition(!driver.satisfies(modifiers: ["Command"], key: keyK), "later Command alone does not return")
    driver.recordFlags(keyCode: cmdRight, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08 | 0x10))
    driver.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x10))
    driver.recordKey(keyK, down: true)
    precondition(driver.satisfies(modifiers: ["Command"], key: keyK), "right Command stays held after left releases")
    driver.recordFlags(keyCode: cmdRight, flags: [])
    precondition(!driver.satisfies(modifiers: ["Command"], key: keyK), "releasing right Command clears modifier")
    driver.recordKey(keyK, down: false)
    driver.recordFlags(keyCode: altRight, flags: CGEventFlags(rawValue: CGEventFlags.maskAlternate.rawValue | 0x40))
    driver.recordKey(keyK, down: true)
    precondition(driver.satisfies(modifiers: ["Alt"], key: keyK), "Right Option works as a return portal modifier")
    driver.recordFlags(keyCode: altRight, flags: [])
    driver.recordKey(keyK, down: false)

    // ---- Original Finding 4: untranslated physical KeyY vs KeyZ on a German driver with a US receiver ----
    driver.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    driver.recordKey(keyZ, down: true)
    precondition(driver.firstHeld([("pY", ["Command"], keyY)]) == nil,
                 "physical KeyZ must not open a portal bound to physical KeyY")
    driver.recordKey(keyZ, down: false)
    driver.recordKey(keyY, down: true)
    precondition(driver.firstHeld([("pY", ["Command"], keyY)]) == "pY",
                 "physical KeyY opens a portal bound to physical KeyY")
    precondition(driver.firstHeld([("pZ", ["Command"], keyZ), ("pY", ["Command"], keyY)]) == "pY",
                 "overlapping chords match only the physically held rule")
    driver.recordKey(keyY, down: false)
    driver.recordFlags(keyCode: cmdLeft, flags: [])

    // ---- Original Finding 5: Control-Space when macOS input-source shortcut is enabled on the receiver ----
    precondition(InputSourceShortcut.shouldSwitch(heldKinds: ["Control"], bindings: [:], selectableSourceCount: 2),
                 "receiver's input-source shortcut would swallow Space")
    driver.recordFlags(keyCode: ctrlLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskControl.rawValue | 0x01))
    driver.recordKey(space, down: true)
    precondition(driver.satisfies(modifiers: ["Control"], key: space),
                 "driver physical state sees Control-Space regardless of receiver input-source shortcut")
    driver.recordKey(space, down: false)
    precondition(!driver.satisfies(modifiers: ["Control"], key: space),
                 "releasing Space closes Control-Space return gate")
    driver.recordFlags(keyCode: ctrlLeft, flags: [])

    // ---- Fix round 2, Finding 6: old driver + new receiver keeps build 118 behavior exactly ----
    precondition(
      portalChordAccess(modifiers: [], key: nil, remoteChordCheck: true,
                        physical: receiverEmpty, legacyFlags: [], legacyDown: []) == .allowed,
      "unkeyed portal returns immediately without asking the driver"
    )
    precondition(
      portalChordAccess(modifiers: ["Command"], key: keyK, remoteChordCheck: false,
                        physical: receiverLocal, legacyFlags: [], legacyDown: [keyK]) == .denied,
      "old driver with empty move flags stays denied even if receiver physically holds Command-K (exact build 118 match)"
    )
    precondition(
      portalChordAccess(modifiers: ["Command"], key: keyK, remoteChordCheck: false,
                        physical: receiverEmpty, legacyFlags: [.maskCommand], legacyDown: [keyK]) == .allowed,
      "old driver with legacy Command flag and local K matches build 118"
    )
    precondition(
      portalChordAccess(modifiers: ["Command"], key: nil, remoteChordCheck: false,
                        physical: receiverEmpty, legacyFlags: [.maskCommand], legacyDown: []) == .allowed,
      "old peer keeps legacy modifier behavior without remote ask"
    )
    precondition(
      portalChordAccess(modifiers: ["Command"], key: keyK, remoteChordCheck: false,
                        physical: receiverEmpty, legacyFlags: [.maskCommand], legacyDown: []) == .denied,
      "old peer without local K stays denied without sending a remote ask"
    )

    // ---- Fix round 2, Finding 5: startup pre-held keys, tap-timeout missed key-up, and injected-event isolation ----
    // 5a: Command held before the tap starts, then K pressed: sync seeds Command so Command-K matches.
    var startupState = PhysicalKeyState()
    startupState.sync(isKeyDown: { $0 == cmdLeft }, flags: [.maskCommand])
    startupState.recordKey(keyK, down: true)
    precondition(startupState.satisfies(modifiers: ["Command"], key: keyK),
                 "pre-held Command synced at tap startup satisfies Command-K once K is pressed")
    // Flags-only authoritative state (without per-VK side bit) also seeds Command when not excluded.
    var flagsOnlyStartup = PhysicalKeyState()
    flagsOnlyStartup.sync(isKeyDown: { _ in false }, flags: [.maskCommand])
    flagsOnlyStartup.recordKey(keyK, down: true)
    precondition(flagsOnlyStartup.satisfies(modifiers: ["Command"], key: keyK),
                 "authoritative modifier flags at startup seed Command")

    // 5b: Tap timeout spans physical K-up: recovery sync drops K so later Command alone does NOT match.
    var recoveredState = PhysicalKeyState()
    recoveredState.recordKey(keyK, down: true)
    recoveredState.recordFlags(keyCode: cmdLeft, flags: [.maskCommand])
    // Tap disabled -> physical K-up missed -> tap re-enabled -> recovery sync sees neither K nor Command down.
    recoveredState.sync(isKeyDown: { _ in false }, flags: [])
    recoveredState.recordFlags(keyCode: cmdLeft, flags: [.maskCommand])
    precondition(!recoveredState.satisfies(modifiers: ["Command"], key: keyK),
                 "missed K-up during tap timeout is cleared on tap recovery")

    // 5c: Injected-event isolation at startup/recovery: Phone Remote KeyK & web MetaLeft in OS HID state stay excluded.
    var isolatedState = PhysicalKeyState()
    isolatedState.sync(
      isKeyDown: { $0 == keyK || $0 == cmdLeft },
      flags: [.maskCommand],
      excludedKeys: [keyK, cmdLeft],
      excludedFlags: [.maskCommand]
    )
    precondition(!isolatedState.satisfies(modifiers: ["Command"], key: keyK),
                 "injected KeyK and Command in OS HID state must not enter physical key state")
    precondition(!isolatedState.satisfies(modifiers: ["Command"], key: nil),
                 "injected Command modifier in OS HID state must not enter physical key state")
    // Physical Right Command held while web viewer holds Left Command: only physical Right Command enters.
    var mixedSideState = PhysicalKeyState()
    mixedSideState.sync(
      isKeyDown: { $0 == cmdLeft || $0 == cmdRight },
      flags: [.maskCommand],
      excludedKeys: [cmdLeft],
      excludedFlags: [.maskCommand]
    )
    precondition(mixedSideState.downKeys == [cmdRight],
                 "physical Right Command stays visible while injected Left Command is excluded")

    // ---- Fix round 2, Finding 2: ordinary edge on same range with resistance 0 is never lost or held up ----
    let display = CGRect(x: 0, y: 0, width: 100, height: 100)
    let rightStop = PortalReturnStop(display: display, side: "right", range: 0.0...1.0)
    let bottomStop = PortalReturnStop(display: display, side: "bottom", range: 0.0...1.0)
    let edgePt = CGPoint(x: 99, y: 50)
    let insidePt = CGPoint(x: 40, y: 50)
    let bottomPt = CGPoint(x: 50, y: 99)
    let screenOff: (CGPoint, String) -> Double = { p, side in
      (side == "left" || side == "right") ? Double(p.y / 100.0) : Double(p.x / 100.0)
    }

    // 2a: Keyed portal and ordinary return on the same right range, resistance 0, chord UP -> ordinary edge crosses immediately!
    var f2State = PortalReturnCheckState()
    var f2OrdinaryCrossed = false
    let f2Rules = [PortalReturnRule(side: "right", modifiers: ["Command"], key: keyK, stop: rightStop)]
    let f2Step = evaluatePortalReturn(
      point: edgePt, rules: f2Rules, portalOnly: false, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 10.0, state: &f2State,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { f2OrdinaryCrossed = true; return true }
    )
    precondition(f2Step == .ordinaryEdgeCrossed && f2OrdinaryCrossed && f2State.pending == nil,
                 "eligible ordinary edge crosses immediately on the first push without asking or stalling")

    // 2b: While a keyed ask IS pending on bottom, pushing an ordinary right edge still crosses immediately (not blocked by busy).
    var f2bState = PortalReturnCheckState()
    let f2bRules = [PortalReturnRule(side: "bottom", modifiers: ["Command"], key: keyK, stop: bottomStop)]
    let f2bAsk = evaluatePortalReturn(
      point: bottomPt, rules: f2bRules, portalOnly: false, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 10.0, state: &f2bState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(bottomPt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    if case .askDriver(let req) = f2bAsk {
      precondition(req.token == 1 && f2bState.pending != nil, "non-ordinary keyed portal asks driver")
    } else {
      preconditionFailure("expected askDriver on bottom portal")
    }
    var f2bOrdinaryCrossed = false
    let f2bCross = evaluatePortalReturn(
      point: edgePt, rules: f2bRules, portalOnly: false, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 10.05, state: &f2bState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { f2bOrdinaryCrossed = true; return true }
    )
    precondition(f2bCross == .ordinaryEdgeCrossed && f2bOrdinaryCrossed && f2bState.pending == nil,
                 "ordinary edge is never suppressed while a keyed ask is pending on another edge")

    // ---- Fix round 2, Finding 3: retreat during ask, commit recheck, partial retreat, retreat after denial ----
    // 3a: Retreat to x=40 during ask -> retires pending token; later local Command-K + timeout does NOT cross.
    var f3State = PortalReturnCheckState()
    var retiredTokens: [Int] = []
    let f3Rules = [PortalReturnRule(side: "right", modifiers: ["Command"], key: keyK, stop: rightStop)]
    let f3Ask = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 10.0, state: &f3State,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false },
      onRetire: { retiredTokens.append($0) }
    )
    guard case .askDriver(let f3Req) = f3Ask else { preconditionFailure("expected askDriver") }
    let f3Retreat = evaluatePortalReturn(
      point: insidePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 10.05, state: &f3State,
      screenOffset: screenOff,
      pushPortal: { _, _, _ in nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false },
      onRetire: { retiredTokens.append($0) }
    )
    precondition(f3Retreat == .none && f3State.pending == nil && retiredTokens == [f3Req.token],
                 "retreating from portal edge immediately retires pending ask")
    let f3Timeout = performPortalReturnCancel(
      token: f3Req.token, denied: false, timeout: true, now: 10.25, armed: true,
      currentPoint: insidePt, rules: f3Rules, physical: receiverLocal, state: &f3State,
      screenOffset: screenOff
    )
    precondition(f3Timeout == nil, "timeout after retreat must not cross even when receiver now holds Command-K")

    // 3b: Affirmative commit rechecks hit at currentPoint (even without an intervening prune).
    var f3bState = PortalReturnCheckState()
    let f3bAsk = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 11.0, state: &f3bState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    guard case .askDriver(let f3bReq) = f3bAsk else { preconditionFailure("expected askDriver") }
    var dragCalledOnStale = false
    let f3bCommit = performPortalReturnCommit(
      token: f3bReq.token, portal: 0, armed: true, currentPoint: insidePt, rules: f3Rules,
      state: &f3bState, screenOffset: screenOff, disarm: { preconditionFailure("must not disarm on stale commit") },
      leaveFlash: { _, _ in },
      returnDrag: { _ in dragCalledOnStale = true; return nil },
      takeWindowGrab: { (0, 0) }
    )
    precondition((f3bCommit["stale"] as? Bool) == true && !dragCalledOnStale && f3bState.pending == nil,
                 "commit rechecks current point and rejects as stale when pointer left portal")

    // 3c: Overlapping targets — sliding from shared zone (y=50) to second-only zone (y=80) prunes portal 0 and keeps portal 1.
    let topHalfStop = PortalReturnStop(display: display, side: "right", range: 0.0...0.6)
    let botHalfStop = PortalReturnStop(display: display, side: "right", range: 0.4...1.0)
    let overlapRules = [
      PortalReturnRule(side: "right", modifiers: ["Command"], key: keyZ, stop: topHalfStop),
      PortalReturnRule(side: "right", modifiers: ["Command"], key: keyY, stop: botHalfStop),
    ]
    var ovState = PortalReturnCheckState()
    let ovAsk = evaluatePortalReturn(
      point: CGPoint(x: 99, y: 50), rules: overlapRules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 12.0, state: &ovState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(CGPoint(x: 99, y: 50), side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    guard case .askDriver(let ovReq) = ovAsk else { preconditionFailure("expected overlap ask") }
    precondition(ovReq.candidates.map { $0.index } == [0, 1], "both overlapping candidates entered ask")
    let slidePt = CGPoint(x: 99, y: 80)
    _ = evaluatePortalReturn(
      point: slidePt, rules: overlapRules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 12.02, state: &ovState,
      screenOffset: screenOff,
      pushPortal: { _, _, _ in nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    precondition(ovState.pending?.candidates.map { $0.index } == [1], "sliding along edge pruned portal 0 and kept portal 1")
    let ovCommit = performPortalReturnCommit(
      token: ovReq.token, portal: 1, armed: true, currentPoint: slidePt, rules: overlapRules,
      state: &ovState, screenOffset: screenOff, disarm: {},
      leaveFlash: { _, _ in }, returnDrag: { _ in nil }, takeWindowGrab: { (0, 0) }
    )
    precondition((ovCommit["stale"] as? Bool) == false && abs(((ovCommit["portalOffset"] as? Double) ?? 0) - 0.8) < 1e-6,
                 "committing surviving overlapping candidate succeeds with updated point/offset")

    // 3d: Retreat after denial clears denial cooldown so re-approaching asks immediately, while staying at edge respects cooldown.
    var denyState = PortalReturnCheckState()
    let denyAsk1 = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 13.0, state: &denyState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    guard case .askDriver(let denyReq1) = denyAsk1 else { preconditionFailure("expected denyAsk1") }
    _ = performPortalReturnCancel(
      token: denyReq1.token, denied: true, timeout: false, now: 13.01, armed: true,
      currentPoint: edgePt, rules: f3Rules, physical: receiverEmpty, state: &denyState,
      screenOffset: screenOff
    )
    precondition(denyState.isDenied(index: 0, now: 13.03), "staying at edge keeps brief denial cooldown")
    let suppressedAtEdge = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 13.03, state: &denyState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    precondition(suppressedAtEdge == .none, "staying at edge during denial cooldown avoids ask spam")
    _ = evaluatePortalReturn(
      point: insidePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 13.04, state: &denyState,
      screenOffset: screenOff,
      pushPortal: { _, _, _ in nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    precondition(!denyState.isDenied(index: 0, now: 13.04), "retreating off portal clears denial cooldown")
    let freshAfterRetreat = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 13.05, state: &denyState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    if case .askDriver(let freshReq) = freshAfterRetreat {
      precondition(freshReq.token == denyReq1.token + 1, "re-approaching after retreat starts a fresh ask immediately")
    } else {
      preconditionFailure("expected fresh askDriver after retreat")
    }

    // ---- Fix round 2, Finding 7: successful remote commit runs returnDrag (Finder drag catcher & TwinDesk drag) ----
    // 7a: Finder drag active on receiver -> commit invokes returnDrag at committed point and includes paths.
    var f7FinderState = PortalReturnCheckState()
    let f7Ask = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 14.0, state: &f7FinderState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    guard case .askDriver(let f7Req) = f7Ask else { preconditionFailure("expected f7Ask") }
    var finderDragAt: CGPoint? = nil
    var f7Disarmed = false
    let f7FinderCommit = performPortalReturnCommit(
      token: f7Req.token, portal: 0, armed: true, currentPoint: edgePt, rules: f3Rules,
      state: &f7FinderState, screenOffset: screenOff, disarm: { f7Disarmed = true },
      leaveFlash: { _, _ in },
      returnDrag: { pt in finderDragAt = pt; return ["paths": ["/tmp/sample.txt"]] },
      takeWindowGrab: { (0, 0) }
    )
    precondition((f7FinderCommit["stale"] as? Bool) == false && f7Disarmed, "remote commit succeeded and disarmed")
    precondition(finderDragAt == edgePt, "remote commit invoked returnDrag catcher at committed point")
    precondition(((f7FinderCommit["drag"] as? [String: Any])?["paths"] as? [String]) == ["/tmp/sample.txt"],
                 "remote commit preserved Finder drag payload")

    // 7b: Incoming TwinDesk drag active -> commit invokes returnDrag and preserves {back: true}.
    var f7TwinState = PortalReturnCheckState()
    let f7TwinAsk = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 15.0, state: &f7TwinState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    guard case .askDriver(let f7TwinReq) = f7TwinAsk else { preconditionFailure("expected f7TwinAsk") }
    let f7TwinCommit = performPortalReturnCommit(
      token: f7TwinReq.token, portal: 0, armed: true, currentPoint: edgePt, rules: f3Rules,
      state: &f7TwinState, screenOffset: screenOff, disarm: {},
      leaveFlash: { _, _ in },
      returnDrag: { _ in ["back": true] },
      takeWindowGrab: { (0, 0) }
    )
    precondition((f7TwinCommit["stale"] as? Bool) == false &&
                 ((f7TwinCommit["drag"] as? [String: Any])?["back"] as? Bool) == true,
                 "remote commit preserved TwinDesk drag back payload")

    // ---- Timeout local fallback when pointer stays on edge still works ----
    var fbState = PortalReturnCheckState()
    let fbAsk = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 16.0, state: &fbState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    guard case .askDriver(let fbReq) = fbAsk else { preconditionFailure("expected fbAsk") }
    let fbHit = performPortalReturnCancel(
      token: fbReq.token, denied: false, timeout: true, now: 16.25, armed: true,
      currentPoint: edgePt, rules: f3Rules, physical: receiverLocal, state: &fbState,
      screenOffset: screenOff
    )
    precondition(fbHit?.candidate.index == 0 && fbHit?.point == edgePt,
                 "timeout still falls back to receiver physical keyboard when pointer remains on the portal")

    print("portal return chord: ok")
  }
}
