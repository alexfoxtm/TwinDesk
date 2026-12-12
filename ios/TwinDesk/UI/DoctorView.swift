// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Connection › Connection Doctor: the paired computer, how this device reaches it, one explicit
// round-trip Check, the last connection event and what the session is doing. The Check itself is
// Link's (Doctor.swift, docs/protocol.md "Connection Doctor"); this draws it.
import SwiftUI

struct ConnectionDoctorCard: View {
    @EnvironmentObject var core: Core
    @Environment(\.scenePhase) private var scenePhase
    @State private var expanded = false

    var body: some View {
        DenseCard(title: tr("Connection Doctor")) {
            Button(expanded ? tr("Hide") : tr("Show")) { expanded.toggle() }
                .buttonStyle(.borderless).font(.subheadline)
        } content: {
            if expanded { ConnectionDoctorDetails(core: core, check: core.link.roundTripCheck) }
        }
        // A waiting Check belongs to the open card and the active app: leaving either drops it.
        .onChange(of: expanded) { open in if !open { core.link.dismissRoundTripCheck() } }
        .onChange(of: scenePhase) { phase in if phase != .active { core.link.dismissRoundTripCheck() } }
        .onDisappear { core.link.dismissRoundTripCheck() }
    }
}

private struct ConnectionDoctorDetails: View {
    // Observed, not just held: while the card is open, a Core-only change (status, host, saved
    // pairs, files, input) must redraw its rows.
    @ObservedObject var core: Core
    @ObservedObject var check: RoundTripCheck
    @Environment(\.dynamicTypeSize) private var typeSize

    // The pair being diagnosed: the current one, or the only paired computer. A host that was
    // just forgotten has no saved match, so the card cannot still call it paired.
    private var selected: Computer? {
        guard core.pair == nil else { return nil }
        if let h = core.host { return core.hosts.first { $0.id == h.id && $0.fp == h.fp } }
        return core.hosts.count == 1 ? core.hosts.first : nil
    }

    private var status: String {
        if core.pair != nil { return tr("Pairing…") }
        if core.connected { return tr("Connected") }
        if core.state == "connecting" { return tr("Connecting…") }
        if core.state == "failed" { return tr("Connection failed") }
        return tr("Not connected")
    }

    // The one transport rule every status line uses (Transport.swift). Tailscale is decided
    // first, so LAN interface detection can never rename an embedded session.
    private var transport: String {
        Transport.of(tailnet: core.link.viaTailnet, usb: core.link.wired,
                     bluetooth: core.link.viaBle,
                     ethernet: Discovery.ethernet(peer: core.link.address)).label
    }

    private var closeEvent: DoctorCloseEvent? {
        guard let selected, let e = core.lastDoctorEvent,
              e.hostId == selected.id, e.fingerprint == selected.fp else { return nil }
        return e
    }

    private var roundTrip: String {
        let v = check.view
        switch v.phase {
        case .waiting: return tr("Checking…")
        case .measured: return v.ms.map { "\($0) ms" } ?? tr("No reply measured yet")
        case .failed:
            return v.failure == .send ? tr("Couldn’t send")
                : tr("No reply within {seconds} seconds", ["seconds": Int(roundTripCheckLimitMs / 1000)])
        case .idle: return core.rttMs.map { "\($0) ms" } ?? tr("No reply measured yet")
        }
    }

    private var streamText: String {
        if !core.connected { return tr("Not connected") }
        if core.screen.viewing { return tr("Watching the computer’s screen") }
        if core.mirror.sharing { return tr("Sharing this screen") }
        return tr("No stream on this connection")
    }

    private var inputText: String {
        if !core.connected { return tr("Not connected") }
        // Only a current viewer's grant counts; the fresh-session default is not "On".
        guard let grant = core.screen.inputGrant else { return tr("Off") }
        return grant ? tr("On") : tr("Off")
    }

    private var filesText: String {
        if !core.connected { return tr("Not connected") }
        switch (core.files.receiving, core.files.sending) {
        case (true, true): return tr("Transferring files")
        case (true, false): return tr("Receiving files")
        case (false, true): return tr("Sending files")
        case (false, false): return tr("Ready")
        }
    }

    private var clipboardText: String {
        if !core.connected { return tr("Not connected") }
        let receiving = core.sync.get("clipboard", "in")
        let sending = core.sync.get("clipboard", "out")
        if receiving && sending { return tr("Both ways") }
        if receiving { return tr("Receiving") }
        if sending { return tr("Sending") }
        return tr("Off")
    }

    private var notifsText: String {
        if !core.connected { return tr("Not connected") }
        return core.sync.get("notifs", "in") ? tr("Receiving") : tr("Off")
    }

    private func reasonText(_ r: DoctorCloseReason) -> String {
        switch r {
        case .local: return tr("Disconnected here")
        case .interrupted: return tr("Connection interrupted")
        case .asleep: return tr("Computer asleep")
        case .replaced: return tr("Another device took over")
        case .released: return tr("Computer ended the connection")
        case .badPairing: return tr("Pairing no longer accepted")
        case .identity: return tr("Identity could not be verified")
        case .version: return tr("Different app version")
        case .paused: return tr("Reconnect paused")
        }
    }

    var body: some View {
        // The route the button is shown for: a tap after a handoff or reconnect starts nothing.
        let route = core.connected ? core.doctorRoute : nil
        let event = closeEvent
        DenseRow(symbol: "desktopcomputer", title: tr("Pairing"),
                 hint: selected.map { tr("Paired · {name}", ["name": $0.name]) } ?? tr("No computer selected"),
                 divider: false, wrapsText: true) { EmptyView() }
        DenseRow(symbol: "link", title: tr("Connection"), hint: status) { EmptyView() }
        if core.connected {
            DenseRow(symbol: "arrow.triangle.branch", title: tr("Transport"), hint: transport) { EmptyView() }
            // A 320 pt phone at a large text size: the title and the timeout description wrap, and
            // the button moves under them rather than truncating "Round-trip time".
            DenseRow(symbol: "timer", title: tr("Round-trip time"), hint: roundTrip,
                     wrapsText: true, stacked: typeSize >= .xxLarge) {
                if check.view.phase == .waiting { ProgressView().controlSize(.small) }
                else if route != nil && core.link.host?.os != "ios" {
                    Button(tr("Check now")) { core.link.checkRoundTrip(route) }.secondaryButton()
                }
            }
        }
        if let event {
            DenseRow(symbol: "clock.arrow.circlepath", title: tr("Last connection event"),
                     hint: reasonText(event.reason) + " · " + event.at.formatted(date: .abbreviated, time: .shortened),
                     wrapsText: true) { EmptyView() }
        } else if selected != nil {
            DenseRow(symbol: "clock.arrow.circlepath", title: tr("Last connection event"),
                     hint: tr("No connection event recorded"), wrapsText: true) { EmptyView() }
        }
        DenseRow(symbol: "display", title: tr("Stream"), hint: streamText, wrapsText: true) { EmptyView() }
        DenseRow(symbol: "hand.point.up.left", title: tr("Input"), hint: inputText) { EmptyView() }
        DenseRow(symbol: "folder", title: tr("Files"), hint: filesText) { EmptyView() }
        DenseRow(symbol: "doc.on.clipboard", title: tr("Clipboard"), hint: clipboardText) { EmptyView() }
        DenseRow(symbol: "bell", title: tr("Notifications"), hint: notifsText) { EmptyView() }
    }
}
