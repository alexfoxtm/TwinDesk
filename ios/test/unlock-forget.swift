// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run from the repository root on macOS:
// xcrun swiftc -o /tmp/unlock-forget ios/TwinDesk/Core/PairRun.swift ios/TwinDesk/Core/Unlock.swift ios/test/unlock-forget.swift && /tmp/unlock-forget
// Compiles the production Unlock against a synthetic Core, Link, Mesh and Store, with a disposable
// key folder and a key maker that the checks below replace: no device, no biometric prompt, no
// Secure Enclave and no real Keychain.
import Foundation

@main
struct UnlockForgetTest {
    static func main() {
        forgetDeletesTheKeys()
        staleEnrolmentKeepsOnlyTheNewKey()
        staleAnswerWithTheSameRequestIdCommitsNothing()
        latePromptAnswerSendsNothing()
        halfEnrolmentIsRemoved()
        rePairingDropsTheStagedKey()
        queuedAnswerForAnotherPairingIsRefused()
        reconnectKeepsTheStagedKey()
        completedEnrolmentsKeepOneStagedKey()
        completionForAChangedLinkSendsNothing()
        refusalForgetUsesTheKeyItRead()
        refusalLeavesAReplacementKey()
        savedKeyFollowsItsMaker()
        legacyKeyAdoptsOnce()
        declineForAChangedHostSendsNothing()
        failedOwnerWriteDiscardsStagedKey()
        print("unlock forget: ok")
    }

    // 1. Forget deletes both files of an already saved key, and a queued unlock.saved restores nothing.
    static func forgetDeletesTheKeys() {
        let h = Harness(macA)
        h.enroll(rid: "r1", key: "k1")
        h.answer(0)
        h.wait("the key was sent") { h.sentKey("k1") }
        precondition(h.files("k1") == (true, true), "both key files were written")
        h.saved("k1")
        precondition(h.pointer() == "k1", "the key is saved")
        h.forget()
        precondition(h.files("k1") == (false, false), "Forget deletes both files")
        h.saved("k1")
        precondition(h.pointer() == "", "a queued unlock.saved after Forget restores nothing")
    }

    // 2. A finishes after Forget and B's enrolment: B keeps its key, A's is removed.
    static func staleEnrolmentKeepsOnlyTheNewKey() {
        let h = Harness(macA)
        let gate = DispatchSemaphore(value: 0), started = DispatchSemaphore(value: 0)
        h.enroll(rid: "rA", key: "kA", gate: gate, started: started)
        h.answer(0)
        h.waitSignal(started)
        h.forget()
        h.welcome(macB)
        h.enroll(rid: "rB", key: "kB")
        h.answer(1)
        h.wait("B's key was sent") { h.sentKey("kB") }
        gate.signal()
        h.drain()
        precondition(h.files("kB") == (true, true), "B keeps its key")
        precondition(h.files("kA") == (false, false), "A's stale completion removes only A's key")
        h.saved("kB")
        precondition(h.pointer() == "kB", "B's key is the staged one")
    }

    // 3. A's late completion sees a pending request with the same id: the generation still refuses it.
    static func staleAnswerWithTheSameRequestIdCommitsNothing() {
        let h = Harness(macA)
        let gate = DispatchSemaphore(value: 0), started = DispatchSemaphore(value: 0)
        h.enroll(rid: "rA", key: "kA", gate: gate, started: started)
        h.answer(0)
        h.waitSignal(started)
        h.forget()
        h.welcome(macB)
        h.enroll(rid: "rA", key: "kB") // the same request id, not answered
        gate.signal()
        h.drain()
        precondition(!h.sentKey("kA"), "a stale completion with the same request id sends nothing")
        precondition(h.files("kA") == (false, false), "its own key is removed")
    }

    // 4. The prompt answered after Forget and a new pairing sends nothing.
    static func latePromptAnswerSendsNothing() {
        let h = Harness(macA)
        h.enroll(rid: "rA", key: "kA") // the prompt is held, not answered
        h.forget()
        h.welcome(macB)
        h.enroll(rid: "rA", key: "kB")
        h.answer(0, false)
        h.drain()
        precondition(h.core.sent.allSatisfy { $0["t"] as? String != "unlock.no" }, "a late prompt answer refuses nothing for the new pairing")
    }

    // 5. A failure in the middle of an enrolment removes what that attempt made.
    static func halfEnrolmentIsRemoved() {
        let h = Harness(macA)
        h.enroll(rid: "r1", key: "k1", fail: true)
        h.answer(0)
        h.wait("the failure was handled") { h.u.pending == nil }
        precondition(h.files("k1") == (false, false), "a failed enrolment leaves no key file")
    }

    // 6. A re-pairing under the same id drops the staged key with its files.
    static func rePairingDropsTheStagedKey() {
        let h = Harness(macA)
        h.enroll(rid: "r1", key: "k1")
        h.answer(0)
        h.wait("the key was sent") { h.sentKey("k1") }
        h.welcome(macB)
        precondition(h.files("k1") == (false, false), "a new pairing drops the old staged key")
        h.saved("k1")
        precondition(h.pointer() == "", "its queued unlock.saved is refused")
    }

    // 7. An answer handled after the link moved to another pairing is refused by the saved pair.
    static func queuedAnswerForAnotherPairingIsRefused() {
        let h = Harness(macA)
        h.enroll(rid: "r1", key: "k1")
        h.answer(0)
        h.wait("the key was sent") { h.sentKey("k1") }
        h.core.link.host = macB // a queued message can run before the welcome's main block
        h.saved("k1")
        precondition(h.pointer() == "", "an answer is only for the exact saved pairing")
    }

    // 8. A plain reconnect of the same pair keeps the staged key: the computer may have saved it.
    static func reconnectKeepsTheStagedKey() {
        let h = Harness(macA)
        h.enroll(rid: "r1", key: "k1")
        h.answer(0)
        h.wait("the key was sent") { h.sentKey("k1") }
        h.welcome(macA)
        precondition(h.files("k1") == (true, true), "a reconnect keeps the staged key")
        h.saved("k1")
        precondition(h.pointer() == "k1", "the answer that was waiting still applies")
    }

    // 9. A second completed enrolment replaces the first staged key, whose files go.
    static func completedEnrolmentsKeepOneStagedKey() {
        let h = Harness(macA)
        h.enroll(rid: "r1", key: "k1")
        h.answer(0)
        h.wait("the first key was sent") { h.sentKey("k1") }
        precondition(h.files("k1") == (true, true), "the first key is staged")
        h.enroll(rid: "r2", key: "k2")
        h.answer(1)
        h.wait("the second key was sent") { h.sentKey("k2") }
        precondition(h.files("k2") == (true, true), "the second key is staged")
        precondition(h.files("k1") == (false, false), "the replaced staged key's files go")
    }

    // 10. A completion never reaches a link that moved to another host, even under the same id.
    static func completionForAChangedLinkSendsNothing() {
        let h = Harness(macA)
        let gate = DispatchSemaphore(value: 0), started = DispatchSemaphore(value: 0)
        h.enroll(rid: "r1", key: "k1", gate: gate, started: started)
        h.answer(0)
        h.waitSignal(started)
        h.core.link.host = macB // another certificate and token: no welcome block ran
        gate.signal()
        h.drain()
        precondition(!h.sentKey("k1"), "a completion sends nothing to a changed host")
        precondition(h.files("k1") == (false, false), "its own key is removed")
    }

    // 11. A refusal's Forget is handed the key read before the pointer was cleared.
    static func refusalForgetUsesTheKeyItRead() {
        let h = Harness(macA)
        h.enroll(rid: "r1", key: "k1")
        h.answer(0)
        h.wait("the key was sent") { h.sentKey("k1") }
        h.saved("k1")
        h.core.store.setString(Unlock.preferenceKey("mac-1"), "") // the store retirement ran first
        h.u.forget("mac-1", key: "k1")
        h.drain()
        precondition(h.files("k1") == (false, false), "the key it was handed is removed")
    }

    // 12. A refusal leaves a replacement's own saved key alone.
    static func refusalLeavesAReplacementKey() {
        let h = Harness(macA)
        h.enroll(rid: "r1", key: "k1")
        h.answer(0)
        h.wait("the key was sent") { h.sentKey("k1") }
        h.saved("k1")
        h.core.store.setString(Unlock.preferenceKey("mac-1"), "k2") // a replacement saved its own
        h.u.forget("mac-1", key: "k1")
        h.drain()
        precondition(h.pointer() == "k2", "a replacement's key is kept")
    }

    // 13. A saved key follows the pairing that made it; a re-pairing under the id drops it.
    static func savedKeyFollowsItsMaker() {
        let h = Harness(macA)
        h.enroll(rid: "r1", key: "k1")
        h.answer(0)
        h.wait("the key was sent") { h.sentKey("k1") }
        h.saved("k1")
        precondition(h.owner("k1") == Unlock.owner(macA), "the owner is the pairing that saved it")
        h.welcome(macA)
        precondition(h.pointer() == "k1" && h.files("k1") == (true, true), "a reconnect keeps it")
        h.welcome(macB)
        precondition(h.pointer() == "", "another pairing drops the pointer")
        precondition(h.files("k1") == (false, false), "and the key files")
    }

    // 14. A key from before owners is adopted once by the pairing saved now, and kept if the store cannot be read.
    static func legacyKeyAdoptsOnce() {
        let h = Harness(macA)
        h.saveLegacyKey("k1")
        h.core.store.hostsUnreadable = true
        h.welcome(macA)
        precondition(h.pointer() == "k1" && h.files("k1") == (true, true), "an unreadable store deletes nothing")
        precondition(h.owner("k1") == "", "and guesses no owner")
        h.core.store.hostsUnreadable = false
        h.welcome(macA)
        precondition(h.owner("k1") == Unlock.owner(macA), "the current pairing adopts it when the store reads")
        precondition(h.pointer() == "k1" && h.files("k1") == (true, true), "an adopted key stays")
    }

    // 15. A decline after the link moved to another host reaches no computer.
    static func declineForAChangedHostSendsNothing() {
        let h = Harness(macA)
        h.enroll(rid: "r1", key: "k1") // the prompt is held
        h.core.link.host = macB       // no welcome block ran
        h.answer(0, false)
        h.drain()
        precondition(h.core.sent.allSatisfy { $0["t"] as? String != "unlock.no" }, "a decline reaches no other host")
    }

    // 16. A key whose owner could not be written must never become the saved key.
    static func failedOwnerWriteDiscardsStagedKey() {
        let h = Harness(macA)
        h.enroll(rid: "r1", key: "k1")
        h.answer(0)
        h.wait("the key was sent") { h.sentKey("k1") }
        try! FileManager.default.createDirectory(at: h.u.file("k1", "owner"), withIntermediateDirectories: false)
        h.saved("k1")
        precondition(h.pointer().isEmpty && h.files("k1") == (false, false), "an owner write failure discards the key")
    }

    static let macA = Computer(id: "mac-1", name: "Mac", os: "mac", fp: String(repeating: "a", count: 64), token: "token-a")
    static let macB = Computer(id: "mac-1", name: "Mac", os: "mac", fp: String(repeating: "b", count: 64), token: "token-b")

    static func drain() { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }

    final class Harness {
        let core = Core()
        let u: Unlock
        let folder: URL
        private(set) var asks: [(Unlock.Pending, (Bool) -> Void)] = []

        init(_ mac: Computer) {
            core.store.values = [:]
            folder = FileManager.default.temporaryDirectory.appendingPathComponent("unlock-test-" + UUID().uuidString, isDirectory: true)
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            u = Unlock(core)
            u.keyFolder = folder
            u.canBiometric = true
            u.on = true
            u.ask = { [weak self] p, done in self?.asks.append((p, done)) }
            welcome(mac)
        }

        deinit { try? FileManager.default.removeItem(at: folder) }

        func welcome(_ mac: Computer) {
            core.link.host = mac
            core.store.hosts = [mac]
            u.onWelcome(mac, [:])
            UnlockForgetTest.drain()
        }

        // A key saved before owners existed: the pointer and its files, no owner file.
        func saveLegacyKey(_ key: String) {
            try? Data("sign".utf8).write(to: u.file(key, "sign"))
            try? Data("open".utf8).write(to: u.file(key, "open"))
            core.store.setString(Unlock.preferenceKey("mac-1"), key)
        }
        func owner(_ key: String) -> String { (try? String(contentsOf: u.file(key, "owner"), encoding: .utf8)) ?? "" }

        // Starts an enrolment; its prompt is captured in asks, and the key work may be held.
        func enroll(rid: String, key: String, gate: DispatchSemaphore? = nil, started: DispatchSemaphore? = nil, fail: Bool = false) {
            // Capture the URLs, not the harness that removes the folder on deinit.
            let sign = u.file(key, "sign"), open = u.file(key, "open")
            u.enrollKeys = { _, made in
                made = key
                try Data("sign".utf8).write(to: sign)
                try Data("open".utf8).write(to: open)
                started?.signal()
                gate?.wait()
                if fail { throw NSError(domain: "test", code: 1) }
                return msg("unlock.key", ["rid": rid, "key": key])
            }
            _ = u.onMessage("unlock.enroll", ["rid": rid, "user": "me", "nonce": "n", "wrap": ""])
            UnlockForgetTest.drain()
        }

        func answer(_ i: Int, _ ok: Bool = true) { asks[i].1(ok) }
        func forget() { u.forget(core.link.host?.id ?? "mac-1"); UnlockForgetTest.drain() }
        func saved(_ key: String) { _ = u.onMessage("unlock.saved", ["key": key, "ok": true]); UnlockForgetTest.drain() }
        func drain() { UnlockForgetTest.drain() }
        func pointer() -> String { core.store.string(Unlock.preferenceKey("mac-1"), "") }
        func sentKey(_ key: String) -> Bool { core.sent.contains { $0["t"] as? String == "unlock.key" && $0["key"] as? String == key } }
        func files(_ key: String) -> (Bool, Bool) {
            (FileManager.default.fileExists(atPath: u.file(key, "sign").path),
             FileManager.default.fileExists(atPath: u.file(key, "open").path))
        }

        // The main queue must keep running for the prompt answer to start the key work.
        func waitSignal(_ s: DispatchSemaphore) {
            let end = Date().addingTimeInterval(3)
            while s.wait(timeout: .now()) != .success {
                precondition(Date() < end, "the key work did not start")
                UnlockForgetTest.drain()
            }
        }

        func wait(_ what: String, _ cond: @escaping () -> Bool) {
            let end = Date().addingTimeInterval(3)
            while !cond() && Date() < end { UnlockForgetTest.drain() }
            precondition(cond(), what)
        }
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
    let os: String
    let fp: String
    let token: String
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
    var hosts: [Computer] = []
    var hostsUnreadable = false
    func hostsRead(_ list: String = "hosts") -> [Computer]? { hostsUnreadable ? nil : hosts }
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
