// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run: swiftc -o "$TMPDIR/portal-return-key" Sources/macshare-helper/PortalReturnChord.swift \
//   Sources/macshare-helper/KeyCodes.swift Sources/macshare-helper/PortalEdge.swift \
//   Sources/macshare-helper/CrossingModifier.swift test/portal-return-key.swift && "$TMPDIR/portal-return-key"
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
    precondition(portalReturnAllowed(modifiers: [], key: nil, flags: [], down: []),
                 "a portal with no chord needs no held key")
    print("portal return key: ok")
  }
}
