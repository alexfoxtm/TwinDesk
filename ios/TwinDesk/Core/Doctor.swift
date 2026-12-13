// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Connection Doctor (docs/protocol.md "Connection Doctor"), as android/…/ConnectionDoctor.kt:
// one explicit Check times an existing ping/pong on the live socket with an opaque string ts, by
// monotonic arrival, bounded at 5 s. The heartbeat's numeric RTT is never touched, nothing polls,
// and no new message, payload or permission is added.
import Foundation
import Combine

// The Check's bound, exactly as on the computers and Android (shared/connection-doctor-session.js):
// a reply at exactly this age is late.
let roundTripCheckLimitMs: UInt64 = 5000

// The authenticated socket a Check was shown for: the session plus the socket tenure. A handoff
// or a reconnect to the same computer is a new tenure, so a tap from before starts nothing.
struct DoctorRoute: Equatable {
    let session: UUID
    let tenure: UInt64
}

enum RoundTripPhase: Equatable { case idle, waiting, measured, failed }
enum RoundTripFailure: Equatable { case none, timeout, send }

// What the Doctor's round-trip row shows. Published as one value: a Check's progress is its own
// observable, not Link's changed(), which also looks at the heartbeat.
struct RoundTripView: Equatable {
    var phase: RoundTripPhase = .idle
    var ms: Int?
    var failure: RoundTripFailure = .none
}

// One user-requested Check on the live session: a ping whose ts is an opaque token, timed by the
// pong that echoes it, on the exact socket that carried it. A token is a string, so a regular
// heartbeat's numeric ts can never be mistaken for it, and no echo ever replaces the passive rttMs.
// The lock orders Link's admission and replies with dismissal and the main-queue deadline.
// Only `view` is published, on the main queue.
final class RoundTripCheck: ObservableObject {
    @Published private(set) var view = RoundTripView()
    private let lock = NSLock()
    private var phase: RoundTripPhase = .idle
    private var ms: Int?
    private var failure: RoundTripFailure = .none
    private var route: DoctorRoute?
    private var token = ""
    private var startedAt: UInt64 = 0
    private var expiredAt: UInt64 = 0
    // Every state change takes a newer number. A publication that reaches main after a newer
    // state (a dismissal after a deadline, say) is dropped instead of drawing an obsolete view.
    private var generation: UInt64 = 0
    // A dismissal also retires taps still queued on Link. Keep this independent of view
    // publications so dismissing a completed Check cannot hide its pending result.
    private var dismissals: UInt64 = 0

    var dismissalCount: UInt64 {
        lock.lock(); defer { lock.unlock() }
        return dismissals
    }

    var waiting: Bool {
        lock.lock(); defer { lock.unlock() }
        return phase == .waiting
    }

    // Called with the lock held: the view to show and the state it belongs to.
    private func snapshot() -> (RoundTripView, UInt64) {
        generation &+= 1
        return (RoundTripView(phase: phase, ms: ms, failure: failure), generation)
    }

    // Read by the Doctor's row on main. A Check's progress never goes through Link's events.
    private func publish(_ v: RoundTripView, _ g: UInt64) {
        let apply = { [weak self] in
            guard let self else { return }
            self.lock.lock(); let current = self.generation == g; self.lock.unlock()
            if current { self.view = v }
        }
        if Thread.isMainThread { apply() } else { DispatchQueue.main.async(execute: apply) }
    }

    // Compare the count captured at the tap under the same lock that admits the Check.
    @discardableResult
    func start(route: DoctorRoute, token: String, now: UInt64, dismissalCount: UInt64) -> Bool {
        guard !token.isEmpty else { return false }
        lock.lock()
        guard dismissalCount == dismissals, phase != .waiting else { lock.unlock(); return false }
        self.route = route
        self.token = token
        startedAt = now
        expiredAt = 0
        ms = nil
        failure = .none
        phase = .waiting
        let (v, g) = snapshot()
        lock.unlock()
        publish(v, g)
        return true
    }

    // A pong's echoed ts on the socket it arrived on, at its monotonic arrival. Only this Check's
    // token, on its pinned route and inside the deadline, is a measurement. A stale, foreign or
    // late echo changes nothing (a late one is the deadline's failure).
    @discardableResult
    func pong(_ ts: Any?, route: DoctorRoute?, arrivedAt: UInt64) -> Bool {
        guard let echo = ts as? String else { return false }
        lock.lock()
        guard echo == token, route == self.route else { lock.unlock(); return false }
        let delta = Int64(bitPattern: arrivedAt) - Int64(bitPattern: startedAt)
        let limit = Int64(roundTripCheckLimitMs) * 1_000_000
        if phase == .waiting {
            if delta < 0 || delta >= limit {
                phase = .failed
                failure = .timeout
            } else {
                ms = Int(delta / 1_000_000)
                failure = .none
                phase = .measured
            }
            let (v, g) = snapshot()
            lock.unlock()
            publish(v, g)
            return true
        }
        // The deadline runs on the main queue while this echo is correlated on Link's queue. An
        // arrival inside the deadline that is correlated after the timer is still the measurement;
        // exactly the deadline is late either way. Only a timeout can be completed like this, and
        // only on the route and token the timer already named.
        if phase == .failed, failure == .timeout, expiredAt > 0, arrivedAt < expiredAt, delta >= 0, delta < limit {
            ms = Int(delta / 1_000_000)
            failure = .none
            phase = .measured
            let (v, g) = snapshot()
            lock.unlock()
            publish(v, g)
            return true
        }
        lock.unlock()
        return false
    }

    // The deadline fired at `now`: it owns the Check only if it is still the same one on the same
    // route. `now` lets a timely echo correlated after it still win (pong).
    @discardableResult
    func expire(route: DoctorRoute, token: String, now: UInt64) -> Bool {
        lock.lock()
        guard phase == .waiting, route == self.route, token == self.token else { lock.unlock(); return false }
        expiredAt = now
        phase = .failed
        failure = .timeout
        let (v, g) = snapshot()
        lock.unlock()
        publish(v, g)
        return true
    }

    // The ping could not be written: say so instead of falling back to the passive reading.
    @discardableResult
    func sendFailed(route: DoctorRoute, token: String) -> Bool {
        lock.lock()
        guard phase == .waiting, route == self.route, token == self.token else { lock.unlock(); return false }
        phase = .failed
        failure = .send
        let (v, g) = snapshot()
        lock.unlock()
        publish(v, g)
        return true
    }

    // The Doctor left the screen: a waiting Check is dropped. A finished result stays. Safe from
    // any thread, so a dismissal can invalidate ownership before a queued deadline runs.
    @discardableResult
    func cancel() -> Bool {
        lock.lock()
        dismissals &+= 1
        guard phase == .waiting else { lock.unlock(); return false }
        phase = .idle
        route = nil
        token = ""
        expiredAt = 0
        let (v, g) = snapshot()
        lock.unlock()
        publish(v, g)
        return true
    }

    // The route is gone or replaced: nothing from it stays on screen.
    func clear() {
        lock.lock()
        phase = .idle
        ms = nil
        failure = .none
        route = nil
        token = ""
        expiredAt = 0
        let (v, g) = snapshot()
        lock.unlock()
        publish(v, g)
    }
}

// Why the last session ended, from the close code (Link.lastCode), as Android's
// ConnectionCloseReason reads it.
enum DoctorCloseReason: Equatable {
    case local, interrupted, asleep, replaced, released, badPairing, identity, version, paused

    static func from(code: String?, identity: Bool) -> DoctorCloseReason {
        if identity { return .identity }
        switch code {
        case "local": return .local
        case "asleep": return .asleep
        case "replaced": return .replaced
        case "released": return .released
        case "bad_token": return .badPairing
        case "identity": return .identity
        case "version_mismatch": return .version
        case "paused": return .paused
        default: return .interrupted
        }
    }
}

// One close kept for the Doctor, for this pair only: another computer or a new pairing cannot
// inherit it.
struct DoctorCloseEvent: Equatable {
    let hostId: String
    let fingerprint: String
    let reason: DoctorCloseReason
    let at: Date
}
