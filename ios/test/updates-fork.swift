// TwinDesk — GPL-3.0, see LICENSE.
// The fork's update source: alexfoxtm/TwinDesk, its numeric build tags, a source-only release
// and a link's identity. Offline and synthetic; see docs/tests.md for the runner.
import Foundation

// The app's tr(): the English key is the text here.
func tr(_ text: String, _ vars: [String: Any] = [:]) -> String { text }

// UIKit is replaced: Updates only opens a URL.
final class UIApplication {
    static let shared = UIApplication()
    func open(_ url: URL) {}
}

final class Store {
    private var data: [String: Any] = [:]
    func flag(_ key: String, _ def: Bool) -> Bool { data[key] as? Bool ?? def }
    func setFlag(_ key: String, _ on: Bool) { data[key] = on }
    func string(_ key: String, _ def: String) -> String { data[key] as? String ?? def }
    func setString(_ key: String, _ v: String) { data[key] = v }
}

final class Core {
    let store = Store()
    var inFront = true
    func changed() {}
}

final class Notifier {
    static let shared = Notifier()
    func note(_ id: String, _ title: String, _ body: String, sound: Bool = false) {}
}

@main
struct UpdatesForkTest {
    static func main() {
        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }

        // The updater's source and release page are the fork's.
        check(Updates.releases.absoluteString == "https://github.com/alexfoxtm/TwinDesk/releases", "fork releases page")

        // A numeric suffix is the fork build: newer than the installed 167, and not when it is 167 or older.
        check(Updates.compare("3.3.4-168", "3.3.4", installedBuild: 167) > 0, "build 168 is newer than installed 167")
        check(Updates.compare("3.3.4-167", "3.3.4", installedBuild: 167) == 0, "the installed build is not newer")

        // A named suffix stays a pre-release, as before.
        check(Updates.compare("3.3.4-beta.1", "3.3.4") < 0, "a named pre-release is older than its version")
        check(Updates.compare("3.3.5-beta.1", "3.3.4") > 0, "a pre-release of a newer version is newer")

        // A source-only release keeps its page but offers no download.
        check(!Updates.offersDownload(available: true, download: nil), "no IPA means no download")
        let ipa = URL(string: "https://github.com/alexfoxtm/TwinDesk/releases/download/v3.3.4-168/TwinDesk.ipa")
        check(Updates.offersDownload(available: true, download: ipa), "an IPA is offered")

        // Only a fork release link is used.
        check(Updates.forkURL("https://github.com/InukaAsith/TwinDesk/releases/tag/v3.3.4") == nil, "an upstream link is refused")
        check(Updates.forkURL("https://github.com/alexfoxtm/TwinDesk/releases/tag/v3.3.4-168") != nil, "a fork link is kept")

        if failures > 0 { exit(1) }
        print("updates-fork: fork source, build tag, source-only release and link identity passed")
    }
}
