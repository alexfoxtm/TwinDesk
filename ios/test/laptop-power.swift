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
    static let other = Computer(id: "mac-2", name: "Other Mac", os: "mac", fp: String(repeating: "cd", count: 32), token: "token-2")

    final class Harness {
        let store = Store.shared
        let core = Core()
        let power: LaptopPower
        let sink = Notifier.shared
        var route = Link.FileRoute(session: UUID(), transport: UUID())
        var clock = LaptopPowerTests.now

        init() {
            store.values = [:]
            store.saved = [:]
            sink.reset()
            core.link.route = route
            core.link.host = LaptopPowerTests.mac
            store.saved[LaptopPowerTests.mac.id] = LaptopPowerTests.mac
            power = LaptopPower(core)
            power.now = { [unowned self] in self.clock }
        }

        func advertise(_ p: LaptopPower? = nil, _ at: Link.FileRoute? = nil) {
            let r = at ?? route
            core.link.route = r
            _ = (p ?? power).onMessage("laptop.power", ["t": "ping", "laptopPowerV": 1, "_filesRoute": r])
        }

        func enable() { power.setEnabled(true, host: core.link.host, route: route); drain() }

        func epoch(_ p: LaptopPower? = nil, _ at: Link.FileRoute? = nil) -> String? {
            (p ?? power).pongWatch(at ?? route)?["epoch"] as? String
        }

        func sample(_ p: LaptopPower? = nil, level: Int, seq: Int64, source: String = "battery",
                    charging: Bool? = nil, discharging: Bool? = nil, epoch: String? = nil,
                    atMs: Int64? = nil, receivedAt: Int64? = nil, v: Any = 1, outer: Any? = 1,
                    overrides: JSON = [:], drop: [String] = [], on: Link.FileRoute? = nil) {
            let r = on ?? route
            var m: JSON = [
                "v": v, "epoch": epoch ?? self.epoch(p, r) ?? "", "seq": seq, "atMs": atMs ?? LaptopPowerTests.now,
                "level": level, "source": source,
                "charging": charging ?? (source == "ac"),
                "discharging": discharging ?? (source == "battery"),
            ]
            for (k, value) in overrides { m[k] = value }
            for k in drop { m.removeValue(forKey: k) }
            var ping: JSON = ["t": "ping", "laptopPower": m, "_filesRoute": r, "_receivedAtMs": receivedAt ?? LaptopPowerTests.now]
            if let o = outer { ping["laptopPowerV"] = o }
            _ = (p ?? power).onMessage("laptop.power", ping)
            if !sink.gate { drain() }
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

        func resetSink() { sink.reset() }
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
            // A marker-only numeric ping (no reading yet) is support enough to offer consent.
            h.advertise()
            check(h.power.canOffer(h.core.link.host), "a marker-only advertisement offers consent before a sample")
            check(h.power.pongWatch(h.route) == nil, "no watch before consent")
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
            h.core.link.route = h.route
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

        // ---- finding 6: a malformed envelope never alerts or rearms ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sample(level: 20, seq: 1, outer: nil)
            check(h.sink.alerts.isEmpty, "a nested reading with no outer laptopPowerV does not alert")
            h.sample(level: 25, seq: 2, source: "ac", outer: true)
            h.sample(level: 20, seq: 3)
            check(h.sink.alerts.count == 1, "the refused boolean outer did not rearm either")
        }
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sample(level: 20, seq: 1, outer: 2)
            check(h.sink.alerts.isEmpty, "outer version 2 does not alert")
        }
        // The epoch is matched literally, not case-folded.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            let e = h.epoch()!
            h.sample(level: 20, seq: 1, epoch: e.uppercased())
            check(h.sink.alerts.isEmpty, "a changed epoch literal is refused even if it differs only in case")
            h.sample(level: 20, seq: 2, epoch: e)
            check(h.sink.alerts.count == 1, "the exact epoch still alerts")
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

        // ---- finding 5: a newer reading supersedes an older post waiting on the OS ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.gate = true
            h.sample(level: 20, seq: 1)          // asks the OS; its answer is held
            h.sample(level: 22, seq: 2)          // newer, valid, not an alert
            h.sink.flush()                      // the held answer for the 20 arrives late
            check(h.sink.alerts.isEmpty, "a newer reading leaves the obsolete 20 unposted")
            check(h.sink.flushAdds(), "no stale submission was queued")
            h.sample(level: 19, seq: 3)
            check(h.sink.alerts.count == 1, "the next low still alerts once")
        }
        // The receipt time, not the processing time, bounds freshness: the reading must not be
        // from the future of its receipt, and its age is measured at receipt.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sample(level: 20, seq: 1, atMs: now - 74_500, receivedAt: now - 74_000)
            check(h.sink.alerts.count == 1, "a sample received inside 75 s still alerts")
            let g = Harness()
            g.advertise(); g.enable()
            g.sample(level: 20, seq: 1, atMs: now - 76_001, receivedAt: now - 1_000)
            check(g.sink.alerts.isEmpty, "a sample already outside 75 s at receipt does not alert")
            let f = Harness()
            f.advertise(); f.enable()
            f.sample(level: 20, seq: 1, atMs: now - 500, receivedAt: now - 1_000)
            check(f.sink.alerts.isEmpty, "a reading after its own receipt is refused")
        }
        // The decoder's extra digits are not rounded away: 20.0000000000000001 is not 20.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sample(level: 20, seq: 1, overrides: ["level": NSDecimalNumber(string: "20.0000000000000001")])
            check(h.sink.alerts.isEmpty, "a level with lost precision is refused, not rounded")
        }
        // Fresh at receipt, stale by the time the OS answers: checked again immediately before posting.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.gate = true
            h.sample(level: 20, seq: 1, atMs: now - 2_000, receivedAt: now - 2_000)
            h.clock = now + 80_000
            h.sink.flush()
            check(h.sink.alerts.isEmpty, "a sample that aged past 75 s while queued is not posted")
        }
        // Move the clock during the last consent read, after the authorization and route checks.
        for age: Int64 in [-1, 75_000, 75_001] {
            let h = Harness()
            h.advertise(); h.enable()
            let key = LaptopPower.firedKey(mac.id)
            for rearm in [false, true] {
                h.clock = now
                h.store.values[key] = rearm ? mac.fp : nil
                h.sink.gate = true
                h.sample(level: rearm ? 25 : 20, seq: rearm ? 2 : 1, source: rearm ? "ac" : "battery")
                h.store.onConsentRead = { h.clock = now + age }
                h.sink.flush(); drain()
                h.store.onConsentRead = nil
                check(h.clock == now + age, "the final consent read ran")
                let applied = age == 75_000
                check(h.sink.alerts.count == (applied ? 1 : 0), "post boundary at \(age) ms")
                check((h.store.values[key] == mac.fp) == (rearm != applied), "latch at \(age) ms, rearm \(rearm)")
            }
        }

        // ---- overlapping authorization checks: the newest low still posts ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.gate = true
            h.sample(level: 20, seq: 1)          // asks the OS; its answer is held
            h.sample(level: 19, seq: 2)          // replaces the waiting low, same episode
            h.sink.flush(); drain()              // one allowed answer for the newest low
            check(h.sink.alerts.count == 1, "an overlapping check does not lose the alert")
            check(h.sink.alerts.first?.level == 19, "the newest low is the one posted")
        }
        // The same overlap at a rearm: the next discharge is not left silent.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sample(level: 20, seq: 1)          // latched
            h.sink.gate = true
            h.sample(level: 25, seq: 2, source: "ac") // rearm asks, held
            h.power.refresh()                   // a foreground check while that answer is out
            h.sink.flush(); drain()
            h.sample(level: 20, seq: 3)
            check(h.sink.alerts.count == 2, "a rearm overlapped by a check still rearms")
        }
        // ---- one add in flight: a newer low waits for its answer ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.holdAdds = true
            h.sample(level: 20, seq: 1)          // submitted, held
            h.sample(level: 19, seq: 2)          // must not submit a second
            check(h.sink.alerts.count == 1, "only one add is in flight")
            h.sink.flushAdds(accepted: true); drain()
            check(h.sink.alerts.count == 1, "the accepted add covers the same discharge")
            check(h.sink.heldAddsCount == 0, "no second add was queued")
            h.sample(level: 20, seq: 3)          // still one alert for the discharge
            check(h.sink.alerts.count == 1, "the latch is set by the accepted add")
        }
        // A rejected add releases the waiting low for one retry.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.holdAdds = true
            h.sample(level: 20, seq: 1)
            h.sample(level: 19, seq: 2)
            h.sink.flushAdds(accepted: false); drain()
            check(h.sink.alerts.count == 2, "a rejected add retries the waiting low")
            check(h.sink.alerts.last?.level == 19, "the retry is the newest low")
        }
        // Reverse the order. The rejected add frees the slot while a denial is still pending.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.holdAdds = true
            h.sample(level: 20, seq: 1)
            h.sink.allow = false
            h.sink.gate = true
            h.sample(level: 19, seq: 2)
            h.sink.flushAdds(accepted: false); drain()
            check(h.sink.heldCount == 1 && h.sink.heldAddsCount == 0, "a retry waits for its own permission")
            h.sink.flush(); drain()
            check(h.epoch() == nil && h.sink.alerts.count == 1, "a denied retry never submits")
        }
        // Either result from the old consent must leave the new low to its own owner.
        for accepted in [false, true] {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.holdAdds = true
            h.sample(level: 20, seq: 1)
            h.power.setEnabled(false, host: mac, route: h.route)
            h.enable()
            h.sample(level: 19, seq: 1)
            check(h.sink.heldAddsCount == 1, "the two adds remain serialized")
            h.sink.flushAdds(accepted: accepted); drain()
            check(h.sink.alerts.map { $0.level } == [20, 19] &&
                  h.sink.alerts.first?.owner != h.sink.alerts.last?.owner, "the new consent owns its low")
            check(h.store.values[LaptopPower.firedKey(mac.id)] == nil, "the retired add cannot latch")
            h.sink.flushAdds(); drain()
            h.sample(level: 18, seq: 2)
            check(h.store.values[LaptopPower.firedKey(mac.id)] == mac.fp &&
                  h.sink.alerts.count == 2, "the new acceptance latches once")
        }
        // An add that completes after the route is gone cannot latch.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.holdAdds = true
            h.sample(level: 20, seq: 1)
            let old = h.route
            h.core.link.route = nil
            h.sink.flushAdds(accepted: true); drain()
            h.core.link.route = old
            h.advertise()
            h.sample(level: 19, seq: 2)
            check(h.sink.alerts.count == 2, "a completion on a dead route does not consume the discharge")
        }
        // ---- the saved pair and the write are one store operation ----
        do {
            let h = Harness()
            check(h.store.setString("probe", "v", ifSavedPair: LaptopPowerTests.mac), "the saved pair can write")
            let replaced = Computer(id: LaptopPowerTests.mac.id, name: "MacBook", os: "mac",
                                    fp: LaptopPowerTests.mac.fp, token: "token-2")
            check(!h.store.setString("probe2", "v", ifSavedPair: replaced), "a re-paired token refuses the old write")
            check(h.store.values["probe2"] == nil, "nothing was written for the replacement")
        }

        // ---- owner replacement: the old epoch is retired ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            let oldEpoch = h.epoch()!
            h.sample(level: 20, seq: 1)
            check(h.sink.alerts.count == 1, "the old owner alerted")
            h.route = Link.FileRoute(session: UUID(), transport: UUID())
            h.core.link.route = h.route
            h.advertise()
            h.sample(level: 20, seq: 9, epoch: oldEpoch)
            check(h.sink.alerts.count == 1, "a sample for the replaced epoch is refused")
            h.sample(level: 25, seq: 2, source: "ac")
            h.sample(level: 20, seq: 3)
            check(h.sink.alerts.count == 2, "the new owner rearms and alerts")
        }

        // ---- finding 7: a move retires the watch, the pending work and the card, but not the latch ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sample(level: 20, seq: 1)
            check(h.sink.alerts.count == 1, "the alert before the move")
            let moved = Link.FileRoute(session: h.route.session, transport: UUID())
            h.core.link.route = moved
            h.core.link.moved()               // Link's promote()
            drain()
            check(h.power.pongWatch(moved) == nil, "the moved transport's pong carries no watch")
            check(h.sink.cancels >= 1, "the move retires the shown card")
            h.advertise(nil, moved)
            h.sample(level: 19, seq: 2, on: moved)
            check(h.sink.alerts.count == 1, "the same discharge does not alert twice after the move")
            h.sample(level: 25, seq: 3, source: "ac", on: moved)
            h.sample(level: 20, seq: 4, on: moved)
            check(h.sink.alerts.count == 2, "a rearm on the new route alerts again")
        }

        // ---- finding 3: a released session cannot post before the socket closes ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.gate = true
            h.sample(level: 20, seq: 1)        // asks the OS; held
            h.core.link.ended()               // the Mac's RELEASED arrives before close
            drain()
            h.sink.flush()                    // permission returns before the close event
            check(h.sink.alerts.isEmpty, "a released session posts nothing from a held callback")
            check(h.power.pongWatch(h.route) == nil, "the watch is withdrawn on the terminal error")
        }

        // ---- finding 4: a rejected submission does not consume the discharge ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.reject = true
            h.sample(level: 20, seq: 1)
            h.sink.flushAdds()                 // the center rejects the add
            h.sample(level: 19, seq: 2)
            check(h.sink.alerts.count == 2, "a failed post leaves the discharge unlatched")
            h.sink.reject = false
        }
        // A queued card retired after submission is never presented, and its late acceptance
        // cannot latch over a retirement: the discharge stays open for the next eligible low.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sink.holdAdds = true
            h.sample(level: 20, seq: 1)
            h.power.setEnabled(false, host: h.core.link.host, route: h.route)
            h.sink.flushAdds(accepted: true); drain()
            check(h.store.values[LaptopPower.firedKey(LaptopPowerTests.mac.id)] == nil, "a late acceptance over a retirement does not latch")
            h.sink.holdAdds = false
            h.advertise()
            h.power.setEnabled(true, host: h.core.link.host, route: h.route)
            h.sample(level: 19, seq: 1)
            check(h.sink.alerts.count == 2, "the unlatched discharge alerts again for the next eligible low")
            h.sample(level: 25, seq: 2, source: "ac")
            h.sample(level: 20, seq: 3)
            check(h.sink.alerts.count == 3, "a later rearm alerts again")
        }

        // ---- finding 2: a denial withdraws the watch and blocks a rearm ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.sample(level: 20, seq: 1)
            check(h.sink.alerts.count == 1, "the first alert")
            h.sink.allow = false
            h.sample(level: 19, seq: 2)        // the latch holds, so this asks nothing

            h.sample(level: 25, seq: 3, source: "ac")
            check(h.power.pongWatch(h.route) == nil, "a denial withdraws the watch")
            h.sample(level: 19, seq: 4)
            check(h.sink.alerts.count == 1, "while denied, no alert repeats and no rearm happens")
            h.sink.allow = true
            h.power.refresh()
            drain()
            check(h.power.pongWatch(h.route) != nil, "a restored permission re-establishes the watch")
            h.sample(level: 25, seq: 5, source: "ac")
            h.sample(level: 20, seq: 6)
            check(h.sink.alerts.count == 2, "an authorized recovery rearms the next alert")
        }

        // ---- finding 1: the switch writes only the pair it displayed ----
        do {
            let h = Harness()
            h.advertise()
            let shown = h.core.link.host
            // A saved B takes the link while the page still shows A's toggle.
            h.core.link.host = LaptopPowerTests.other
            h.store.saved[LaptopPowerTests.other.id] = LaptopPowerTests.other
            h.core.link.route = Link.FileRoute(session: UUID(), transport: UUID())
            h.power.setEnabled(true, host: shown, route: h.route)
            check(h.store.values[LaptopPower.preferenceKey(LaptopPowerTests.mac.id)] == nil, "A was not changed")
            check(h.store.values[LaptopPower.preferenceKey(LaptopPowerTests.other.id)] == nil, "B was never granted from A's toggle")
        }
        // A host switch after the displayed consent still cannot redirect the write.
        do {
            let h = Harness()
            h.advertise(); h.enable()
            let shown = h.core.link.host
            h.core.link.host = LaptopPowerTests.other
            h.power.setEnabled(false, host: shown, route: h.route)
            check(!h.power.savedChoice(LaptopPowerTests.mac), "the captured pair's saved choice was cleared")
            check(!h.power.savedChoice(LaptopPowerTests.other), "the other Mac was never written")
        }

        // ---- finding 9: a saved choice can be revoked while disconnected or module-off ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            h.core.link.route = nil
            check(h.power.canOffer(h.core.link.host), "the saved Mac still offers its switch while disconnected")
            h.power.setEnabled(false, host: h.core.link.host, route: nil)
            check(!h.power.savedChoice(h.core.link.host), "the saved choice is cleared while disconnected")
            h.advertise(); h.enable()
            Modules.on = false
            check(h.power.canOffer(h.core.link.host), "the saved Mac still offers its switch with the module off")
            h.power.setEnabled(false, host: h.core.link.host, route: nil)
            check(!h.power.savedChoice(h.core.link.host), "the saved choice is cleared with the module off")
            Modules.on = true
        }

        // ---- the module withdraws and restores the saved choice ----
        do {
            let h = Harness()
            h.advertise(); h.enable()
            check(h.epoch() != nil, "the watch is on")
            Modules.on = false
            h.power.refresh()
            check(h.power.pongWatch(h.route) == nil, "the Notifications module off withdraws the watch")
            let saved = h.power.savedChoice(h.core.link.host)
            h.power.setEnabled(true, host: h.core.link.host, route: h.route)
            check(h.power.savedChoice(h.core.link.host) == saved, "the module off refuses a new grant")
            Modules.on = true
            h.power.refresh()
            check(h.power.pongWatch(h.route) != nil, "the module back on restores the saved choice")
            h.power.setEnabled(false, host: h.core.link.host, route: h.route)
            check(h.power.pongWatch(h.route) == nil, "turning it off withdraws the watch")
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
        print("PASS: laptop battery watch, strict reading and envelope, one alert per discharge, rearm, supersede, owner replacement, move, release, denial, consent")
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
    var laptopPowerEnded: () -> Void = {}
    var laptopPowerMoved: () -> Void = {}
    func fileRoute() -> FileRoute? { route }
    func fileRouteCurrent(_ captured: FileRoute) -> Bool { route == captured }
    // The fixture runs the closure at once, as the live queue would for a current route.
    @discardableResult
    func laptopPowerCommit(_ route: FileRoute, _ act: @escaping () -> Void) -> Bool {
        guard self.route == route else { return false }
        act()
        return true
    }
    func ended() { laptopPowerEnded() }
    func moved() { laptopPowerMoved() }
}

final class Store {
    static let shared = Store()
    var values: [String: String] = [:]
    var saved: [String: Computer] = [:]
    func host(_ id: String) -> Computer? { saved[id] }
    var onConsentRead: (() -> Void)?
    func string(_ key: String, _ fallback: String) -> String {
        if key == LaptopPower.preferenceKey(LaptopPowerTests.mac.id) { onConsentRead?() }
        return values[key] ?? fallback
    }
    func setString(_ key: String, _ value: String) { values[key] = value }
    func setString(_ key: String, _ value: String, ifSavedPair h: Computer) -> Bool {
        guard let saved = saved[h.id], saved.fp == h.fp, saved.token == h.token else { return false }
        values[key] = value
        return true
    }
    func clearString(_ key: String, ifValue: String) -> Bool {
        guard values[key] == ifValue else { return false }
        values[key] = nil
        return true
    }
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

// The fake sink: it can hold the OS's answer, hold or reject the submission, and records what
// was posted or cancelled.
final class Notifier: LaptopPowerAlerting {
    static let shared = Notifier()
    var allow = true
    var sound = true
    var gate = false                 // hold the authorization answer until flush()
    var reject = false               // the notification center rejects the add
    var holdAdds = false             // hold the add completion until flushAdds()
    var alerts: [(computer: String, level: Int, owner: UInt64)] = []
    var cancels = 0
    private var held: [() -> Void] = []
    private var heldAdds: [(Bool) -> Void] = []

    func reset() {
        allow = true; sound = true; gate = false; reject = false; holdAdds = false
        alerts = []; cancels = 0; held = []; heldAdds = []
    }
    func laptopPowerAllowed(_ done: @escaping (LaptopPowerAuthorization) -> Void) {
        let answer = LaptopPowerAuthorization(allowed: allow, sound: sound)
        if gate { held.append { done(answer) } } else { DispatchQueue.main.async { done(answer) } }
    }
    func laptopPower(computer: String, level: Int, sound: Bool, owner: UInt64, done: @escaping (Bool) -> Void) {
        alerts.append((computer, level, owner))
        if reject { done(false); return }
        if holdAdds { heldAdds.append(done) } else { done(true) }
    }
    func cancelLaptopPower(owner: UInt64) { cancels += 1 }
    func flush() { gate = false; let h = held; held = []; h.forEach { $0() } }
    var heldCount: Int { held.count }
    var heldAddsCount: Int { heldAdds.count }
    @discardableResult
    func flushAdds(accepted: Bool = true) -> Bool {
        let h = heldAdds; heldAdds = []; h.forEach { $0(accepted) }
        return h.isEmpty
    }
}

func tr(_ text: String, _ vars: [String: Any] = [:]) -> String { text }

// Let the main queue run every block the app dispatched (a move, a terminal error or an
// authorization answer lands on main). Several passes, as one answer can schedule the next.
func drain() {
    for _ in 0..<20 { RunLoop.main.run(until: Date()) }
}
