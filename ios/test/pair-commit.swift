// TwinDesk — GPL-3.0, see LICENSE.
// Run from the repository root on macOS:
//   dir=$(mktemp -d "$HOME/orca/tmp/twindesk-pair-commit.XXXXXX")
//   xcrun swiftc -o "$dir/pair-commit" ios/TwinDesk/Core/PairRun.swift ios/test/pair-commit.swift && "$dir/pair-commit"
// The production decisions only: no Keychain, no socket, no device.
import Foundation

@main
struct PairCommitTest {
    static func main() {
        let mac = PairRecord(id: "mac-1", fp: "aa", token: "t1")
        check(PairRecord.allows(mac, saved: mac), "the record that started it still commits")
        check(!PairRecord.allows(mac, saved: nil), "a forgotten record refuses the welcome")
        check(!PairRecord.allows(mac, saved: PairRecord(id: "mac-1", fp: "aa", token: "t2")), "a re-pairing refuses the old token")
        check(!PairRecord.allows(mac, saved: PairRecord(id: "mac-2", fp: "aa", token: "t1")), "another id refuses")
        check(!PairRecord.allows(mac, saved: PairRecord(id: "mac-1", fp: "bb", token: "t1")), "another certificate refuses")
        check(PairRecord.allows(nil, saved: nil), "a first pairing with nothing saved commits")
        check(!PairRecord.allows(nil, saved: mac), "a pairing saved meanwhile refuses it")

        let guest = ["phone": 1, "other": 2]
        check(PairEnd.refused.guests(guest, "phone") == guest, "a refused token keeps the guest token of the other direction")
        check(PairEnd.forgotten.guests(guest, "phone") == ["other": 2], "a person's Forget drops it")
        check(PairEnd.refused.hostRecord && PairEnd.forgotten.hostRecord, "both end the saved pairing")
        for end in [PairEnd.refused, .forgotten] {
            check(end.ends("phone", "phone"), "both end this phone's resume")
            check(!end.ends("other", "phone"), "another phone's resume goes on")
            check(!end.ends("", "phone") && !end.ends("", ""), "with no resume there is none to end")
        }

        // The refusal's cleanup order: a replacement saved between the exact retirement and the
        // cleanup read is never touched, and an unreadable store touches nothing.
        let replacement = PairRecord(id: "mac-1", fp: "bb", token: "t2")
        var saved: [PairRecord] = [mac]
        var cleaned = false
        let inWindow = PairRefusal.run(mac,
            retire: { r in saved.removeAll { $0 == r }; saved.append(replacement); return true },
            saved: { saved }, cleanup: { cleaned = true })
        check(inWindow == .replaced && !cleaned, "a replacement saved in that window keeps its state")

        saved = [mac]; cleaned = false
        let plain = PairRefusal.run(mac,
            retire: { r in saved.removeAll { $0 == r }; return true },
            saved: { saved }, cleanup: { cleaned = true })
        check(plain == .cleaned && cleaned, "with no replacement the cleanup runs")

        cleaned = false
        let kept = PairRefusal.run(mac, retire: { _ in false }, saved: { [replacement] }, cleanup: { cleaned = true })
        check(kept == .kept && !cleaned, "nothing is cleaned when the exact record is not there")

        let unreadable = PairRefusal.run(mac, retire: { _ in true }, saved: { nil }, cleanup: { cleaned = true })
        check(unreadable == .unreadable && !cleaned, "an unreadable store touches nothing")

        // A resume window is one phone's: B never inherits A's deadline.
        let t0 = Date(timeIntervalSince1970: 1000)
        var window = ResumeWindow()
        window.open("A", t0.addingTimeInterval(30))
        window.open("A", t0.addingTimeInterval(100)) // the same phone keeps the first deadline
        check(window.isOpen("A", at: t0.addingTimeInterval(29)), "A's window is open until its deadline")
        check(!window.isOpen("A", at: t0.addingTimeInterval(31)), "a later open does not extend it")
        window.open("B", t0.addingTimeInterval(40))
        check(!window.isOpen("A", at: t0.addingTimeInterval(10)), "B replaces A's window")
        check(window.isOpen("B", at: t0.addingTimeInterval(39)) && !window.isOpen("B", at: t0.addingTimeInterval(41)),
              "B has its own deadline, not A's")
        window.close("A")
        check(window.isOpen("B", at: t0.addingTimeInterval(39)), "closing A leaves B's")
        window.close("B")
        check(!window.isOpen("B", at: t0.addingTimeInterval(39)), "closing B ends it")
        print("pair commit: ok")
    }

    static func check(_ ok: Bool, _ message: String) {
        if !ok { print("FAIL: \(message)"); exit(1) }
    }
}
