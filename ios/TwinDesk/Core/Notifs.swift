// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer's notifications, shown here (notif, notif.policy). The other way can't be done by an
// app on iOS: no app may read another app's notifications. (The computers could get them over
// Bluetooth from iOS itself, ANCS, which needs no app: a separate piece of work on their side.)
// And the phone's own details for the computer's tile (phone.info).
import Foundation
import CoreFoundation
import UIKit

final class Notifs: Feature {
    struct Item: Identifiable { let id = UUID(); let app: String; let title: String; let body: String; let at = Date() }
    private(set) var shown = 0
    private(set) var recent: [Item] = [] // this session's, newest first (the Overview's card)

    func sendPolicy() {
        core.send(msg(Proto.T.notifPolicy, ["accept": core.sync.get("notifs", "in")]))
    }

    override func onWelcome(_ host: Computer, _ m: JSON) {
        if host.id != lastHost { recent = []; lastHost = host.id } // another computer's aren't its
        sendPolicy()
    }
    private var lastHost: String?

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == Proto.T.notif else { return t == Proto.T.notifPolicy }
        guard core.sync.get("notifs", "in") else { return true }
        let name = m.str("appName", max: 80)
        let app = name.isEmpty ? m.str("app", max: 80) : name
        let id = m.str("id", max: 200), title = m.str("title", max: 300)
        let subtitle = m.str("subtitle", max: 200), text = m.str("body", max: 1000)
        let body: String
        if subtitle.isEmpty { body = text }
        else if text.isEmpty { body = subtitle }
        else { body = subtitle + "\n" + text }
        Notifier.shared.fromComputer(id: id, app: app, title: title, body: body,
                                     computer: core.link.host?.name ?? "Computer")
        shown += 1
        recent.insert(Item(app: app, title: title, body: body), at: 0)
        let postedMillis: Double? = (m["at"] as? NSNumber).flatMap {
            CFGetTypeID($0) == CFBooleanGetTypeID() ? nil : $0.doubleValue
        }
        core.history.addNotif(id: id, app: app, title: title, body: body, postedMillis: postedMillis)
        if recent.count > 20 { recent.removeLast(recent.count - 20) }
        core.changed()
        return true
    }
}

final class PhoneInfo: Feature {
    private var observers: [NSObjectProtocol] = []
    private var geometryObserver: NSKeyValueObservation?
    private var lastScreen: (w: Int, h: Int)?

    // The window in points, then the scene's own screen. Neither: nothing to report.
    static func screen() -> (w: Int, h: Int)? {
        let measured = Orientation.size
        let size = measured != .zero ? measured : (Orientation.scene?.screen.bounds.size ?? .zero)
        guard size.width > 0, size.height > 0 else { return nil }
        return (Int(size.width.rounded()), Int(size.height.rounded()))
    }

    private func sendIfTurned() {
        let b = PhoneInfo.screen()
        if let l = lastScreen, let b, l.w == b.w, l.h == b.h { return }
        send()
    }

    override func onWelcome(_ host: Computer, _ m: JSON) {
        UIDevice.current.isBatteryMonitoringEnabled = true
        send()
        if observers.isEmpty {
            let nc = NotificationCenter.default
            for n in [UIDevice.batteryLevelDidChangeNotification, UIDevice.batteryStateDidChangeNotification] {
                observers.append(nc.addObserver(forName: n, object: nil, queue: .main) { [weak self] _ in self?.send() })
            }
            // Turned or folded: the computers' monitor map shows it the new way round (#375). The
            // window's geometry is key-value observable (iOS 16+) and changes after the bounds do,
            // so nothing is timed. A scene that changes on a fold is observed again when it activates.
            observeGeometry()
            observers.append(nc.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: .main) { [weak self] _ in
                self?.observeGeometry()
            })
        }
    }

    private func observeGeometry() {
        geometryObserver = Orientation.scene?.observe(\.effectiveGeometry, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async { self?.sendIfTurned() }
        }
    }

    func send() {
        guard core.connected else { return }
        let d = UIDevice.current
        let level = d.batteryLevel
        var m = msg(Proto.T.phoneInfo, [
            "model": core.store.modelName, "maker": "Apple", "release": d.systemVersion, "sdk": 0,
            "colors": ["#0a84ff", "#5e5ce6"], "app": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
            "platform": d.userInterfaceIdiom == .pad ? "ipados" : "ios",
            "caps": Modules.isOn(.camera, core.store) && core.link.supportsCapture ? Capture.capabilities : [String](), // cam.capture is answered (Capture.swift)
        ])
        if level >= 0 { m["battery"] = Int(level * 100) }
        // The screen in points, the way round it is now (dpi 160: the computers read points as Android's dp).
        // No window to measure: leave the display out rather than report a made-up size.
        let b = PhoneInfo.screen()
        lastScreen = b
        if let b { m["display"] = ["w": b.w, "h": b.h, "rot": b.w > b.h ? 1 : 0, "dpi": 160] }
        m["charging"] = d.batteryState == .charging || d.batteryState == .full
        core.send(m)
    }
}

// Terminal task alerts (the computer's Local API › twindesk-notify, shared/task-alerts.js): the
// computer tells this iPhone when a command it watches ends. On per computer (the computer's id and
// certificate, so a computer paired again asks again), off by default. Only a label and the result
// come; at most 8 a minute, each id once.
final class TaskAlerts: Feature {
    private var seen: [String] = []
    private var recent: [TimeInterval] = []

    static func preferenceKey(_ id: String) -> String { "taskAlerts.\(id)" }

    func enabled(_ host: Computer?) -> Bool {
        guard let h = host, Modules.isOn(.notifications, core.store), paired(h) else { return false }
        return core.store.string(Self.preferenceKey(h.id), "") == h.fp
    }

    private func paired(_ h: Computer) -> Bool {
        guard ["mac", "win", "linux"].contains(h.os), let saved = core.store.host(h.id) else { return false }
        return !h.fp.isEmpty && saved.fp == h.fp && saved.token == h.token && saved.os == h.os
    }

    func setEnabled(_ on: Bool) {
        guard let h = core.link.host, core.connected, paired(h) else { return }
        core.store.setString(Self.preferenceKey(h.id), on ? h.fp : "")
        sendPolicy()
        core.changed()
    }

    func forget(_ id: String) {
        core.store.setString(Self.preferenceKey(id), "")
        if core.link.host?.id == id { sendPolicy() }
    }

    func sendPolicy() {
        guard let route = core.link.fileRoute(), let h = core.link.host else { return }
        core.link.sendFile(msg(Proto.T.taskAlertPolicy, ["on": enabled(h)]), route: route)
    }

    override func onWelcome(_ host: Computer, _ m: JSON) { seen = []; recent = []; sendPolicy() }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == Proto.T.taskAlert else { return t == Proto.T.taskAlertPolicy }
        guard let route = m["_filesRoute"] as? Link.FileRoute, core.link.fileRouteCurrent(route),
              enabled(core.link.host), let id = m["id"] as? String, Proto.isHex(id, min: 32, max: 32),
              let title = m["title"] as? String, title.utf16.count <= 80,
              !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              title.range(of: "[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]", options: .regularExpression) == nil,
              let value = m["ok"] as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID(),
              !seen.contains(id) else { return true }
        seen.append(id)
        if seen.count > 64 { seen.removeFirst() }
        let now = ProcessInfo.processInfo.systemUptime
        recent.removeAll { now - $0 >= 60 }
        guard recent.count < 8 else { return true }
        recent.append(now)
        let ok = value.boolValue
        Notifier.shared.fromComputer(id: "task." + id, app: tr("Task alerts"), title: title,
                                     body: ok ? tr("Finished") : tr("Failed"), computer: core.link.host?.name ?? "Computer")
        return true
    }
}
