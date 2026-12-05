// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import CoreGraphics

@main
struct PortalReturnKeyTest {
  static func main() {
    let k: UInt16 = 0x28 // KeyK
    precondition(portalReturnAllowed(modifiers: ["Command"], key: k, flags: [.maskCommand], down: [k]),
                 "Command and K together may come back")
    precondition(!portalReturnAllowed(modifiers: ["Command"], key: k, flags: [.maskCommand], down: []),
                 "Command alone must not come back through a Command-K portal")
    precondition(!portalReturnAllowed(modifiers: ["Command"], key: k, flags: [], down: [k]),
                 "K without Command must not come back")
    precondition(portalReturnAllowed(modifiers: ["Command"], key: nil, flags: [.maskCommand], down: []),
                 "a portal with no extra key still comes back on its modifiers")
    precondition(!portalReturnAllowed(modifiers: ["Command"], key: nil, flags: [], down: []),
                 "the modifiers are still required")
    var injectedKeys: Set<UInt16> = [k]
    precondition(portalReturnAllowed(modifiers: ["Command"], key: k, flags: [.maskCommand],
                                     down: [], injectedDown: injectedKeys),
                 "Command-K held on the driving keyboard may return")
    injectedKeys.remove(k)
    precondition(!portalReturnAllowed(modifiers: ["Command"], key: k, flags: [.maskCommand],
                                      down: [], injectedDown: injectedKeys),
                 "releasing K on the driving keyboard closes the return gate")
    print("portal return key: ok")
  }
}
