// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: swiftc -o /tmp/portal-return-chord Sources/macshare-helper/CrossingModifier.swift \
//   Sources/macshare-helper/PortalReturnChord.swift Sources/macshare-helper/KeyCodes.swift \
//   Sources/macshare-helper/InputSourceShortcut.swift test/portal-return-chord.swift && /tmp/portal-return-chord
import CoreGraphics

// InputSourceShortcut.shouldSwitch(heldKinds:) links against InputSources.selectableCount();
// this test calls the pure shouldSwitch(heldKinds:bindings:selectableSourceCount:) overload directly.
enum InputSources {
  static func selectableCount() -> Int { 2 }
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

    // Finding 1: phone or web injected keys/modifiers in legacy flags never satisfy a capable driver's chord.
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
    // Receiver's own physical keyboard still counts immediately without asking the driver.
    var receiverLocal = PhysicalKeyState()
    receiverLocal.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    receiverLocal.recordKey(keyK, down: true)
    precondition(
      portalChordAccess(modifiers: ["Command"], key: keyK, remoteChordCheck: true,
                        physical: receiverLocal, legacyFlags: [], legacyDown: []) == .allowed,
      "receiver's own physical keyboard still authorizes the return immediately"
    )
    // Driver holding only Command (phone held K) or only K (web held Command) does not satisfy Command-K.
    var driver = PhysicalKeyState()
    driver.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    precondition(!driver.satisfies(modifiers: ["Command"], key: keyK), "Command alone on driver fails Command-K")
    driver.recordFlags(keyCode: cmdLeft, flags: [])
    driver.recordKey(keyK, down: true)
    precondition(!driver.satisfies(modifiers: ["Command"], key: keyK), "K alone on driver fails Command-K")
    driver.recordKey(keyK, down: false)

    // Finding 2: chord held before entry returns, autorepeat + release closes gate, keyboard sharing off still tracks.
    driver.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    driver.recordKey(keyK, down: true)
    precondition(driver.satisfies(modifiers: ["Command"], key: keyK), "chord held before entry counts")
    driver.recordKey(keyK, down: true) // autorepeat after capture starts
    precondition(driver.satisfies(modifiers: ["Command"], key: keyK), "autorepeat keeps key held")
    driver.recordKey(keyK, down: false) // physical key-up while capturing
    precondition(!driver.satisfies(modifiers: ["Command"], key: keyK),
                 "releasing K closes the return gate even while Command remains held")
    driver.recordFlags(keyCode: cmdLeft, flags: [])
    // Re-pressing Command later does not re-open the gate.
    driver.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08))
    precondition(!driver.satisfies(modifiers: ["Command"], key: keyK), "later Command alone does not return")
    // Both sides of a modifier: releasing left while right stays held keeps Command active.
    driver.recordFlags(keyCode: cmdRight, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x08 | 0x10))
    driver.recordFlags(keyCode: cmdLeft, flags: CGEventFlags(rawValue: CGEventFlags.maskCommand.rawValue | 0x10))
    driver.recordKey(keyK, down: true)
    precondition(driver.satisfies(modifiers: ["Command"], key: keyK), "right Command stays held after left releases")
    driver.recordFlags(keyCode: cmdRight, flags: [])
    precondition(!driver.satisfies(modifiers: ["Command"], key: keyK), "releasing right Command clears modifier")
    driver.recordKey(keyK, down: false)
    // Hotkey modifier (AltRight) also tracks in physical state.
    driver.recordFlags(keyCode: altRight, flags: CGEventFlags(rawValue: CGEventFlags.maskAlternate.rawValue | 0x40))
    driver.recordKey(keyK, down: true)
    precondition(driver.satisfies(modifiers: ["Alt"], key: keyK), "Right Option works as a return portal modifier")
    driver.recordFlags(keyCode: altRight, flags: [])
    driver.recordKey(keyK, down: false)

    // Finding 4: untranslated physical KeyY vs KeyZ on a German driver with a US receiver.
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

    // Finding 5: Control-Space when macOS input-source shortcut is enabled on the receiver.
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

    // Mixed versions and unkeyed portals.
    precondition(
      portalChordAccess(modifiers: [], key: nil, remoteChordCheck: true,
                        physical: receiverEmpty, legacyFlags: [], legacyDown: []) == .allowed,
      "unkeyed portal returns immediately without asking the driver"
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

    // Pending ask lifecycle: single in-flight guard, commit, stale/reset rejection, denial cooldown, timeout local fallback.
    var state = PortalReturnCheckState()
    let c0 = PortalReturnCandidate(index: 0, side: "bottom", offset: 0.4, local: 0.25, modifiers: ["Command"], key: keyK)
    let c1 = PortalReturnCandidate(index: 1, side: "bottom", offset: 0.4, local: 0.25, modifiers: ["Control"], key: space)
    let p1 = state.begin(point: CGPoint(x: 100, y: 200), candidates: [c0, c1], now: 10.0)!
    precondition(state.isBusy(now: 10.01), "ask is in flight")
    precondition(state.begin(point: CGPoint(x: 100, y: 200), candidates: [c0], now: 10.01) == nil,
                 "duplicate ask suppressed while one is pending")
    let committed = state.commit(token: p1.token, portal: 1)!
    precondition(committed.candidate.index == 1 && !state.isBusy(now: 10.02), "commit picks matched candidate")
    precondition(state.commit(token: p1.token, portal: 1) == nil, "cannot commit the same token twice")

    let p2 = state.begin(point: CGPoint(x: 100, y: 200), candidates: [c0], now: 11.0)!
    precondition(state.cancel(token: p2.token, denied: true, timeout: false, now: 11.01, physical: receiverEmpty) == nil)
    precondition(state.isDenied(index: 0, now: 11.05), "brief denial cooldown suppresses edge spam")
    precondition(!state.isDenied(index: 0, now: 11.15), "denial cooldown expires quickly")

    let p3 = state.begin(point: CGPoint(x: 100, y: 200), candidates: [c0], now: 12.0)!
    state.reset() // teardown / disarm / local takeback / driver switch
    precondition(state.commit(token: p3.token, portal: 0) == nil, "reset retires pending token")

    let p4 = state.begin(point: CGPoint(x: 100, y: 200), candidates: [c0], now: 13.0)!
    precondition(state.cancel(token: p4.token, denied: false, timeout: true, now: 13.25, physical: receiverEmpty) == nil,
                 "timeout with no local chord does not cross")
    let p5 = state.begin(point: CGPoint(x: 100, y: 200), candidates: [c0], now: 14.0)!
    let fallback = state.cancel(token: p5.token, denied: false, timeout: true, now: 14.25, physical: receiverLocal)
    precondition(fallback?.candidate.index == 0, "timeout falls back to the receiver's own physical keyboard")

    print("portal return chord: ok")
  }
}
