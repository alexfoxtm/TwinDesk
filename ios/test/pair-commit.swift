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
        print("pair commit: ok")
    }

    static func check(_ ok: Bool, _ message: String) {
        if !ok { print("FAIL: \(message)"); exit(1) }
    }
}
