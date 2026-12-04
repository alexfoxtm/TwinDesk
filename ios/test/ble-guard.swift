// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import Foundation

@main
struct BleGuardTest {
    static func main() {
        precondition(ReverseBle.accept(selected: "mac", invited: "mac", linkState: "idle", linkHost: nil),
                     "the saved computer is accepted while nothing is linked")
        precondition(ReverseBle.accept(selected: "mac", invited: "mac", linkState: "idle", linkHost: "mac"),
                     "an idle link already naming that computer stays eligible")
        precondition(!ReverseBle.accept(selected: nil, invited: "mac", linkState: "idle", linkHost: nil),
                     "Disconnect clears the selection and must not reconnect to whoever invites")
        precondition(!ReverseBle.accept(selected: "mac", invited: "other", linkState: "idle", linkHost: nil),
                     "another computer's invitation is not the saved one")
        precondition(!ReverseBle.accept(selected: "mac", invited: "mac", linkState: "connecting", linkHost: "other"),
                     "an invitation must not replace a connection already under way")
        precondition(!ReverseBle.accept(selected: "mac", invited: "mac", linkState: "connected", linkHost: "mac"),
                     "an invitation must not take over a session that is already up")
        precondition(!ReverseBle.accept(selected: "mac", invited: "mac", linkState: "idle", linkHost: "other"),
                     "an idle link still naming another computer is not taken over")
        precondition(!ReverseBle.accept(selected: "mac", invited: "", linkState: "idle", linkHost: nil))

        var attempt = BleAttempt()
        let first = attempt.replace()
        let second = attempt.replace()
        precondition(attempt.owns(second) && !attempt.owns(first),
                     "a timeout from the first Connect must not cancel the second")
        _ = attempt.replace()
        precondition(!attempt.owns(second), "Stop moves the attempt so a stale callback cannot complete it")
        print("ble guard: ok")
    }
}
