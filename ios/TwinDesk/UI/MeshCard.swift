// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Overview › Computers: every computer of the mesh, connected or not, and a laptop's battery (Core/MeshMgr.swift;
// android/…/MeshMgr.kt's MeshCard). Read only. Shown only when the mesh has more than one device.
import SwiftUI

struct MeshCard: View {
    @EnvironmentObject var core: Core

    private func state(_ d: MeshMgr.Dev) -> String {
        let s = d.me ? tr("Connected to this phone") : d.online ? tr("Connected") : tr("Not connected")
        return d.battery.map { s + ", " + batteryText($0, d.charging) } ?? s
    }

    var body: some View {
        let devs = core.mesh.devices
        if devs.count >= 2 {
            VStack(alignment: .leading, spacing: 12) {
                CardHeader(symbol: "desktopcomputer", color: TDColor.accent, title: tr("Computers"))
                ForEach(devs, id: \.id) { device in
                    AuroraDeviceLabel(symbol: osSymbol(device.os), name: device.name,
                                      status: state(device), active: device.me)
                        .padding(12)
                        .auroraPanel(selected: device.me)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
