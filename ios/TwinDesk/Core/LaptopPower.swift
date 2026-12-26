// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Low laptop battery (docs: the shared battery contract): a Mac running low says so on the
// ordinary numeric heartbeat, and this iPhone decides locally whether to alert. Per saved Mac and
// off by default; at most one alert for each discharge, rearmed only by a fresh reading at 25% or
// more while the OS still allows it. A phone that is not connected, not paired or not allowed has
// nothing to decide: this adds no wake-up, background mode or extra ping.
import Foundation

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

// What the OS currently allows for the alert: a visual alert can be posted, and whether it may
// also make a sound. A visual alert does not require sound.
struct LaptopPowerAuthorization: Equatable {
    let allowed: Bool
    let sound: Bool

    static let none = LaptopPowerAuthorization(allowed: false, sound: false)
}

enum LaptopPowerRules {
    static let staleMs: Int64 = 75_000
    static let alertLevel = 20
    static let rearmLevel = 25
    static let maxSafe: Int64 = 9_007_199_254_740_991

    // JSON numbers all arrive as NSNumber: a Boolean or a fraction is not a whole number here.
    // A Double loses digits (20.0000000000000001 reads as 20), so the exact decimal is compared
    // too: a number the decoder kept more precisely than an Int64 is refused, not rounded.
    // Integer JSON is already that exact integer, so a ping does not build the decimal objects.
    static func whole(_ value: Any?, _ range: ClosedRange<Int64>) -> Int64? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        guard d.isFinite, d == d.rounded(), d >= Double(range.lowerBound), d <= Double(range.upperBound) else { return nil }
        let i = Int64(d)
        let kind = n.objCType.pointee
        if !(n is NSDecimalNumber), kind != UInt8(ascii: "d"), kind != UInt8(ascii: "f"), n.int64Value == i { return i }
        guard n.decimalValue == NSDecimalNumber(value: i).decimalValue else { return nil }
        return i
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

    // The reading is still inside its 75 s window: checked again after any queueing or callback.
    static func fresh(_ s: LaptopPowerSample, nowMs: Int64) -> Bool {
        s.atMs <= nowMs && nowMs - s.atMs <= staleMs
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
    // Answers on the main queue with what the OS currently allows.
    func laptopPowerAllowed(_ done: @escaping (LaptopPowerAuthorization) -> Void)
    // Posts under an owner token; the completion says whether the notification center accepted it.
    func laptopPower(computer: String, level: Int, sound: Bool, owner: UInt64, done: @escaping (Bool) -> Void)
    // Removes the shown and any queued alert of this owner, never a newer owner's.
    func cancelLaptopPower(owner: UInt64)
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
    private(set) var osSound = false
    private(set) var permissionChecked = false

    // One lock for every field below: the watch is read on the link's queue for the immediate pong,
    // the decision runs on main, and a terminal error retires on the link's queue. No callback into
    // Link, Store or the notifier is made while it is held.
    private let lock = NSLock()
    private var watch: (json: JSON, epoch: String, route: Link.FileRoute)?
    private var supportRoute: Link.FileRoute?
    private var lastSeq: Int64 = 0
    // Bumped by a retirement, a watch change, a rearm or a clear: a late callback whose generation
    // no longer matches is dropped. A newer low replaces a waiting low under the same owner, so one
    // discharge keeps one owner until it is decided.
    private var generation: UInt64 = 0
    // The newest decision waiting for the OS's authorization answer or for the one add in flight.
    private var pending: (gen: UInt64, sample: LaptopPowerSample, rearm: Bool,
                          host: Computer, route: Link.FileRoute)?
    // The one add handed to the notification center and not yet answered: no second add is made
    // for the same episode before this one's result is known.
    private var submitted: (gen: UInt64, sample: LaptopPowerSample, host: Computer, route: Link.FileRoute)?

    // The authorization request in flight. A newer request supersedes it; its late answer is lost.
    private var authWanted: UInt64 = 0
    private var authInFlight: UInt64?

    override init(_ core: Core) {
        super.init(core)
        core.link.laptopWatch = { [weak self] route in self?.pongWatch(route) }
        core.link.laptopPowerEnded = { [weak self] in self?.tenureEnded() }
        core.link.laptopPowerMoved = { [weak self] in self?.routeMoved() }
    }

    // ---- consent ----

    // The saved choice for this Mac, independent of delivery eligibility: it can be revoked while
    // disconnected or with the Notifications module off.
    func savedChoice(_ host: Computer?) -> Bool {
        guard let h = host, h.os == "mac" else { return false }
        return core.store.string(Self.preferenceKey(h.id), "") == h.fp
    }

    func enabled(_ host: Computer?) -> Bool {
        guard let h = host, h.os == "mac", Modules.isOn(.notifications, core.store), paired(h) else { return false }
        return savedChoice(h)
    }

    private func paired(_ h: Computer) -> Bool {
        guard h.os == "mac", let saved = core.store.host(h.id) else { return false }
        return !h.fp.isEmpty && saved.fp == h.fp && saved.token == h.token && saved.os == h.os
    }

    // The Mac advertised the laptop fields on this route.
    var supported: Bool {
        lock.lock()
        let known = supportRoute
        lock.unlock()
        return known != nil && known == core.link.fileRoute()
    }

    // The row shows for a paired Mac that advertised support, or holds a saved choice to revoke.
    func canOffer(_ host: Computer?) -> Bool {
        guard let h = host else { return false }
        return paired(h) && (supported || savedChoice(h))
    }

    // A switch for the pair the page displayed: the saved pair and route it showed are checked
    // again, so a host switch behind the page can never write the new Mac's preference. Enabling
    // also needs that same live route, support and module; disabling only needs the saved pair.
    func setEnabled(_ on: Bool, host shown: Computer?, route: Link.FileRoute?) {
        guard let h = shown, h.os == "mac" else { return }
        if on {
            guard let route, core.connected, Modules.isOn(.notifications, core.store),
                  paired(h), supported, core.link.fileRouteCurrent(route) else { return }
        }
        let wrote = clearSaved(h, on: on)
        if wrote {
            reconcile()
            if !on { cancel() }
            refreshAuthorization()
            core.changed()
        }
    }

    // Clear a saved choice the user can see, even while blocked: the saved Mac's own preference is
    // removed only if it still holds this exact pair's fingerprint, never another Mac's.
    @discardableResult
    func clearSaved(_ h: Computer, on: Bool) -> Bool {
        guard h.os == "mac" else { return false }
        if on {
            // A grant needs the module: with Notifications off there is nothing to alert with.
            // The saved pair is checked and the choice written in one store operation, so a
            // re-pairing in between cannot restore the old pair's grant for the new one.
            guard Modules.isOn(.notifications, core.store) else { return false }
            return core.store.setString(Self.preferenceKey(h.id), h.fp, ifSavedPair: h)
        }
        return core.store.clearString(Self.preferenceKey(h.id), ifValue: h.fp)
    }

    // Settings or the Notifications page changed: follow the module, consent and OS permission.
    func refresh() {
        reconcile()
        if !enabled(core.link.host) { cancel() }
        refreshAuthorization()
    }

    func forget(_ id: String) {
        Self.clear(id)
        if core.link.host?.id == id {
            retire(clearPermission: true)
            cancel()
        }
    }

    // ---- the session ----

    override func onWelcome(_ host: Computer, _ m: JSON) {
        retire(clearPermission: true)
        refreshAuthorization()
    }

    override func onClosed() {
        retire(clearPermission: true)
        cancel()
    }

    // A terminal error (released, replaced, …) arrives before the socket closes: retire the watch
    // and the in-flight work now, so a held callback cannot post or rearm for the dead session.
    // Called on the link's queue; the state change and the OS cancellation happen on main, so the
    // link queue never waits on our lock while main waits on the link queue.
    private func tenureEnded() {
        DispatchQueue.main.async {
            self.retire(clearPermission: true)
            self.cancel()
        }
    }

    // The session moved to another transport: the old route's watch, pending work and card are
    // retired; the per-pair fired bit stays, so the same discharge does not alert twice.
    private func routeMoved() {
        DispatchQueue.main.async {
            self.retire(clearPermission: false)
            self.cancel()
        }
    }

    // Under the lock: drop the watch, the newest sequence and any pending post. The generation bump
    // makes every callback that outlived this drop a no-op.
    private func retire(clearPermission: Bool) {
        lock.lock()
        generation &+= 1
        pending = nil
        submitted = nil
        authInFlight = nil
        supportRoute = nil
        lastSeq = 0
        watch = nil
        if clearPermission { osAllowed = false; permissionChecked = false }
        lock.unlock()
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == "laptop.power" else { return false }
        guard let route = m["_filesRoute"] as? Link.FileRoute, core.link.fileRouteCurrent(route) else { return true }
        // Only a strict outer advertisement establishes support; a nested reading alone never does.
        if LaptopPowerRules.whole(m["laptopPowerV"], 1...1) == 1 {
            lock.lock()
            let known = supportRoute
            let handoff = known != nil && known != route
            supportRoute = route
            lock.unlock()
            if known != route {
                reconcile()
                if handoff { cancel() }
                refreshAuthorization()
                core.changed()
            }
        }
        if let p = m.obj("laptopPower") {
            // The receipt time Link captured before queuing is passed beside the payload, never
            // read from inside it: a delayed sample is not fresher than it is.
            let receivedAt = (m["_receivedAtMs"] as? NSNumber)?.int64Value ?? now()
            consider(p, route: route, outerAdvertised: LaptopPowerRules.whole(m["laptopPowerV"], 1...1) == 1,
                     receivedAt: receivedAt)
        }
        return true
    }

    private func consider(_ m: JSON, route: Link.FileRoute, outerAdvertised: Bool, receivedAt: Int64) {
        // A sample is only read on a route whose Mac advertised support in this same ping, and
        // only for the saved, consented, module-on pair.
        guard outerAdvertised, let host = core.link.host, paired(host), enabled(host) else { return }
        guard let s = LaptopPowerRules.sample(m, nowMs: receivedAt) else { return }
        let fired = core.store.string(Self.firedKey(host.id), "") == host.fp

        lock.lock()
        guard let w = watch, w.route == route, w.epoch == s.epoch, s.seq > lastSeq else { lock.unlock(); return }
        // A newer valid reading supersedes any older work still waiting on the OS, even if it is
        // already too old to act on itself.
        lastSeq = s.seq
        guard LaptopPowerRules.fresh(s, nowMs: now()) else {
            pending = nil
            lock.unlock()
            return
        }
        let decision = LaptopPowerRules.decide(s, fired: fired)
        switch decision {
        case .alert:
            // One discharge keeps one owner: a newer low replaces the waiting one (and may join an
            // add already in flight) instead of starting a second submission. A latch change never
            // trusts a cached permission: the OS is asked now, and the post happens from its answer.
            let gen: UInt64
            if let p = pending, !p.rearm { gen = p.gen }
            // A retired add may still occupy the slot, but cannot own this consent's low.
            else if let sub = submitted, sub.gen == generation { gen = sub.gen }
            else { generation &+= 1; gen = generation }
            pending = (gen: gen, sample: s, rearm: false, host: host, route: route)
            lock.unlock()
            refreshAuthorization()
        case .rearm:
            // A rearm is a new owner: an add still in flight for the old discharge must not latch.
            generation &+= 1
            pending = (gen: generation, sample: s, rearm: true, host: host, route: route)
            lock.unlock()
            refreshAuthorization()
        case .clear:
            generation &+= 1
            pending = nil
            lock.unlock()
            cancel()
        case .none:
            // A newer reading that cannot alert invalidates the older one, but changes no latch.
            pending = nil
            lock.unlock()
        }
    }

    // After the OS's authorization answer: act on the newest pending decision only, on the same
    // watch and route and still fresh. Expired work is released here rather than left to suppress
    // the next fresh low.
    private func runPending() {
        lock.lock()
        // Either callback can arrive first. Every pending decision starts a settings check.
        // Freeing the add slot cannot spend the previous check's permission or sound setting.
        guard let p = pending, submitted == nil, authInFlight == nil, osAllowed else { lock.unlock(); return }
        pending = nil
        guard p.gen == generation, let w = watch, w.route == p.route,
              w.epoch == p.sample.epoch else { lock.unlock(); return }
        let sound = osSound
        lock.unlock()
        guard LaptopPowerRules.fresh(p.sample, nowMs: now()) else { return }
        // Only here have both the queue wait and the saved-pair and consent reads finished.
        commit(host: p.host, route: p.route) {
            guard LaptopPowerRules.fresh(p.sample, nowMs: self.now()) else { return }
            if p.rearm {
                self.setFired(p.host, false)
                self.cancel()
                return
            }
            self.lock.lock()
            self.submitted = (gen: p.gen, sample: p.sample, host: p.host, route: p.route)
            self.lock.unlock()
            self.alerts?.laptopPower(computer: p.host.name, level: p.sample.level, sound: sound, owner: p.gen) { accepted in
                self.finish(gen: p.gen, accepted: accepted)
            }
        }
    }

    // The one add's answer. An acceptance latches only for the owner still current, and only after
    // the route and the saved pair are checked again; a rejection leaves the discharge open for the
    // newest waiting low.
    private func finish(gen: UInt64, accepted: Bool) {
        lock.lock()
        guard let sub = submitted, sub.gen == gen else { lock.unlock(); return }
        submitted = nil
        let current = generation == gen
        // An accepted alert already covers the same discharge: a newer waiting low is not a second
        // alert. A waiting rearm still runs, and a rejection retries the waiting low.
        if accepted, current, pending?.gen == gen { pending = nil }
        let retry = pending != nil
        lock.unlock()
        if accepted, current {
            commit(host: sub.host, route: sub.route) { [weak self] in self?.setFired(sub.host, true) }
        }
        if retry { runPending() }
    }

    // The last decision for a sample: run it on the link's queue only while that exact route is
    // still the live session, so a close or promotion cannot slip in between the check and the
    // effect. The closure runs without our lock.
    @discardableResult
    private func commit(host: Computer, route: Link.FileRoute, _ act: @escaping () -> Void) -> Bool {
        // This runs on the link's queue, so it reads only the store and never calls back into Link
        // (a q.sync there would deadlock); the route and session were already checked by the queue.
        core.link.laptopPowerCommit(route) { [weak self] in
            guard let self, let saved = self.core.store.host(host.id), saved.os == host.os, saved.fp == host.fp,
                  saved.token == host.token, Modules.isOn(.notifications, self.core.store),
                  self.core.store.string(Self.preferenceKey(host.id), "") == host.fp else { return }
            act()
        }
    }

    private func setFired(_ h: Computer, _ on: Bool) { core.store.setString(Self.firedKey(h.id), on ? h.fp : "") }

    // ---- the pong ----

    // What this phone answers with on the link's queue: the watch only for the route it was made on.
    func pongWatch(_ route: Link.FileRoute?) -> JSON? {
        lock.lock(); defer { lock.unlock() }
        guard let w = watch, let route, w.route == route else { return nil }
        return w.json
    }

    // Consent, the module, the route and the OS permission decide the watch; a route or consent
    // change makes a new epoch, so the Mac's samples for the old one are retired.
    private func reconcile() {
        let route = core.link.fileRoute()
        let on = core.connected && enabled(core.link.host) && supported && osAllowed
        lock.lock()
        let old = watch
        var next: (json: JSON, epoch: String, route: Link.FileRoute)?
        if on, let route {
            let epoch = old?.route == route ? old!.epoch : UUID().uuidString.lowercased()
            next = (json: ["v": 1, "on": true, "epoch": epoch], epoch: epoch, route: route)
        }
        watch = next
        // A new epoch is a new owner: the old one's sequence numbers say nothing about it.
        if old?.epoch != next?.epoch {
            generation &+= 1
            pending = nil
            authInFlight = nil
            lastSeq = 0
        }
        lock.unlock()
    }

    // ---- the OS permission ----

    // Asked on welcome, support, consent, the app coming forward and before a latch change. The
    // answer is cached so the pong stays immediate; a request made while a check is out makes that
    // answer stale, so it is discarded and a fresh check is issued.
    @discardableResult
    private func refreshAuthorization() -> UInt64 {
        lock.lock()
        authWanted &+= 1
        let want = authWanted
        if authInFlight != nil { lock.unlock(); return want }
        authInFlight = want
        lock.unlock()
        alerts?.laptopPowerAllowed { [weak self] auth in
            guard let self else { return }
            self.lock.lock()
            // A retired watch's callback cannot clear a newer check or start one on its behalf.
            guard self.authInFlight == want else { self.lock.unlock(); return }
            let current = self.authWanted == want
            self.authInFlight = nil
            self.lock.unlock()
            guard current else {
                // Superseded while it was out: ask again, then let only the fresh answer act on
                // whatever decision is newest by then.
                self.refreshAuthorization()
                return
            }
            self.authorization(auth)
            // The answer belongs to the newest pending decision, not to the sample that first
            // asked: a low replaced while the check was out is still acted on once.
            if auth.allowed { self.runPending() }
        }
        return want
    }

    // Cancel the shown alert and any queued one, under the current owner: a late callback of an
    // older owner cannot remove a newer alert, and a newer owner's cancel removes this one.
    private func cancel() {
        lock.lock()
        let owner = generation
        lock.unlock()
        alerts?.cancelLaptopPower(owner: owner)
    }

    // Apply an OS answer on main: a denial withdraws the watch and the card at once; a grant lets a
    // saved choice re-establish it.
    private func authorization(_ auth: LaptopPowerAuthorization) {
        lock.lock()
        let changed = osAllowed != auth.allowed || osSound != auth.sound
        osAllowed = auth.allowed
        osSound = auth.sound
        permissionChecked = true
        lock.unlock()
        guard changed else { return }
        reconcile()
        if !auth.allowed { cancel() }
        core.changed()
    }
}
