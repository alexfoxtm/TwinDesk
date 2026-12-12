// TwinDesk — GPL-3.0, see LICENSE.
// Run from the repository root on macOS. The fixture compiles the production notification
// handler without the UIKit phone-info features, and leaves history persistence off.
// work=$(mktemp -d "$HOME/orca/tmp/twindesk-notif-time.XXXXXX")
// sed -e '/^import UIKit$/d' -e '/^final class PhoneInfo:/,$d' ios/TwinDesk/Core/Notifs.swift > "$work/Notifs.swift"
// xcrun swiftc -o "$work/notif-time" "$work/Notifs.swift" ios/TwinDesk/Core/{History,Proto}.swift ios/test/notif-time.swift && "$work/notif-time"
import Foundation

@main
struct NotifTimeTest {
    static func main() {
        let core = Core()
        let notifs = Notifs(core)
        var failures = 0
        func check(_ condition: Bool, _ message: String) {
            guard !condition else { return }
            failures += 1
            FileHandle.standardError.write(Data("FAIL: \(message)\n".utf8))
        }

        // Identical previews, but only the first copy is complete.
        let exact = String(repeating: "a", count: 20_000)
        core.history.addClip("in", exact)
        check(core.history.clip().first?.clipCopyable == true, "complete clip at the limit")
        core.history.addClip("in", exact + "Z")
        let prefix = core.history.clip().first
        check(prefix?.text == exact && prefix?.clipCopyable == false, "prefix is preview only")
        check(!History.Entry(at: 0, text: exact).clipCopyable, "legacy clip at the limit")
        check(History.Entry(at: 0, text: "short").clipCopyable, "short legacy clip")

        func receive(_ id: String, at: Any?, title: String = "") -> Double? {
            var message: JSON = ["id": id, "title": title]
            message["at"] = at
            check(notifs.onMessage(Proto.T.notif, message), "handle \(id)")
            return core.history.notifs().first { $0.nid == id }?.at
        }

        let now = Date().timeIntervalSince1970
        let day = 86_400
        let postedMillis = (Int64(now) - Int64(2 * day)) * 1_000 + 987
        let expiredMillis = postedMillis - Int64(6 * day) * 1_000
        check(receive("delayed", at: postedMillis) == Double(postedMillis) / 1_000, "keep the desktop post time in seconds")
        check(receive("expired", at: expiredMillis) == Double(expiredMillis) / 1_000, "keep the original time even outside retention")
        check(core.history.keepDays == 7, "default retention is seven days")
        core.history.setDays(7)
        check(core.history.notifs().map(\.nid) == ["delayed"], "seven-day pruning uses the desktop post time")

        let recentStart = (Int64(now) - 2) * 1_000
        let recentIDs = (0..<999).map { "recent-\($0)" }
        for (offset, id) in recentIDs.enumerated() {
            _ = receive(id, at: recentStart + Int64(offset))
        }
        let newestFirst = Array(recentIDs.reversed())
        _ = receive("late-in-window", at: recentStart - 1)
        let capped = newestFirst + ["late-in-window"]
        check(core.history.notifs().map(\.nid) == capped, "late post sorts behind newer posts and displaces the oldest at capacity")
        _ = receive("late-expired", at: expiredMillis)
        core.history.setDays(7)
        check(core.history.notifs().map(\.nid) == capped, "expired late post leaves all 1,000 retained posts in order")
        let newestMillis = recentStart + Int64(recentIDs.count - 1)
        _ = receive("equal-time", at: newestMillis)
        let tiedOrder = ["equal-time"] + newestFirst
        check(core.history.notifs().map(\.nid) == tiedOrder, "equal post times keep the latest arrival first")

        let reusedID = newestFirst[0]
        _ = receive(reusedID, at: expiredMillis, title: "expired replacement")
        core.history.setDays(7)
        check(core.history.notifs().map(\.nid) == tiedOrder, "an expired arrival with a reused ID leaves all 1,000 retained posts in order")

        let replacementOrder = [reusedID, "equal-time"] + newestFirst.dropFirst()
        _ = receive(reusedID, at: newestMillis, title: "equal replacement")
        check(core.history.notifs().map(\.nid) == replacementOrder && core.history.notifs().first?.title == "equal replacement",
              "an equal-time arrival replaces its ID and leads the tie")
        let newerTime = receive(reusedID, at: newestMillis + 1, title: "newer replacement")
        check(core.history.notifs().map(\.nid) == replacementOrder && core.history.notifs().first?.title == "newer replacement"
              && newerTime == Double(newestMillis + 1) / 1_000, "a newer arrival replaces its ID with the new post time")

        let invalid: [(String, Any?)] = [
            ("missing", nil), ("null", NSNull()), ("string", String(postedMillis)), ("boolean", true),
            ("zero", 0), ("negative", -1), ("NaN", Double.nan), ("infinite", Double.infinity),
            ("future", (now + Double(365 * day)) * 1_000),
        ]
        for (id, at) in invalid {
            let before = Date().timeIntervalSince1970
            let stored = receive(id, at: at)
            let after = Date().timeIntervalSince1970
            check(stored.map { before...after ~= $0 } ?? false, "\(id) falls back to receive time")
        }
        if failures > 0 { exit(1) }
        print("PASS: notification history timestamps, ordering, cap, ID replacement and receive-time fallback")
    }
}

struct Store {
    private var days: String?
    func flag(_ key: String, _ fallback: Bool) -> Bool { false }
    func string(_ key: String, _ fallback: String) -> String { days ?? fallback }
    func setFlag(_ key: String, _ value: Bool) {}
    mutating func setString(_ key: String, _ value: String) { days = value }
}

struct Computer { let id: String; let name: String }
class Core {
    var store = Store()
    lazy var history = History(self)
    let sync = Sync()
    let link = Link()
    let clip = Clip()
    func changed() {}
    func send(_ message: JSON) {}
}
struct Sync { func get(_ feature: String, _ direction: String) -> Bool { true } }
struct Link { let host: Computer? = nil }
struct Clip { func clearHistory() {} }
class Feature {
    unowned let core: Core
    init(_ core: Core) { self.core = core }
    func onWelcome(_ host: Computer, _ message: JSON) {}
    func onMessage(_ type: String, _ message: JSON) -> Bool { false }
}
struct Notifier {
    static let shared = Notifier()
    func fromComputer(id: String, app: String, title: String, body: String, computer: String) {}
}
func tr(_ text: String) -> String { text }
