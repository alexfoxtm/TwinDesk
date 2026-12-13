// TwinDesk — GPL-3.0, see LICENSE.
// Compile with Core/Doctor.swift on macOS (see docs/tests.md): the Connection Doctor's Check is
// one opaque ping/pong on the live route, timed by monotonic arrival within 5 s, and every stale,
// foreign or late echo changes nothing.
import Foundation

@main
struct ConnectionDoctorTest {
    static func main() {
        let route = DoctorRoute(session: UUID(), tenure: 1)
        let other = DoctorRoute(session: UUID(), tenure: 2)

        // A fresh Check measures only its own reply.
        let check = RoundTripCheck()
        expect(check.start(route: route, token: "probe-a", now: 1_000_000_000, dismissalCount: check.dismissalCount), "start")
        expect(!check.start(route: route, token: "probe-b", now: 1_010_000_000, dismissalCount: check.dismissalCount), "one Check at a time")
        expect(!check.pong(1_010, route: route, arrivedAt: 1_020_000_000), "a heartbeat's numeric ts is not a Check")
        expect(!check.pong("probe-a", route: other, arrivedAt: 1_030_000_000), "another route's echo is not this Check")
        expect(!check.pong("probe-b", route: route, arrivedAt: 1_040_000_000), "another token is not this Check")
        expect(check.waiting, "still waiting")
        expect(check.pong("probe-a", route: route, arrivedAt: 1_120_000_000), "own echo")
        expect(check.view.phase == .measured && check.view.ms == 120, "120 ms, got \(String(describing: check.view.ms))")
        expect(!check.pong("probe-a", route: route, arrivedAt: 1_200_000_000), "a repeated echo changes nothing")
        expect(check.view.ms == 120, "still 120 ms")

        // A reply at exactly the deadline is late, as on the computers.
        let late = RoundTripCheck()
        expect(late.start(route: route, token: "probe", now: 0, dismissalCount: late.dismissalCount), "start late")
        expect(late.pong("probe", route: route, arrivedAt: roundTripCheckLimitMs * 1_000_000), "exactly 5 s is late")
        expect(late.view.phase == .failed && late.view.failure == .timeout && late.view.ms == nil, "timed out")

        // No answer by the deadline: failed, and a late echo cannot turn it into a sample.
        let expired = RoundTripCheck()
        expect(expired.start(route: route, token: "probe-1", now: 2_000_000_000, dismissalCount: expired.dismissalCount), "start expired")
        expect(expired.expire(route: route, token: "probe-1", now: 7_000_000_000), "deadline owns it")
        expect(expired.view.phase == .failed && expired.view.ms == nil, "failed by the deadline")
        expect(!expired.pong("probe-1", route: route, arrivedAt: 7_100_000_000), "a late echo owns nothing")
        expect(expired.view.phase == .failed, "still failed")

        // An echo that arrived inside the deadline but is correlated after the timer still measures.
        let crossed = RoundTripCheck()
        expect(crossed.start(route: route, token: "probe-2", now: 0, dismissalCount: crossed.dismissalCount), "start crossed")
        expect(crossed.expire(route: route, token: "probe-2", now: 5_000_000_000), "timer first")
        expect(crossed.view.phase == .failed, "timer showed a timeout")
        expect(crossed.pong("probe-2", route: route, arrivedAt: 4_999_000_000), "arrival before the deadline wins")
        expect(crossed.view.phase == .measured && crossed.view.ms == 4999, "4999 ms, got \(String(describing: crossed.view.ms))")

        // A stale echo for an older Check starts no measurement after a new one.
        let stale = RoundTripCheck()
        expect(stale.start(route: route, token: "old", now: 0, dismissalCount: stale.dismissalCount), "start old")
        expect(stale.pong("old", route: route, arrivedAt: 10_000_000), "old measured")
        expect(stale.start(route: route, token: "new", now: 20_000_000, dismissalCount: stale.dismissalCount), "start new")
        expect(!stale.pong("old", route: route, arrivedAt: 30_000_000), "stale echo ignored")
        expect(stale.waiting, "new one still waits")

        // Leaving the Doctor drops a waiting Check, and its timer no longer owns it.
        let left = RoundTripCheck()
        expect(left.start(route: route, token: "probe-3", now: 0, dismissalCount: left.dismissalCount), "start left")
        expect(left.cancel(), "cancel")
        expect(left.view.phase == .idle, "idle after cancel")
        expect(!left.pong("probe-3", route: route, arrivedAt: 1_000_000), "cancelled echo ignored")
        expect(!left.expire(route: route, token: "probe-3", now: 2_000_000), "cancelled timer ignored")

        // A dismissal owns the Check before a deadline queued on main: the timeout changes nothing.
        let dismissed = RoundTripCheck()
        let queued = dismissed.dismissalCount
        dismissed.cancel()
        expect(!dismissed.start(route: route, token: "queued", now: 0, dismissalCount: queued),
               "a tap queued before dismissal cannot start when Link resumes")
        expect(dismissed.start(route: route, token: "probe-6", now: 0, dismissalCount: dismissed.dismissalCount), "start dismissed")
        expect(dismissed.cancel(), "dismiss")
        expect(!dismissed.expire(route: route, token: "probe-6", now: 5_000_000_000), "a queued deadline owns nothing")
        expect(dismissed.view.phase == .idle && dismissed.view.failure == .none, "still dismissed")

        // A refused send is a shown failure, not the passive reading.
        let refused = RoundTripCheck()
        expect(refused.start(route: route, token: "probe-4", now: 0, dismissalCount: refused.dismissalCount), "start refused")
        expect(refused.sendFailed(route: route, token: "probe-4"), "send failed")
        expect(refused.view.failure == .send, "shown as a send failure")

        // A route change clears the shown result.
        let cleared = RoundTripCheck()
        expect(cleared.start(route: route, token: "probe-5", now: 0, dismissalCount: cleared.dismissalCount), "start cleared")
        expect(cleared.pong("probe-5", route: route, arrivedAt: 5_000_000), "measured before clear")
        cleared.clear()
        expect(cleared.view.phase == .idle && cleared.view.ms == nil, "cleared")

        // The route label is Transport.swift's one rule (ios/test/transport-name.swift).

        // The last event reads the computers' close codes.
        expect(DoctorCloseReason.from(code: "replaced", identity: false) == .replaced, "replaced")
        expect(DoctorCloseReason.from(code: "private error text", identity: false) == .interrupted, "unknown code")
        expect(DoctorCloseReason.from(code: nil, identity: true) == .identity, "identity")
        expect(DoctorCloseReason.from(code: "bad_token", identity: false) == .badPairing, "bad pairing")

        print("connection-doctor: ok")
    }

    static func expect(_ condition: Bool, _ what: String) {
        if !condition {
            FileHandle.standardError.write(Data("connection-doctor: \(what)\n".utf8))
            exit(1)
        }
    }
}
