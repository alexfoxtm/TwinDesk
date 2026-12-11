// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock for paired computers that advertise it.
import SwiftUI

struct UnlockView: View {
    @EnvironmentObject var core: Core

    var body: some View {
        let _ = core.tick
        let u = core.unlock
        PageScroll(title: tr("Unlock")) {
            VStack(spacing: 16) {
                VStack(alignment: .leading, spacing: 12) {
                    ToggleRow(title: tr("Biometric unlock"), detail: !u.supported ? tr("Set up Face ID or Touch ID on this phone first")
                              : u.on ? "" : tr("Off: computers can’t ask this phone to unlock them"),
                              on: Binding(get: { _ = core.tick; return core.unlock.on }, set: { core.unlock.on = $0 }))
                }
                .glassCard()
                UnlockCard()
            }
        }
    }
}
