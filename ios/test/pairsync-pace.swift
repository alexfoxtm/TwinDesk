// TwinDesk — GPL-3.0, see LICENSE.
// Compile with Core/Proto.swift and Core/PairSync.swift on macOS (see docs/tests.md).
import Foundation

@main
struct PairSyncPaceTest {
    static func main() {
        let core = Core()
        let sync = PairSync(core)
        core.store.setFlag("screen.smooth", true)
        sync.onWelcome(core.link.host!, [:])
        core.sent.removeAll() // Welcome sends the phone's own notification policy.

        let snapshot: JSON = ["all": ["values": ["pace": "steady"],
                                      "clipboard": ["out": false, "in": false]]]
        check(sync.value("pace") == "fast", "initial pace")
        check(sync.onMessage(Proto.T.pairSync, snapshot), "handle snapshot")
        check(sync.value("pace") == "steady", "adopt pace")
        check(core.changes == ["steady/1080"], "notify once with the new pace, got \(core.changes)")

        check(sync.onMessage(Proto.T.pairSync, snapshot), "handle identical snapshot")
        check(core.changes == ["steady/1080"], "identical snapshot must not redraw")
        check(sync.onMessage(Proto.T.pairSync, ["key": "pace", "value": "fast"]), "handle single key")
        check(core.changes == ["steady/1080", "fast/1080"], "single key still notifies")

        core.changes.removeAll()
        let resolution: JSON = ["all": ["values": ["pace": "fast", "res": 2160],
                                        "clipboard": ["out": false, "in": false]]]
        check(sync.onMessage(Proto.T.pairSync, resolution), "handle resolution snapshot")
        check(sync.value("res") == "2160", "adopt resolution")
        check(core.changes == ["fast/2160"], "notify once for resolution alone, got \(core.changes)")
        check(sync.onMessage(Proto.T.pairSync, resolution), "replay resolution snapshot")
        check(core.changes == ["fast/2160"], "identical resolution must not redraw")

        let both: JSON = ["all": ["values": ["pace": "steady", "res": 1440],
                                  "clipboard": ["out": false, "in": false]]]
        check(sync.onMessage(Proto.T.pairSync, both), "handle both values")
        check(core.changes == ["fast/2160", "steady/1440"], "notify once after storing both values")
        check(sync.onMessage(Proto.T.pairSync, ["key": "res", "value": 1080]), "handle single resolution")
        check(core.changes == ["fast/2160", "steady/1440", "steady/1080"], "single resolution still notifies")
        check(core.store.flag("screen.smooth", false), "preserve local Smooth")
        check(core.sent.isEmpty, "incoming values must not echo")
        print("PairSync pace and resolution passed")
    }

    static func check(_ ok: Bool, _ message: String) {
        if !ok { print("FAIL: \(message)"); exit(1) }
    }
}

struct Computer { let id = "host" }
struct Link { let host: Computer? = Computer() }
struct Policy { func sendPolicy() { fatalError("unexpected policy change") } }

class Feature {
    unowned let core: Core
    init(_ core: Core) { self.core = core }
    func onWelcome(_ host: Computer, _ m: JSON) {}
    func onMessage(_ t: String, _ m: JSON) -> Bool { false }
}

final class Core {
    let store = Store(), link = Link()
    let clip = Policy(), notifs = Policy(), sound = Policy()
    var sent: [JSON] = []
    var changes: [String] = []
    func send(_ m: JSON) { sent.append(m) }
    func changed() {
        changes.append(store.string("value.pace", "fast") + "/" + store.string("value.res", "1080"))
    }
}

final class Store {
    private var data: JSON = [:]
    func string(_ key: String, _ def: String) -> String { data[key] as? String ?? def }
    func setString(_ key: String, _ v: String) { data[key] = v }
    func flag(_ key: String, _ def: Bool) -> Bool { data[key] as? Bool ?? def }
    func setFlag(_ key: String, _ on: Bool) { data[key] = on }
    func pairSync(_ id: String) -> JSON? { data["sync." + id] as? JSON }
    func setPairSync(_ id: String, _ v: JSON) { data["sync." + id] = v }
}
