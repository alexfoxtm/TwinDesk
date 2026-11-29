// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import SwiftUI

struct ComputersCard: View {
    @EnvironmentObject var core: Core

    var body: some View {
        let _ = core.tick
        if core.computers.visible {
            VStack(alignment: .leading, spacing: 12) {
                CardHeader(symbol: "desktopcomputer", color: TDColor.accent, title: tr("Computers"))
                ForEach(core.computers.devices) { computer in
                    HStack(spacing: 12) {
                        Image(systemName: osSymbol(computer.os)).frame(width: 24).foregroundStyle(.secondary)
                        Text(computer.name).font(.body)
                        Spacer(minLength: 8)
                        Text(computer.connected ? tr("Connected") : computer.online ? tr("Online") : tr("Offline"))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    .frame(minHeight: 36)
                    .accessibilityElement(children: .combine)
                }
            }
            .glassCard()
        }
    }
}
