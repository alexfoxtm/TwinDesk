// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run from the repository root on macOS:
// xcrun swiftc -o /tmp/unlock-forget ios/TwinDesk/Core/PairRun.swift ios/TwinDesk/Core/Unlock.swift ios/test/unlock-forget.swift && /tmp/unlock-forget
// Compiles the production Unlock against a synthetic Core, Link, Mesh and Store: no device, no
// biometric prompt and no real Keychain. The Secure Enclave key work is never entered; only the
// saved key's lifetime and the pending request are exercised.
import Foundation

@main
struct UnlockForgetTest {
    static func drain() { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }

    static func main() {
        let core = Core()
        let unlock = Unlock(core)
        let mac = Computer(id: "mac-1", name: "Mac")
        let store = core.store

        // The same pairing keeps its saved key: a reconnect is not a new pairing.
        store.values[Unlock.preferenceKey(mac.id)] = "kOLD"
        unlock.on = true
        unlock.onWelcome(mac, [:])
        drain()
        precondition(core.sent.contains { $0["t"] as? String == "unlock.hi" && $0["key"] as? String == "kOLD" },
                     "a reconnect of the same pair sends its saved key")

        // Forget: the saved key goes (the Secure Enclave files it names with it).
        unlock.forget(mac.id)
        drain()
        precondition(store.string(Unlock.preferenceKey(mac.id), "") == "", "Forget drops the saved key")

        // The id comes back with a new pairing: nothing is inherited from the old one.
        core.sent = []
        unlock.onWelcome(mac, [:])
        drain()
        precondition(core.sent.contains { $0["t"] as? String == "unlock.hi" && $0["key"] as? String == "" },
                     "a new pairing with the same id gets no key from the old one")

        print("unlock forget: ok")
    }
}

// ---- the app boundaries, synthesized ----

typealias JSON = [String: Any]

func msg(_ t: String, _ m: JSON = [:]) -> JSON {
    var o = m
    o["t"] = t
    return o
}

func tr(_ s: String, _ vars: [String: String] = [:]) -> String {
    var out = s
    for (k, v) in vars { out = out.replacingOccurrences(of: "{\(k)}", with: v) }
    return out
}

extension Dictionary where Key == String, Value == Any {
    func str(_ k: String, max: Int = 0) -> String {
        guard let s = self[k] as? String else { return "" }
        return max > 0 ? String(s.prefix(max)) : s
    }
    func bool(_ k: String) -> Bool { (self[k] as? Bool) ?? ((self[k] as? NSNumber)?.boolValue ?? false) }
}

struct Computer {
    let id: String
    var name: String
}

final class Link {
    var host: Computer?
}

final class Mesh {
    var devices: [Computer] = []
}

final class Store {
    static let shared = Store()
    var values: [String: String] = [:]
    var deviceName = "iPhone"
    func flag(_ key: String, _ def: Bool) -> Bool { values[key].map { $0 == "1" } ?? def }
    func setFlag(_ key: String, _ on: Bool) { values[key] = on ? "1" : "0" }
    func string(_ key: String, _ fallback: String) -> String { values[key] ?? fallback }
    func setString(_ key: String, _ value: String) { values[key] = value }
}

final class Core {
    let store = Store.shared
    let link = Link()
    let mesh = Mesh()
    var inFront = true
    var connected = true
    var sent: [JSON] = []
    func send(_ m: JSON) -> Bool { sent.append(m); return true }
    func changed() {}
}

class Feature {
    unowned let core: Core
    init(_ core: Core) { self.core = core }
    func onWelcome(_ host: Computer, _ message: JSON) {}
    func onClosed() {}
    func onMessage(_ type: String, _ message: JSON) -> Bool { false }
}
