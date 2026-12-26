// TwinDesk — GPL-3.0, see LICENSE.
// Run from the repository root on macOS:
//   d=$(mktemp -d "$HOME/orca/tmp/twindesk-store-welcome.XXXXXX")
//   xcrun swiftc -o "$d/store-welcome" ios/TwinDesk/Core/PairRun.swift ios/TwinDesk/Core/Store.swift ios/test/store-welcome.swift && "$d/store-welcome"
// The real Store over an in-memory Keychain and the fixture's UserDefaults: no device, no real
// Keychain. It drives the saved-record retirement and the welcome commit as the app calls them.
// Each case uses its own id: the ended set lives for the process, as it does in the app.
import Foundation
import Security

// ---- an in-memory Keychain, with the failures the app must survive ----
var keychain: [String: Data] = [:]
var keychainReads = 0
var keychainReadFails = false
var keychainWriteFails = false

func SecItemCopyMatching(_ query: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus {
    let account = (query as NSDictionary)[kSecAttrAccount as String] as? String ?? ""
    keychainReads += 1
    if keychainReadFails { return errSecInteractionNotAllowed }
    guard let data = keychain[account] else { return errSecItemNotFound }
    result?.pointee = data as CFTypeRef
    return errSecSuccess
}

func SecItemUpdate(_ query: CFDictionary, _ attributes: CFDictionary) -> OSStatus {
    let account = (query as NSDictionary)[kSecAttrAccount as String] as? String ?? ""
    guard keychain[account] != nil else { return errSecItemNotFound }
    if keychainWriteFails { return errSecInteractionNotAllowed }
    keychain[account] = (attributes as NSDictionary)[kSecValueData as String] as? Data
    return errSecSuccess
}

func SecItemAdd(_ attributes: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus {
    if keychainWriteFails { return errSecInteractionNotAllowed }
    let a = attributes as NSDictionary
    let account = a[kSecAttrAccount as String] as? String ?? ""
    keychain[account] = a[kSecValueData as String] as? Data
    return errSecSuccess
}

// ---- the app boundaries Store names ----
typealias JSON = [String: Any]

enum Proto {
    static func isHex(_ s: String, min: Int, max: Int) -> Bool {
        (min...max).contains(s.count) && s.allSatisfy { $0.isHexDigit }
    }
    static func randomHex(_ bytes: Int) -> String {
        (0..<bytes).map { _ in String(format: "%02x", Int.random(in: 0...255)) }.joined()
    }
}
enum TaskAlerts { static func preferenceKey(_ id: String) -> String { "taskAlerts.\(id)" } }
enum LaptopPower {
    static func preferenceKey(_ id: String) -> String { "laptopPower.\(id)" }
    static func firedKey(_ id: String) -> String { "laptopPower.fired.\(id)" }
}
enum Unlock { static func preferenceKey(_ id: String) -> String { "unlock.host.\(id)" } }

@main
struct StoreWelcomeTest {
    static func mac(_ id: String, _ fp: String, _ token: String, _ address: String = "10.0.0.2") -> Computer {
        Computer(id: id, name: id, os: "mac", address: address, port: 47800,
                 fp: String(repeating: fp, count: 64), token: token, lastSeen: 1)
    }

    // What the in-memory Keychain really holds, past the Store's own reads.
    static func keychainIds(_ list: String = "hosts") -> [String] {
        (keychain[list].flatMap { try? JSONDecoder().decode([Computer].self, from: $0) } ?? []).map(\.id)
    }

    // Every route that writes to a saved Mac after its welcome (Link.onWelcome, discovery, a node).
    static let routes: [(Store, Computer) -> Bool] = [
        { $0.welcomeLocalMac($1) },
        { $0.welcomeTailnet($1, node: "node-1") },
        { $0.refreshMacNode($1, node: "node-1") },
        { $0.updateHostAddress($1, "10.0.0.9", 47800) != nil },
    ]

    static func reset() {
        keychain = [:]
        keychainReadFails = false
        keychainWriteFails = false
    }

    static func main() {
        let store = Store.shared

        // A locked first read must not turn into a cached "no pairings".
        let cached = mac("cached", "a", "token-cached")
        keychain["hosts"] = try! JSONEncoder().encode([cached])
        keychainReadFails = true
        precondition(store.hostsRead() == nil && store.hosts().isEmpty)
        keychainReadFails = false
        let cold = keychainReads
        for _ in 0..<60 { precondition(store.hosts() == [cached]) }
        precondition(keychainReads == cold + 1, "one successful read warms the list")
        precondition(store.forgetHost(cached.id))
        let saved = keychainReads
        precondition(store.hosts().isEmpty && keychainReads == saved, "Forget writes through")

        // A welcome commits the record it started from.
        reset()
        let a = mac("mac-a", "a", "token-a")
        _ = store.putHost(a)
        precondition(store.commitWelcome(mac("mac-a", "a", "token-a", "10.0.0.3"), from: PairRecord(a)!), "the same pairing commits")
        precondition(store.host("mac-a")?.address == "10.0.0.3", "and writes the welcome")

        // A failed write at Forget is retired in memory: the queued welcome writes nothing back.
        reset()
        let w = mac("mac-w", "b", "token-w")
        _ = store.putHost(w)
        keychainWriteFails = true
        precondition(!store.forgetHost("mac-w"), "the failed removal is reported")
        precondition(!store.commitWelcome(w, from: PairRecord(w)!), "an ended pairing never commits again")
        precondition(keychainIds().contains("mac-w"), "the Keychain still holds it")
        let retry = keychainReads
        for _ in 0..<2 { precondition(store.host("mac-w") == nil, "no read gives it back") }
        precondition(keychainReads == retry + 2, "every read retries an unsaved Forget")
        precondition(store.forgetUnsaved(), "and the person is still told")
        UserDefaults.standard.set("on", forKey: "sync.mac-w")
        keychainWriteFails = false
        precondition(!store.commitWelcome(w, from: PairRecord(w)!), "still refused")
        precondition(!keychainIds().contains("mac-w"), "and the removal is retried")
        precondition(!store.forgetUnsaved(), "nothing to tell once it is saved")
        precondition(UserDefaults.standard.string(forKey: "sync.mac-w") == nil, "what was kept for it goes with it")

        // An exact refusal whose write failed is retired in memory too.
        reset()
        let x = mac("mac-x", "c", "token-x")
        _ = store.putHost(x)
        keychainWriteFails = true
        precondition(!store.forgetHost(PairRecord(x)!), "the exact removal is reported")
        keychainWriteFails = false
        precondition(!store.commitWelcome(x, from: PairRecord(x)!), "and it never commits again")

        // A failed read at Forget: the id is retried on the record that comes back.
        reset()
        let r = mac("mac-r", "d", "token-r")
        _ = store.putHost(r)
        keychainReadFails = true
        precondition(!store.forgetHost("mac-r"), "the unreadable removal is reported")
        _ = store.hosts()
        precondition(store.forgetUnsaved() && !store.forgetUnsaved("peerHosts"), "told for as long as it cannot be read, for that list")
        keychainReadFails = false
        precondition(!store.commitWelcome(r, from: PairRecord(r)!), "the queued welcome is refused after the retry")
        precondition(!keychainIds().contains("mac-r"), "the record is removed on the retry")

        // The Mac welcome routes: no commit after a Forget whose read or write failed.
        for (n, failRead) in [true, false].enumerated() {
            for (k, route) in routes.enumerated() {
                reset()
                let m = mac("mac-m\(n)\(k)", "a", "token-m\(n)\(k)")
                _ = store.putHost(m)
                precondition(route(store, m), "the route commits a live pairing")
                keychainReadFails = failRead
                keychainWriteFails = !failRead
                precondition(!store.forgetHost(m.id), "the failed removal is reported")
                keychainReadFails = false
                precondition(!route(store, m), "route \(k): an ended pairing never commits")
                keychainWriteFails = false
                precondition(!route(store, m), "route \(k): still not")
                precondition(!keychainIds().contains(m.id), "and the record is removed")
                // Pairing again takes a new token and is not held back, whatever was ended.
                let again = mac(m.id, "a", "again-\(n)\(k)")
                precondition(store.commitWelcome(again, from: PairRecord(store.host(m.id))), "a new pairing commits at once")
                precondition(route(store, again), "and goes on working")
            }
        }

        // The same while the old record is still in the Keychain: the new pairing starts from nothing
        // saved (a Tailscale pairing reads its record first) and replaces it at the first try.
        reset()
        let t = mac("mac-t", "b", "token-t")
        _ = store.putHost(t)
        keychainReadFails = true
        _ = store.forgetHost("mac-t")
        keychainReadFails = false
        keychainWriteFails = true
        let started = PairRecord(store.host("mac-t"))
        precondition(started == nil, "the ended record is not what it starts from")
        keychainWriteFails = false
        let t2 = mac("mac-t", "b", "token-t2")
        precondition(store.commitWelcome(t2, from: started), "the first try is not refused")
        precondition(store.host("mac-t")?.token == "token-t2", "and it is the saved one")
        precondition(store.putHost(t) == nil, "a late save of the ended record is refused")
        precondition(store.host("mac-t")?.token == "token-t2", "and the new one stays")

        // A phone of the same id in the other list is another pairing.
        reset()
        let p1 = mac("same-id", "c", "token-p1")
        _ = store.putHost(p1, "peerHosts")
        keychainReadFails = true
        _ = store.forgetHost("same-id")
        keychainReadFails = false
        precondition(store.host("same-id", "peerHosts")?.token == "token-p1", "the other list keeps its own")

        // A replacement pairing is untouched by the old record's refusal.
        reset()
        let old = mac("mac-y", "e", "token-old")
        let repaired = mac("mac-y", "f", "token-new")
        _ = store.putHost(repaired)
        precondition(!store.forgetHost(PairRecord(old)!), "an old record cannot remove a replacement")
        precondition(store.host("mac-y")?.token == "token-new", "the replacement stays")
        precondition(store.commitWelcome(repaired, from: PairRecord(repaired)!), "and still commits")

        // A welcome that started from the record another pairing replaced writes nothing back.
        reset()
        let before = mac("mac-q", "a", "token-before")
        let after = mac("mac-q", "a", "token-after")
        _ = store.putHost(after)
        precondition(!store.commitWelcome(before, from: PairRecord(before)!), "a replaced pairing's welcome is refused")
        precondition(!store.commitWelcome(before, from: nil), "and so is one that started with nothing saved")
        precondition(store.host("mac-q")?.token == "token-after", "the replacement stays")

        // A failed read never drops the other computers.
        reset()
        _ = store.putHost(mac("mac-1", "1", "token-1"))
        _ = store.putHost(mac("mac-2", "2", "token-2"))
        keychainReadFails = true
        precondition(store.putHost(mac("mac-3", "3", "token-3")) == nil, "a failed read saves nothing")
        precondition(!store.commitWelcome(mac("mac-3", "3", "token-3"), from: nil), "nor commits")
        keychainReadFails = false
        precondition(store.hosts().count == 2, "both computers are still there")

        // A failed write is not reported as saved.
        reset()
        keychainWriteFails = true
        precondition(!store.commitWelcome(mac("mac-z", "9", "token-z"), from: nil), "a failed write is not saved")
        keychainWriteFails = false
        precondition(store.host("mac-z") == nil, "nothing was written")

        print("store welcome: ended pairings never commit back, replacements stay, failed reads drop nothing")
    }
}
