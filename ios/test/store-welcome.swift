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
var keychainReadFails = false
var keychainWriteFails = false

func SecItemCopyMatching(_ query: CFDictionary, _ result: UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus {
    let account = (query as NSDictionary)[kSecAttrAccount as String] as? String ?? ""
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

    static func reset() {
        keychain = [:]
        keychainReadFails = false
        keychainWriteFails = false
    }

    static func main() {
        let store = Store.shared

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
        precondition(store.host("mac-w") != nil, "the Keychain still holds it")
        keychainWriteFails = false
        precondition(!store.commitWelcome(w, from: PairRecord(w)!), "still refused")
        precondition(store.host("mac-w") == nil, "and the removal is retried")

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
        keychainReadFails = false
        precondition(!store.commitWelcome(r, from: PairRecord(r)!), "the queued welcome is refused after the retry")
        precondition(store.host("mac-r") == nil, "the record is removed on the retry")

        // A replacement pairing is untouched by the old record's refusal.
        reset()
        let old = mac("mac-y", "e", "token-old")
        let repaired = mac("mac-y", "f", "token-new")
        _ = store.putHost(repaired)
        precondition(!store.forgetHost(PairRecord(old)!), "an old record cannot remove a replacement")
        precondition(store.host("mac-y")?.token == "token-new", "the replacement stays")
        precondition(store.commitWelcome(repaired, from: PairRecord(repaired)!), "and still commits")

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
