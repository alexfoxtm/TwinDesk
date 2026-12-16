// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run from the repository root on macOS:
// xcrun swiftc -o /tmp/pair-run ios/TwinDesk/Core/PairRun.swift ios/test/pair-run.swift && /tmp/pair-run
import Foundation

@main
struct PairRunTest {
    static func main() {
        var run = PairRun()
        let first = run.begin("mac")
        precondition(run.owns("mac", first), "work in the current pairing commits")

        run.forget("mac")
        precondition(!run.owns("mac", first), "a prompt or write waiting at Forget must not commit")

        let again = run.begin("mac")
        precondition(!run.owns("mac", first), "a new pairing with the same id does not inherit the old attempt")
        precondition(run.owns("mac", again), "the new pairing owns its own attempt")

        run.forget("other")
        precondition(run.owns("mac", again), "another computer's Forget leaves this one alone")

        let other = run.begin("phone")
        precondition(!run.owns("mac", again), "a session with another id retires the earlier lifetime")
        precondition(run.owns("phone", other), "the other computer owns its own attempt")

        print("pair run: ok")
    }
}
