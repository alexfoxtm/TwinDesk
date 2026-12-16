// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The repeating work that must not run with nothing to do: Peer's one-second timer, Clip's
// pasteboard watch and a page's 30-second ask. Each reason is held over a simulated minute,
// counting the runs, and dropped and brought back to show the work starts again.
//   xcrun swiftc -o "$TMPDIR/idle-work" ios/TwinDesk/Core/IdleWork.swift ios/test/idle-work.swift && "$TMPDIR/idle-work"
import Foundation

@main
struct IdleWorkTest {
    static let base = Date(timeIntervalSinceReferenceDate: 0)

    // Peer's timer over one simulated minute, a second at a time, with the reasons held.
    static func peerRuns(_ minute: Int, hostSession: Bool = false, pairing: Bool = false, waiting: Bool = false,
                         temporaryHostUntil: Date = .distantPast) -> Int {
        var runs = 0
        var s: TimeInterval = 0
        while s < 60 {
            let now = base.addingTimeInterval(TimeInterval(minute) * 60 + s)
            if PeerTick.needed(hostSession: hostSession, pairing: pairing, waiting: waiting,
                               temporaryHostUntil: temporaryHostUntil, now: now) { runs += 1 }
            s += PeerTick.every
        }
        return runs
    }

    static func main() {
        // Idle: no timer at all (it used to be 60 runs a minute for the app's whole life).
        precondition(peerRuns(0) == 0, "an idle Peer needs no timer")
        precondition(peerRuns(1) == 0, "and it stays stopped")
        // Each reason runs it, for as long as it holds.
        precondition(peerRuns(0, hostSession: true) == 60, "a host session checks liveness every second")
        precondition(peerRuns(0, pairing: true) == 60, "a pairing has a 60 s timeout")
        precondition(peerRuns(0, waiting: true) == 60, "a phone waited for has a 30 s deadline")
        precondition(peerRuns(0, temporaryHostUntil: base.addingTimeInterval(30)) == 30, "a temporary host ticks until its time is up")
        precondition(peerRuns(1, temporaryHostUntil: base.addingTimeInterval(30)) == 0, "and not after it")
        precondition(PeerTick.needed(hostSession: false, pairing: false, waiting: false, temporaryHostUntil: .distantPast,
                                     now: base, hostMissing: true), "a host that could not start is tried again")
        // The reason ends and comes back: the timer starts again.
        precondition(peerRuns(1, hostSession: true) == 60, "a returned reason starts it again")

        // Clip's watch follows the session, and a new session starts it again.
        var watch = PasteWatch()
        precondition(!watch.update(connected: false), "nothing to watch without a session")
        precondition(!watch.hadSession, "no session yet")
        precondition(watch.update(connected: true), "a session starts the watch")
        precondition(watch.update(connected: true), "and a second welcome keeps the one watch")
        precondition(!watch.update(connected: false), "the session ends: the watch stops")
        precondition(watch.hadSession, "the next start skips what was copied in between")
        precondition(watch.update(connected: true), "a new session starts it again")

        // A page's 30-second ask: only while looked at, linked and in front.
        var poll = LookPoll()
        precondition(!poll.look(true), "nothing is asked while disconnected")
        precondition(poll.link(true), "the welcome starts it")
        precondition(!poll.setFront(false), "in the background the page is not shown")
        precondition(!poll.polling)
        precondition(poll.setFront(true), "back in front it starts again")
        precondition(!poll.link(false), "a closed session stops it")
        precondition(!poll.look(false), "leaving the page keeps it stopped")
        precondition(!poll.link(true), "a welcome with the page gone asks nothing")
        precondition(poll.look(true), "coming back asks again")
        _ = poll.look(true) // a second view of the same page
        precondition(poll.look(false), "one of two looks ends: still shown")
        precondition(!poll.look(false), "the last one ends it")
        // Two asks in a simulated minute while polling (its own interval), none when not.
        precondition(Int(60 / LookPoll.every) == 2 && !LookPoll().polling, "one ask per interval, none idle")

        print("idle work: ok")
    }
}
