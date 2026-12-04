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
                    AuroraDeviceLabel(symbol: osSymbol(computer.os), name: computer.name,
                                      status: computer.connected ? tr("Connected") : computer.online ? tr("Online") : tr("Offline"),
                                      active: computer.connected, waiting: false)
                        .padding(12)
                        .auroraPanel(selected: computer.connected)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

struct AuroraDeviceLabel: View {
    let symbol: String
    let name: String
    let status: String
    let active: Bool
    var waiting = false

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol)
                .font(.system(size: 20, weight: .medium))
                .foregroundStyle(TDColor.text)
                .frame(width: 38, height: 38)
                .background(TDColor.accent.opacity(active ? 0.18 : 0.08),
                            in: RoundedRectangle(cornerRadius: 10))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(name).font(.headline).foregroundStyle(TDColor.text)
                Text(status).font(.caption).monospacedDigit().foregroundStyle(TDColor.muted)
            }
            Spacer(minLength: 4)
            Circle()
                .fill(active ? TDColor.good : waiting ? TDColor.warn : TDColor.muted)
                .frame(width: 7, height: 7)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
    }
}
