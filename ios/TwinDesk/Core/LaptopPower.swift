// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Low laptop battery (docs: the shared battery contract): a Mac running low says so on the
// ordinary numeric heartbeat, and this iPhone decides locally whether to alert. Per saved Mac and
// off by default; at most one alert for each discharge, rearmed only by a fresh reading at 25% or
// more. A phone that is not connected, not paired or not allowed has nothing to decide: this adds
// no wake-up, background mode or extra ping.
import Foundation
import UserNotifications

// One strict reading of the Mac's laptopPower fields.
struct LaptopPowerSample: Equatable {
    let epoch: String
    let seq: Int64
    let atMs: Int64
    let level: Int
    let source: String
    let charging: Bool
    let discharging: Bool
}

enum LaptopPowerRules {
    static let staleMs: Int64 = 75_000
    static let alertLevel = 20
    static let rearmLevel = 25
    static let maxSafe: Int64 = 9_007_199_254_740_991

    // JSON numbers all arrive as NSNumber: a Boolean or a fraction is not a whole number here.
    static func whole(_ value: Any?, _ range: ClosedRange<Int64>) -> Int64? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        guard d.isFinite, d == d.rounded(), d >= Double(range.lowerBound), d <= Double(range.upperBound) else { return nil }
        return Int64(d)
    }

    static func flag(_ value: Any?) -> Bool? {
        guard let n = value as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return nil }
        return n.boolValue
    }

    // A canonical UUID string, either case: the Mac echoes the literal it was sent.
    static func epoch(_ value: Any?) -> String? {
        guard let s = value as? String, s.count == 36 else { return nil }
        for (i, c) in Array(s.utf8).enumerated() {
            if [8, 13, 18, 23].contains(i) {
                guard c == UInt8(ascii: "-") else { return nil }
            } else {
                guard (48...57).contains(c) || (65...70).contains(c) || (97...102).contains(c) else { return nil }
            }
        }
        return s
    }

    // Strict fields, a state that matches the source, and a reading neither from the future nor
    // older than 75 s. Clock skew between the Mac and this iPhone can suppress a real one.
    static func sample(_ m: JSON, nowMs: Int64) -> LaptopPowerSample? {
        guard whole(m["v"], 1...1) == 1, let epoch = epoch(m["epoch"]),
              let seq = whole(m["seq"], 1...maxSafe), let atMs = whole(m["atMs"], 0...maxSafe),
              let level = whole(m["level"], 0...100),
              let source = m["source"] as? String, source == "battery" || source == "ac",
              let charging = flag(m["charging"]), let discharging = flag(m["discharging"]),
              atMs <= nowMs, nowMs - atMs <= staleMs else { return nil }
        if source == "battery" { guard !charging, discharging else { return nil } }
        else { guard !discharging else { return nil } }
        return LaptopPowerSample(epoch: epoch, seq: seq, atMs: atMs, level: Int(level), source: source,
                                 charging: charging, discharging: discharging)
    }

    enum Decision: Equatable { case none, alert, rearm, clear }

    // One alert for each discharge: a low reading alerts only while the latch is clear; 25% or
    // more rearms it, on a charger too; a charger reading below that only retires the alert.
    static func decide(_ s: LaptopPowerSample, fired: Bool) -> Decision {
        if s.level >= rearmLevel { return .rearm }
        if s.source == "ac" { return .clear }
        if s.level <= alertLevel { return fired ? .none : .alert }
        return .none
    }
}

// What posts the alert. Notifier does in the app; a fixture supplies its own.
protocol LaptopPowerAlerting: AnyObject {
    // Answers on the main queue.
    func laptopPowerAllowed(_ done: @escaping (Bool) -> Void)
    func laptopPower(computer: String, level: Int)
    func cancelLaptopPower()
}

final class LaptopPower: Feature {
    static func preferenceKey(_ id: String) -> String { "laptopPower.\(id)" }
    static func firedKey(_ id: String) -> String { "laptopPower.fired.\(id)" }
    static func clear(_ id: String) {
        Store.shared.setString(preferenceKey(id), "")
        Store.shared.setString(firedKey(id), "")
    }

    weak var alerts: LaptopPowerAlerting? = Notifier.shared
    // The reading's clock, in Unix ms (a fixture sets its own).
    var now: () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }
    private(set) var osAllowed = false
    private(set) var permissionChecked = false

    // The watch is decided on main but read on the link's queue for the immediate pong.
    private let watchLock = NSLock()
    private var watch: (json: JSON, epoch: String, route: Link.FileRoute)?
    private var supportRoute: Link.FileRoute?
    private var lastSeq: Int64 = 0
    private var generation = 0
    private var pending = false
    private var checking = false

    override init(_ core: Core) {
        super.init(core)
        core.link.laptopWatch = { [weak self] route in self?.pongWatch(route) }
    }

    // ---- consent ----

    func enabled(_ host: Computer?) -> Bool {
        guard let h = host, h.os == "mac", Modules.isOn(.notifications, core.store), paired(h) else { return false }
        return core.store.string(Self.preferenceKey(h.id), "") == h.fp
    }

    private func paired(_ h: Computer) -> Bool {
        guard h.os == "mac", let saved = core.store.host(h.id) else { return false }
        return !h.fp.isEmpty && saved.fp == h.fp && saved.token == h.token && saved.os == h.os
    }

    // The Mac advertised the laptop fields on this route.
    var supported: Bool { supportRoute != nil && supportRoute == core.link.fileRoute() }

    func canOffer(_ host: Computer?) -> Bool {
        guard let h = host else { return false }
        return paired(h) && (supported || enabled(h))
    }

    func setEnabled(_ on: Bool) {
        guard let h = core.link.host, core.connected, paired(h) else { return }
        core.store.setString(Self.preferenceKey(h.id), on ? h.fp : "")
        reconcile()
        if !on { alerts?.cancelLaptopPower() }
        refreshAuthorization()
        core.changed()
    }

    // Settings or the Notifications page changed: follow the module, consent and OS permission.
    func refresh() {
        reconcile()
        if !enabled(core.link.host) { alerts?.cancelLaptopPower() }
        refreshAuthorization()
    }

    func forget(_ id: String) {
        Self.clear(id)
        if core.link.host?.id == id { reconcile(); alerts?.cancelLaptopPower() }
    }

    // ---- the session ----

    override func onWelcome(_ host: Computer, _ m: JSON) {
        retire()
        refreshAuthorization()
    }

    override func onClosed() {
        retire()
        alerts?.cancelLaptopPower()
    }

    private func retire() {
        generation += 1
        pending = false
        supportRoute = nil
        lastSeq = 0
        watchLock.lock(); watch = nil; watchLock.unlock()
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == "laptop.power" else { return false }
        guard let route = m["_filesRoute"] as? Link.FileRoute, core.link.fileRouteCurrent(route) else { return true }
        if LaptopPowerRules.whole(m["laptopPowerV"], 1...1) == 1, supportRoute != route {
            // A new route after one already watched is a handoff: the old alert belonged there.
            let handoff = supportRoute != nil
            supportRoute = route
            reconcile()
            if handoff { alerts?.cancelLaptopPower() }
            refreshAuthorization()
            core.changed()
        }
        if let p = m.obj("laptopPower") { consider(p, route: route) }
        return true
    }

    private func consider(_ m: JSON, route: Link.FileRoute) {
        guard let host = core.link.host, paired(host), enabled(host),
              let s = LaptopPowerRules.sample(m, nowMs: now()) else { return }
        watchLock.lock()
        let current = watch
        watchLock.unlock()
        guard let w = current, w.route == route, w.epoch.lowercased() == s.epoch.lowercased(), s.seq > lastSeq else { return }
        lastSeq = s.seq
        switch LaptopPowerRules.decide(s, fired: isFired(host) || pending) {
        case .alert:
            generation += 1
            let gen = generation
            pending = true
            alerts?.laptopPowerAllowed { [weak self] ok in
                guard let self, self.generation == gen, self.core.link.fileRouteCurrent(route) else { return }
                let at = self.now()
                self.pending = false
                guard ok, self.enabled(host), at >= s.atMs, at - s.atMs <= LaptopPowerRules.staleMs else { return }
                self.alerts?.laptopPower(computer: host.name, level: s.level)
                self.setFired(host, true)
            }
        case .rearm:
            generation += 1
            pending = false
            setFired(host, false)
            alerts?.cancelLaptopPower()
        case .clear:
            generation += 1
            pending = false
            alerts?.cancelLaptopPower()
        case .none:
            break
        }
    }

    private func isFired(_ h: Computer) -> Bool { core.store.string(Self.firedKey(h.id), "") == h.fp }
    private func setFired(_ h: Computer, _ on: Bool) { core.store.setString(Self.firedKey(h.id), on ? h.fp : "") }

    // ---- the pong ----

    // What this phone answers with on the link's queue: the watch only for the route it was made on.
    func pongWatch(_ route: Link.FileRoute?) -> JSON? {
        watchLock.lock(); defer { watchLock.unlock() }
        guard let w = watch, let route, w.route == route else { return nil }
        return w.json
    }

    // Consent, the module, the route and the OS permission decide the watch; a route or consent
    // change makes a new epoch, so the Mac's samples for the old one are retired.
    private func reconcile() {
        let route = core.link.fileRoute()
        let on = core.connected && enabled(core.link.host) && supported && osAllowed
        watchLock.lock()
        let old = watch
        var next: (json: JSON, epoch: String, route: Link.FileRoute)?
        if on, let route {
            let epoch = old?.route == route ? old!.epoch : UUID().uuidString.lowercased()
            next = (json: ["v": 1, "on": true, "epoch": epoch], epoch: epoch, route: route)
        }
        watch = next
        watchLock.unlock()
        if old?.epoch != next?.epoch {
            generation += 1
            pending = false
            lastSeq = 0
        }
    }

    // Asked on welcome, consent changes, module changes and the app coming forward. The result is
    // cached so the pong can stay immediate.
    private func refreshAuthorization() {
        guard !checking else { return }
        checking = true
        alerts?.laptopPowerAllowed { [weak self] ok in
            guard let self else { return }
            self.checking = false
            self.permissionChecked = true
            guard self.osAllowed != ok else { return }
            self.osAllowed = ok
            self.reconcile()
            if !ok { self.alerts?.cancelLaptopPower() }
            self.core.changed()
        }
    }
}
