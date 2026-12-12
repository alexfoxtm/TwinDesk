// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The transport a connected session is on, named once for every status line (Overview's Hero,
// the sidebar's device row on iPhone and iPad, and the viewer's connection indicator).
import Foundation

enum Transport: Equatable {
    case tailnet, usb, bluetooth, ethernet, wifi

    // The embedded Tailscale route first: it rides the owner's tailnet over whatever interface is
    // up, and a stale loopback address from an earlier USB session must not rename it. Then the
    // ordinary routes in the order a session prefers them. `usb` already excludes Bluetooth
    // (Link.wired is loopback and not the Bluetooth pipe).
    static func of(tailnet: Bool, usb: Bool, bluetooth: Bool, ethernet: Bool) -> Transport {
        if tailnet { return .tailnet }
        if usb { return .usb }
        if bluetooth { return .bluetooth }
        if ethernet { return .ethernet }
        return .wifi
    }

    // "USB" and "Wi-Fi" stay as they are in every language, as before; the rest are translated.
    var label: String {
        switch self {
        case .tailnet: return tr("Tailscale")
        case .usb: return "USB"
        case .bluetooth: return tr("Bluetooth")
        case .ethernet: return tr("Ethernet")
        case .wifi: return "Wi-Fi"
        }
    }
}
