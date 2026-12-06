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

private func runNodeOverlapBoundaryCheck(repoRoot: String, staleLine: String, commitLine: String) {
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
  const staleLine = process.argv[2];
  const commitLine = process.argv[3];
  const { Helper } = require(path.join(root, 'mac/helper.js'));
  const { Kvm } = require(path.join(root, 'mac/mesh/kvm.js'));
  (async () => {
    const helper = new Helper();
    Object.defineProperty(helper, 'running', { value: true });
    let commitCount = 0;
    const finished = [];
    helper._write = (obj) => {
      if (obj.cmd === 'portalReturnCommit') {
        commitCount += 1;
        const raw = JSON.parse(commitCount === 1 ? staleLine : commitLine);
        raw.id = obj.id;
        queueMicrotask(() => helper._onLine(JSON.stringify(raw)));
      } else if (obj.cmd === 'portalReturnFinish') {
        finished.push({ token: obj.token, portal: obj.portal });
      }
      return true;
    };
    const sent = [];
    const returns = [];
    const receiver = Object.assign(Object.create(Kvm.prototype), {
      helper, helperChordCheck: true, mode: 'driven', partner: 'A', peerRoute: 1,
      drivenEpoch: 4, returnArmEpoch: 5, locked: false, drivenMouse: true, drivenPortalChord: true,
      portalExits: [
        { id: 'pK', key: 'KeyK', modifiers: ['Command'], target: { side: 'right' } },
        { id: 'pJ', key: 'KeyK', modifiers: ['Command'], target: { side: 'right' } },
      ],
      layoutSync: { edgeConfig: () => ({ sides: ['right'] }) },
      getSettings: () => ({ kvm: { resistancePx: 0 } }),
      hub: { bus: { connectedIds: () => ['A'] }, sessions: { get: () => ({ connected: true, transport: 'ip' }) } },
      config() {}, emit() {},
      _send: (_, m) => sent.push(m),
      _onReturn: (m) => returns.push(m),
    });
    receiver._onPortalReturnCheck({
      token: 1,
      candidates: [
        { portal: 0, side: 'right', offset: 0.5, portalOffset: 0.5 },
        { portal: 1, side: 'right', offset: 0.5, portalOffset: 0.5 },
      ],
    });
    assert.deepStrictEqual(sent.map((m) => m.id), ['pK']);
    receiver._onPortalChord({ route: 1, req: sent[0].req, held: true }, 'A');
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.deepStrictEqual(sent.map((m) => m.id), ['pK', 'pJ'], 'stale overlap commit advances to surviving second portal');
    receiver._onPortalChord({ route: 1, req: sent[1].req, held: true }, 'A');
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(returns.length, 1, 'second portal commit completes return');
    assert.deepStrictEqual(finished, [{ token: 1, portal: 1 }], 'portalReturnFinish sent once for committed second portal');
    assert.strictEqual(returns[0].portal, 1);
    assert.ok(Math.abs(returns[0].portalOffset - 0.8) < 1e-6);
  })().catch((e) => { console.error(e); process.exit(1); });
  """
  let proc = Process()
  proc.executableURL = URL(fileURLWithPath: "/usr/bin/env")
  proc.arguments = ["node", "-e", script, repoRoot, staleLine, commitLine]
  let errPipe = Pipe()
  proc.standardError = errPipe
  try! proc.run()
  proc.waitUntilExit()
  let stderr = String(data: errPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
  precondition(proc.terminationStatus == 0, "Swift -> Helper -> Kvm overlap boundary check failed: \(stderr)")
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

    // ---- Fix round 2 + build 120, Finding 5: private injector source, startup/recovery sync, same-code physical overlap ----
    // 5a: Injector uses an isolated .privateState Quartz source so injected events never write to .hidSystemState.
    // Constructs the source and an in-memory CGEvent only; never posts OS input.
    guard let injectorSource = makeInjectorEventSource() else {
      preconditionFailure("makeInjectorEventSource() must create a CGEventSource")
    }
    precondition(injectorSource.sourceStateID != .hidSystemState &&
                 injectorSource.sourceStateID != .combinedSessionState,
                 "injector source must have its own private state table, not .hidSystemState")
    precondition(injectorSource.localEventsSuppressionInterval == 0,
                 "injector source disables local event suppression interval")
    if let sampleEv = CGEvent(keyboardEventSource: injectorSource, virtualKey: cmdLeft, keyDown: true) {
      let evStateId = sampleEv.getIntegerValueField(.eventSourceStateID)
      precondition(evStateId == Int64(injectorSource.sourceStateID.rawValue) &&
                   evStateId != Int64(CGEventSourceStateID.hidSystemState.rawValue),
                   "events created with injector source carry its private state table ID")
    } else {
      preconditionFailure("expected in-memory CGEvent from private source")
    }

    // 5b: Command held before the tap starts, then K pressed: sync seeds Command so Command-K matches.
    var startupState = PhysicalKeyState()
    startupState.sync(isKeyDown: { $0 == cmdLeft }, flags: [.maskCommand])
    startupState.recordKey(keyK, down: true)
    precondition(startupState.satisfies(modifiers: ["Command"], key: keyK),
                 "pre-held Command synced at tap startup satisfies Command-K once K is pressed")
    // Flags-only authoritative state (without per-VK side bit) also seeds Command.
    var flagsOnlyStartup = PhysicalKeyState()
    flagsOnlyStartup.sync(isKeyDown: { _ in false }, flags: [.maskCommand])
    flagsOnlyStartup.recordKey(keyK, down: true)
    precondition(flagsOnlyStartup.satisfies(modifiers: ["Command"], key: keyK),
                 "authoritative modifier flags at startup seed Command")

    // 5c: Tap timeout spans physical K-up: recovery sync drops K so later Command alone does NOT match.
    var recoveredState = PhysicalKeyState()
    recoveredState.recordKey(keyK, down: true)
    recoveredState.recordFlags(keyCode: cmdLeft, flags: [.maskCommand])
    // Tap disabled -> physical K-up missed -> tap re-enabled -> recovery sync sees neither K nor Command down.
    recoveredState.sync(isKeyDown: { _ in false }, flags: [])
    recoveredState.recordFlags(keyCode: cmdLeft, flags: [.maskCommand])
    precondition(!recoveredState.satisfies(modifiers: ["Command"], key: keyK),
                 "missed K-up during tap timeout is cleared on tap recovery")

    // 5d: Build 120 Finding 5 — same-code overlap during tap recovery:
    // Because Injector posts from a .privateState source, .hidSystemState reflects only hardware keys.
    // When both driver (injected) and receiver (physical) hold Left Command and receiver holds K,
    // tap recovery reads .hidSystemState directly without subtracting injected keys and keeps Command-K held.
    var overlapCmdState = PhysicalKeyState()
    overlapCmdState.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    overlapCmdState.recordKey(keyK, down: true)
    overlapCmdState.sync(isKeyDown: { $0 == cmdLeft || $0 == keyK }, flags: [.maskCommand])
    precondition(overlapCmdState.satisfies(modifiers: ["Command"], key: keyK),
                 "tap recovery preserves physical Left Command + K when injector also holds Left Command")
    // Same-code overlap for K itself: physical Command-K stays held when injector also holds K.
    var overlapKState = PhysicalKeyState()
    overlapKState.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    overlapKState.recordKey(keyK, down: true)
    overlapKState.sync(isKeyDown: { $0 == cmdLeft || $0 == keyK }, flags: [.maskCommand])
    precondition(overlapKState.satisfies(modifiers: ["Command"], key: keyK),
                 "tap recovery preserves physical Command-K when injector also holds K")
    // When physical Left Command is released during tap timeout while injector still holds Left Command
    // in its private state, .hidSystemState reports Left Command up and recovery drops it.
    overlapCmdState.sync(isKeyDown: { $0 == keyK }, flags: [])
    precondition(!overlapCmdState.satisfies(modifiers: ["Command"], key: keyK),
                 "releasing physical Left Command during tap timeout clears it even if injector holds it")
    // Injected-only keys (Phone Remote K, web MetaLeft, driver Command) stay out of .hidSystemState.
    var injectedOnlyState = PhysicalKeyState()
    injectedOnlyState.sync(isKeyDown: { _ in false }, flags: [])
    precondition(!injectedOnlyState.satisfies(modifiers: ["Command"], key: keyK) &&
                 !injectedOnlyState.satisfies(modifiers: ["Command"], key: nil),
                 "injected-only keys in private source never enter physical key state")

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
    var peekCalledOnStale = false
    let f3bCommit = performPortalReturnCommit(
      token: f3bReq.token, portal: 0, armed: true, currentPoint: insidePt, rules: f3Rules,
      state: &f3bState, now: 11.01, screenOffset: screenOff,
      peekWindowGrab: { peekCalledOnStale = true; return (0, 0) }
    )
    precondition((f3bCommit["stale"] as? Bool) == true && !peekCalledOnStale && f3bState.pending == nil && f3bState.prepared == nil,
                 "commit rechecks current point and rejects as stale when pointer left portal")

    // 3c: Build 120 Finding 3 — non-crossing local drag inward (Sync touchpads on) retires pending hit via updatePortalReturnPosition.
    var f3DragState = PortalReturnCheckState()
    var f3DragRetired: [Int] = []
    var f3DragResetPushes: [Int] = []
    let f3DragAsk = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 11.5, state: &f3DragState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    guard case .askDriver(let f3DragReq) = f3DragAsk else { preconditionFailure("expected f3DragAsk") }
    updatePortalReturnPosition(
      point: insidePt, rules: f3Rules, state: &f3DragState,
      screenOffset: screenOff,
      resetPortalPush: { f3DragResetPushes.append($0) },
      onRetire: { f3DragRetired.append($0) }
    )
    precondition(f3DragState.pending == nil && f3DragRetired == [f3DragReq.token] && f3DragResetPushes == [0],
                 "local drag inward retires pending ask and resets portal push")
    let f3DragCommit = performPortalReturnCommit(
      token: f3DragReq.token, portal: 0, armed: true, currentPoint: insidePt, rules: f3Rules,
      state: &f3DragState, now: 11.55, screenOffset: screenOff
    )
    precondition((f3DragCommit["stale"] as? Bool) == true && f3DragCommit["remaining"] == nil && f3DragState.prepared == nil,
                 "commit after local drag retreat returns stale with no remaining candidates")
    let f3DragTimeout = performPortalReturnCancel(
      token: f3DragReq.token, denied: false, timeout: true, now: 11.75, armed: true,
      currentPoint: insidePt, rules: f3Rules, physical: receiverLocal, state: &f3DragState,
      screenOffset: screenOff
    )
    precondition(f3DragTimeout == nil, "timeout fallback after local drag retreat must not cross")

    // 3d: Build 120 Finding 4 — overlapping targets with the same chord: sliding off portal 0 into portal 1,
    // then receiving an affirmative commit for the retired portal 0, preserves portal 1 on the pending token
    // and returns stale with remaining=[1] so KVM asks and commits portal 1 without a second push.
    let topHalfStop = PortalReturnStop(display: display, side: "right", range: 0.0...0.6)
    let botHalfStop = PortalReturnStop(display: display, side: "right", range: 0.4...1.0)
    let overlapRules = [
      PortalReturnRule(side: "right", modifiers: ["Command"], key: keyK, stop: topHalfStop),
      PortalReturnRule(side: "right", modifiers: ["Command"], key: keyK, stop: botHalfStop),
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
    // Commit retired portal 0 first (the real message order when driver answers yes for portal 0):
    let ovStale0 = performPortalReturnCommit(
      token: ovReq.token, portal: 0, armed: true, currentPoint: slidePt, rules: overlapRules,
      state: &ovState, now: 12.03, screenOffset: screenOff
    )
    precondition((ovStale0["stale"] as? Bool) == true && (ovStale0["remaining"] as? [Int]) == [1],
                 "committing pruned portal 0 reports stale with surviving remaining=[1]")
    precondition(ovState.pending?.token == ovReq.token && ovState.pending?.candidates.map { $0.index } == [1] && ovState.prepared == nil,
                 "committing pruned portal 0 preserves surviving portal 1 on the active pending token")
    let ovCommit = performPortalReturnCommit(
      token: ovReq.token, portal: 1, armed: true, currentPoint: slidePt, rules: overlapRules,
      state: &ovState, now: 12.04, screenOffset: screenOff
    )
    precondition((ovCommit["stale"] as? Bool) == false && abs(((ovCommit["portalOffset"] as? Double) ?? 0) - 0.8) < 1e-6 && ovState.prepared?.token == ovReq.token,
                 "committing surviving overlapping candidate prepares commit with updated point/offset")
    var ovDisarmed = false
    let ovFinish = performPortalReturnFinish(
      token: ovReq.token, currentPoint: slidePt, state: &ovState,
      disarm: { ovDisarmed = true }, leaveFlash: { _, _ in }, returnDrag: { _ in nil }, takeWindowGrab: { (0, 0) }
    )
    precondition(ovFinish != nil && ovDisarmed && ovState.prepared == nil,
                 "finishing prepared overlapping candidate disarms and clears prepared state")
    if FileManager.default.fileExists(atPath: repoRoot + "/mac/helper.js") {
      let staleLine = String(data: try! JSONSerialization.data(withJSONObject: helperReplyObject(id: 1, fields: ovStale0)), encoding: .utf8)!
      let commitLine = String(data: try! JSONSerialization.data(withJSONObject: helperReplyObject(id: 2, fields: ovCommit)), encoding: .utf8)!
      runNodeOverlapBoundaryCheck(repoRoot: repoRoot, staleLine: staleLine, commitLine: commitLine)
    }

    // Build 120 Finding 1: expired commit deadlineMs rejects as stale without disarming or running drag handling.
    var dlState = PortalReturnCheckState()
    let dlAsk = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: true, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 12.5, state: &dlState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    guard case .askDriver(let dlReq) = dlAsk else { preconditionFailure("expected dlAsk") }
    let dlExpired = performPortalReturnCommit(
      token: dlReq.token, portal: 0, armed: true, currentPoint: edgePt, rules: f3Rules,
      state: &dlState, now: 12.55, deadlineMs: 1000.0, nowMs: 1050.0, screenOffset: screenOff,
      peekWindowGrab: { preconditionFailure("expired commit must not inspect window grab") }
    )
    precondition((dlExpired["stale"] as? Bool) == true && dlState.pending == nil && dlState.prepared == nil,
                 "expired commit deadline rejects cleanly as stale and retires pending token")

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

    // ---- Two-phase commit: prepare without side effects; finish disarms and runs returnDrag/WindowGrab ----
    // 7a: Delayed/cancelled commit leaves Finder drag and WindowGrab untouched (no premature disarm/catcher).
    var f7CancelState = PortalReturnCheckState()
    let f7CancelAsk = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: false, remoteChordCheck: true,
      physical: receiverEmpty, legacyFlags: [], legacyDown: [], now: 13.5, state: &f7CancelState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { false }
    )
    guard case .askDriver(let f7CancelReq) = f7CancelAsk else { preconditionFailure("expected f7CancelAsk") }
    var grabTakenOnPrepare = false
    let f7PreparedReply = performPortalReturnCommit(
      token: f7CancelReq.token, portal: 0, armed: true, currentPoint: edgePt, rules: f3Rules,
      state: &f7CancelState, now: 13.51, screenOffset: screenOff,
      peekWindowGrab: { (42, 777) }
    )
    precondition((f7PreparedReply["stale"] as? Bool) == false && (f7PreparedReply["moving"] as? Int) == 42 && (f7PreparedReply["movingPid"] as? Int) == 777,
                 "commit prepares reply with read-only window grab metadata")
    precondition(f7CancelState.pending == nil && f7CancelState.prepared?.token == f7CancelReq.token && !grabTakenOnPrepare,
                 "commit moves token to prepared without disarming or taking drag/window grab")
    let whilePrepared = evaluatePortalReturn(
      point: edgePt, rules: f3Rules, portalOnly: false, remoteChordCheck: true,
      physical: receiverLocal, legacyFlags: [], legacyDown: [], now: 13.52, state: &f7CancelState,
      screenOffset: screenOff,
      pushPortal: { _, side, onEdge in onEdge ? screenOff(edgePt, side) : nil },
      resetPortalPush: { _ in },
      checkOrdinaryEdges: { preconditionFailure("prepared commit pauses competing ordinary edge until finished or cancelled") }
    )
    precondition(whilePrepared == .none, "prepared commit prevents duplicate asks or competing crossings")
    let cancelPreparedFallback = performPortalReturnCancel(
      token: f7CancelReq.token, denied: false, timeout: true, now: 13.8, armed: true,
      currentPoint: edgePt, rules: f3Rules, physical: receiverLocal, state: &f7CancelState,
      screenOffset: screenOff
    )
    precondition(cancelPreparedFallback == nil && f7CancelState.prepared == nil,
                 "cancelling a prepared commit clears it cleanly with no fallback and no drag side effects")
    let lateFinishAfterCancel = performPortalReturnFinish(
      token: f7CancelReq.token, currentPoint: edgePt, state: &f7CancelState,
      disarm: { preconditionFailure("cancelled token must not disarm on finish") },
      leaveFlash: { _, _ in preconditionFailure("cancelled token must not flash on finish") },
      returnDrag: { _ in preconditionFailure("cancelled token must not run returnDrag on finish") },
      takeWindowGrab: { preconditionFailure("cancelled token must not take window grab on finish") }
    )
    precondition(lateFinishAfterCancel == nil, "finish after cancel is a strict no-op")

    // 7b: Finder drag active on receiver -> commit prepares, then finish disarms, runs returnDrag at committed point,
    // takes window grab, and ignores any duplicate finish call.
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
    let f7FinderCommit = performPortalReturnCommit(
      token: f7Req.token, portal: 0, armed: true, currentPoint: edgePt, rules: f3Rules,
      state: &f7FinderState, now: 14.01, screenOffset: screenOff,
      peekWindowGrab: { (99, 1234) }
    )
    precondition((f7FinderCommit["stale"] as? Bool) == false && f7FinderState.prepared?.token == f7Req.token,
                 "remote commit prepared token without running Finder drag catcher")
    var finderDragAt: CGPoint? = nil
    var f7Disarmed = false
    var f7FinishCalls = 0
    let f7FinderOutcome = performPortalReturnFinish(
      token: f7Req.token, currentPoint: edgePt, state: &f7FinderState,
      disarm: { f7Disarmed = true },
      leaveFlash: { _, _ in },
      returnDrag: { pt in f7FinishCalls += 1; finderDragAt = pt; return ["paths": ["/tmp/sample.txt"]] },
      takeWindowGrab: { grabTakenOnPrepare = true; return (99, 1234) }
    )
    precondition(f7FinderOutcome != nil && f7Disarmed && grabTakenOnPrepare && f7FinderState.prepared == nil,
                 "finish disarmed watch, ran drag handoff, and took window grab")
    precondition(finderDragAt == edgePt, "finish invoked returnDrag catcher at committed point")
    precondition(((f7FinderOutcome?["drag"] as? [String: Any])?["paths"] as? [String]) == ["/tmp/sample.txt"],
                 "finish preserved Finder drag payload")
    let duplicateFinish = performPortalReturnFinish(
      token: f7Req.token, currentPoint: edgePt, state: &f7FinderState,
      disarm: { preconditionFailure("duplicate finish must not disarm twice") },
      leaveFlash: { _, _ in },
      returnDrag: { _ in preconditionFailure("duplicate finish must not run returnDrag twice") },
      takeWindowGrab: { (0, 0) }
    )
    precondition(duplicateFinish == nil && f7FinishCalls == 1, "finish is idempotent")

    // 7c: Incoming TwinDesk drag active -> commit prepares, then finish invokes returnDrag and preserves {back: true}.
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
      state: &f7TwinState, now: 15.01, screenOffset: screenOff
    )
    precondition((f7TwinCommit["stale"] as? Bool) == false && f7TwinState.prepared?.token == f7TwinReq.token,
                 "TwinDesk drag commit prepared cleanly")
    let f7TwinOutcome = performPortalReturnFinish(
      token: f7TwinReq.token, currentPoint: edgePt, state: &f7TwinState,
      disarm: {},
      leaveFlash: { _, _ in },
      returnDrag: { _ in ["back": true] },
      takeWindowGrab: { (0, 0) }
    )
    precondition(((f7TwinOutcome?["drag"] as? [String: Any])?["back"] as? Bool) == true,
                 "finish preserved TwinDesk drag back payload")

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
