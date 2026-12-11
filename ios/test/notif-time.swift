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

        func receive(_ id: String, at: Any?) -> Double? {
            var message: JSON = ["id": id]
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
        print("PASS: notification history timestamp and receive-time fallback")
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
