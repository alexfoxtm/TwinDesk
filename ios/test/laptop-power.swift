// TwinDesk — GPL-3.0, see LICENSE.
// Run from the repository root on macOS. It compiles the production low-laptop-battery decisions
// and owner with a synthetic Core, Link and Store, and a fake notification sink: no device, no
// real notification and no network.
// work=$(mktemp -d "$HOME/orca/tmp/twindesk-laptop-power.XXXXXX")
// xcrun swiftc -o "$work/laptop-power" ios/TwinDesk/Core/Proto.swift ios/TwinDesk/Core/LaptopPower.swift ios/test/laptop-power.swift && "$work/laptop-power"
import Foundation

@main
struct LaptopPowerTests {
    static let now: Int64 = 1_797_109_200_000
    static let mac = Computer(id: "mac-1", name: "MacBook", os: "mac", fp: String(repeating: "ab", count: 32), token: "token-1")

    final class Harness {
        let store = Store.shared
        let core = Core()
        let power: LaptopPower
        let sink = Notifier.shared
        var route = Link.FileRoute(session: UUID(), transport: UUID())

        init() {
            store.values = [:]
            store.saved = [:]
            sink.allow = true
            sink.alerts = []
            sink.cancels = 0
            core.link.route = route
            core.link.host = LaptopPowerTests.mac
            store.saved[LaptopPowerTests.mac.id] = LaptopPowerTests.mac
            power = LaptopPower(core)
            power.now = { LaptopPowerTests.now }
        }

        func advertise(_ p: LaptopPower? = nil, _ at: Link.FileRoute? = nil) {
            let r = at ?? route
            core.link.route = r
            _ = (p ?? power).onMessage("laptop.power", ["t": "ping", "laptopPowerV": 1, "_filesRoute": r])
        }

        func enable() { power.setEnabled(true) }

        func epoch(_ p: LaptopPower? = nil, _ at: Link.FileRoute? = nil) -> String? {
            (p ?? power).pongWatch(at ?? route)?["epoch"] as? String
        }

        func sample(_ p: LaptopPower? = nil, level: Int, seq: Int64, source: String = "battery",
                    charging: Bool? = nil, discharging: Bool? = nil, epoch: String? = nil,
                    atMs: Int64? = nil, v: Any = 1, overrides: JSON = [:], drop: [String] = [], on: Link.FileRoute? = nil) {
            let r = on ?? route
            var m: JSON = [
                "v": v, "epoch": epoch ?? self.epoch(p, r) ?? "", "seq": seq, "atMs": atMs ?? LaptopPowerTests.now,
                "level": level, "source": source,
                "charging": charging ?? (source == "ac"),
                "discharging": discharging ?? (source == "battery"),
            ]
            for (k, value) in overrides { m[k] = value }
            for k in drop { m.removeValue(forKey: k) }
            _ = (p ?? power).onMessage("laptop.power", ["t": "ping", "laptopPowerV": 1, "laptopPower": m, "_filesRoute": r])
        }

        // A new app process with the same saved Mac and route state.
        var relaunched: Core?
        func relaunch() -> LaptopPower {
            let core = Core()
            core.link.route = route
            core.link.host = LaptopPowerTests.mac
            relaunched = core
            let p = LaptopPower(core)
            p.now = { LaptopPowerTests.now }
            return p
        }

        func resetSink() { sink.alerts = []; sink.cancels = 0; sink.allow = true }
    }

    static func main() {
        var failures = 0
        func check(_ condition: Bool, _ message: String) {
            guard !condition else { return }
            failures += 1
            FileHandle.standardError.write(Data("FAIL: \(message)\n".utf8))
        }

        // ---- the shared positive vector: exactly two alerts ----
        do {
            let h = Harness()
            h.advertise()
            h.enable()
            check(h.epoch() != nil, "a supported, authorized, opted-in Mac gets a watch")
            let e = h.epoch()!
            check(e.count == 36 && e == e.lowercased() && UUID(uuidString: e) != nil, "the epoch is a canonical lowercase UUID")
            check(h.power.pongWatch(h.route)?["on"] as? Bool == true, "the watch says on")
            check(h.power.pongWatch(h.route)?["v"] as? Int == 1, "the watch says v 1")
            h.sample(level: 21, seq: 1)
            h.sample(level: 20, seq: 2)
            check(h.sink.alerts.count == 1, "20% on battery alerts once")
            h.sample(level: 19, seq: 3)
            check(h.sink.alerts.count == 1, "a lower reading in the same discharge does not repeat")

            // Reconnect at 18%: a new route and epoch, the latch kept.
            h.route = Link.FileRoute(session: UUID(), transport: UUID())
            h.advertise()
            check(h.epoch() != e, "a new route makes a new epoch")
            h.sample(level: 18, seq: 1)
            check(h.sink.alerts.count == 1, "reconnecting low does not repeat the alert")
            check(h.power.pongWatch(h.route) != nil, "the new route holds the watch")

            h.sample(level: 20, seq: 2, source: "ac")
            h.sample(level: 24, seq: 3, source: "ac")
            check(h.sink.alerts.count == 1, "a charger reading does not alert")
            check(h.sink.cancels >= 1, "a charger reading retires the shown alert")
            h.sample(level: 25, seq: 4, source: "ac")
            h.sample(level: 20, seq: 5)
            check(h.sink.alerts.count == 2, "25% on the charger rearms, so the next 20% alerts once more")
        }

        // ---- the latch survives a relaunch ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sample(level: 20, seq: 1)
            check(h.sink.alerts.count == 1, "one alert before the relaunch")
            let p = h.relaunch()
            h.advertise(p)
            h.sample(p, level: 19, seq: 2)
            check(h.sink.alerts.count == 1, "a new process keeps the fired bit")
        }

        // ---- an invalid reading never alerts and never rearms ----
        let invalid: [(String, (Harness) -> Void)] = [
            ("v as a Boolean", { $0.sample(level: 20, seq: 1, v: true) }),
            ("v 2", { $0.sample(level: 20, seq: 1, v: 2) }),
            ("a malformed epoch", { $0.sample(level: 20, seq: 1, epoch: "not-a-uuid") }),
            ("a fractional seq", { $0.sample(level: 20, seq: 1, overrides: ["seq": 1.5]) }),
            ("seq 0", { $0.sample(level: 20, seq: 0) }),
            ("a Boolean seq", { $0.sample(level: 20, seq: 1, overrides: ["seq": true]) }),
            ("a stale reading", { $0.sample(level: 20, seq: 1, atMs: now - 75_001) }),
            ("a future reading", { $0.sample(level: 20, seq: 1, atMs: now + 60_000) }),
            ("level 101", { $0.sample(level: 101, seq: 1) }),
            ("level -1", { $0.sample(level: -1, seq: 1) }),
            ("a Boolean level", { $0.sample(level: 20, seq: 1, overrides: ["level": true]) }),
            ("a string level", { $0.sample(level: 20, seq: 1, overrides: ["level": "20"]) }),
            ("an unknown source", { $0.sample(level: 20, seq: 1, source: "usb") }),
            ("charging while discharging", { $0.sample(level: 20, seq: 1, charging: true, discharging: true) }),
            ("battery that is not discharging", { $0.sample(level: 20, seq: 1, discharging: false) }),
            ("ac that is discharging", { $0.sample(level: 20, seq: 1, source: "ac", charging: false, discharging: true) }),
            ("a missing level", { $0.sample(level: 20, seq: 1, drop: ["level"]) }),
        ]
        for (name, send) in invalid {
            let h = Harness()
            h.advertise(); h.enable()
            send(h)
            check(h.sink.alerts.isEmpty, "\(name) does not alert")
        }

        // An invalid 25% does not rearm: the next 20% stays quiet. A valid one does.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sample(level: 20, seq: 1)
            h.sample(level: 25, seq: 2, source: "ac", atMs: now - 75_001)
            h.sample(level: 20, seq: 3)
            check(h.sink.alerts.count == 1, "a stale 25% does not rearm")
            h.sample(level: 25, seq: 4, source: "ac")
            h.sample(level: 20, seq: 5)
            check(h.sink.alerts.count == 2, "a fresh 25% rearms")
        }

        // ---- a superseded reading changes nothing ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sample(level: 19, seq: 5)
            check(h.sink.alerts.count == 1, "the first low reading alerts")
            h.sample(level: 20, seq: 4)
            check(h.sink.alerts.count == 1, "a lower sequence is superseded")
        }

        // ---- owner replacement: the old epoch is retired ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            let oldEpoch = h.epoch()!
            h.sample(level: 20, seq: 1)
            check(h.sink.alerts.count == 1, "the old owner alerted")
            h.route = Link.FileRoute(session: UUID(), transport: UUID())
            h.advertise()
            h.sample(level: 20, seq: 9, epoch: oldEpoch)
            check(h.sink.alerts.count == 1, "a sample for the replaced epoch is refused")
            h.sample(level: 25, seq: 2, source: "ac")
            h.sample(level: 20, seq: 3)
            check(h.sink.alerts.count == 2, "the new owner rearms and alerts")
        }

        // A move without a new welcome retires the pong at once.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            check(h.epoch() != nil, "a watch before the move")
            let moved = Link.FileRoute(session: h.route.session, transport: UUID())
            h.core.link.route = moved
            check(h.power.pongWatch(moved) == nil, "the moved transport's pong carries no watch")
            h.sample(level: 20, seq: 1, on: h.route)
            check(h.sink.alerts.isEmpty, "a sample on the replaced transport is refused")
        }

        // ---- a denied post does not alert and does not latch ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.allow = false
            h.sample(level: 20, seq: 1)
            check(h.sink.alerts.isEmpty, "the OS refusal posts nothing")
            h.sink.allow = true
            h.sample(level: 19, seq: 2)
            check(h.sink.alerts.count == 1, "a later allowed reading still alerts")
        }

        // ---- consent withdraws the watch ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            check(h.epoch() != nil, "the watch is on")
            h.power.setEnabled(false)
            check(h.power.pongWatch(h.route) == nil, "turning it off withdraws the watch")
            Modules.on = false
            h.power.setEnabled(true)
            check(h.power.pongWatch(h.route) == nil, "the Notifications module off keeps the watch withdrawn")
            Modules.on = true
            h.power.refresh()
            check(h.power.pongWatch(h.route) != nil, "the module back on restores the saved choice")
        }

        // ---- the pure decisions ----
        do {
            let low = LaptopPowerSample(epoch: "e", seq: 1, atMs: now, level: 20, source: "battery", charging: false, discharging: true)
            check(LaptopPowerRules.decide(low, fired: false) == .alert, "a fresh low reading alerts")
            check(LaptopPowerRules.decide(low, fired: true) == .none, "the latch suppresses a second alert")
            let high = LaptopPowerSample(epoch: "e", seq: 2, atMs: now, level: 25, source: "ac", charging: true, discharging: false)
            check(LaptopPowerRules.decide(high, fired: true) == .rearm, "25% rearms even on the charger")
            let charger = LaptopPowerSample(epoch: "e", seq: 3, atMs: now, level: 19, source: "ac", charging: true, discharging: false)
            check(LaptopPowerRules.decide(charger, fired: true) == .clear, "a charger reading below 25% only retires the alert")
        }

        if failures > 0 { exit(1) }
        print("PASS: laptop battery watch, strict reading, one alert per discharge, rearm, owner replacement and consent")
    }
}

// ---- the app boundaries, synthesized ----

struct Computer {
    let id: String
    var name: String
    let os: String
    let fp: String
    let token: String
}

final class Link {
    struct FileRoute: Equatable { let session: UUID; let transport: UUID }
    var route: FileRoute?
    var host: Computer?
    var laptopWatch: (FileRoute?) -> JSON? = { _ in nil }
    func fileRoute() -> FileRoute? { route }
    func fileRouteCurrent(_ captured: FileRoute) -> Bool { route == captured }
}

final class Store {
    static let shared = Store()
    var values: [String: String] = [:]
    var saved: [String: Computer] = [:]
    func host(_ id: String) -> Computer? { saved[id] }
    func string(_ key: String, _ fallback: String) -> String { values[key] ?? fallback }
    func setString(_ key: String, _ value: String) { values[key] = value }
}

enum Page { case notifications }

enum Modules {
    static var on = true
    static func isOn(_ page: Page, _ store: Store) -> Bool { on }
}

final class Core {
    let store = Store.shared
    let link = Link()
    var connected: Bool { link.route != nil }
    func changed() {}
}

class Feature {
    unowned let core: Core
    init(_ core: Core) { self.core = core }
    func onWelcome(_ host: Computer, _ message: JSON) {}
    func onClosed() {}
    func onMessage(_ type: String, _ message: JSON) -> Bool { false }
}

final class Notifier: LaptopPowerAlerting {
    static let shared = Notifier()
    var allow = true
    var alerts: [(computer: String, level: Int)] = []
    var cancels = 0
    func laptopPowerAllowed(_ done: @escaping (Bool) -> Void) { done(allow) }
    func laptopPower(computer: String, level: Int) { alerts.append((computer, level)) }
    func cancelLaptopPower() { cancels += 1 }
}

func tr(_ text: String, _ vars: [String: Any] = [:]) -> String { text }
