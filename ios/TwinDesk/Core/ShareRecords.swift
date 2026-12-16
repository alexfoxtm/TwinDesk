// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The waiting-share list read back after a restart, without ever writing a pairing token: an
// entry's record keeps its computer id in the clear and a salted SHA-256 of id, fingerprint and
// token. A record that is damaged, whose copy is gone, or whose computer is no longer paired is
// never sent: only its own copy under Caches/Outbox is deleted.
import Foundation
import CryptoKit

struct ShareRecord: Codable, Equatable {
    let file: String // the copy's name inside its Outbox folder
    let id: String // the computer it belongs to ("" for a share made with none paired)
    let salt: String // random per entry: equal pairings still give different proofs
    let proof: String
}

// What the next start does with a record it found.
enum ShareRestore: Equatable {
    case wait(ShareOwner?) // still waiting for that computer (nil: the first one paired)
    case discard // never sent; only our copy is deleted
}

extension ShareOwner {
    // One-way, under a fresh salt: the token itself is never stored, written or logged.
    func proof(salt: String) -> String {
        let text = [id, fp, token, salt].joined(separator: "\n")
        return Data(SHA256.hash(data: Data(text.utf8))).map { String(format: "%02x", $0) }.joined()
    }

    func record(file: String, salt: String) -> ShareRecord {
        ShareRecord(file: file, id: id, salt: salt, proof: proof(salt: salt))
    }

    // The same computer and the same pairing, never just the same device id.
    func owns(_ record: ShareRecord) -> Bool {
        id == record.id && proof(salt: record.salt) == record.proof
    }

    static func newSalt() -> String {
        var rng = SystemRandomNumberGenerator()
        return (0..<16).map { _ in String(format: "%02x", UInt8.random(in: .min ... .max, using: &rng)) }.joined()
    }

    static func record(file: String, owner: ShareOwner?) -> ShareRecord {
        let salt = newSalt()
        return owner?.record(file: file, salt: salt) ?? ShareRecord(file: file, id: "", salt: salt, proof: "")
    }

    // A record read at the next start: may it still be sent?
    // Damaged or its file gone: no. The same computer and pairing: yes. An ownerless share: to
    // the first computer paired, as before. Anything else: no, and only our copy goes.
    static func restore(_ record: ShareRecord?, fileExists: Bool, hosts: [ShareOwner]) -> ShareRestore {
        guard let record, fileExists else { return .discard }
        if record.id.isEmpty { return .wait(nil) }
        return hosts.first { $0.owns(record) }.map { .wait($0) } ?? .discard
    }
}

// One small JSON record per Outbox folder, kept in Application Support: iOS purges Caches, and a
// record that outlives its copy is what lets the next start drop that entry instead of sending
// it. Written with complete-until-first-unlock protection: readable after the first unlock (the
// app runs in the background while the phone is locked), never before it.
struct ShareRecordStore {
    let dir: URL

    struct Found: Equatable {
        let key: String // the Outbox folder's name
        let record: ShareRecord? // nil: damaged
    }

    init(dir: URL) { self.dir = dir }

    func load() -> [Found] {
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else { return [] }
        return names.filter { $0.hasSuffix(".json") && Self.safe(String($0.dropLast(".json".count))) }.sorted().compactMap { name in
            let key = String(name.dropLast(".json".count))
            // Not readable now (file protection, a read error) is not damage: left for the next
            // start, neither sent nor deleted.
            guard let data = try? Data(contentsOf: dir.appendingPathComponent(name)) else { return nil }
            let record = try? JSONDecoder().decode(ShareRecord.self, from: data)
            return Found(key: key, record: record.flatMap { Self.plausible($0) ? $0 : nil })
        }
    }

    // A record names one plain file in its own folder, with lowercase hex of the right length.
    // Anything else is damaged, so its copy is never sent.
    private static func plausible(_ r: ShareRecord) -> Bool {
        func hex(_ s: String, _ n: Int) -> Bool { s.count == n && s.allSatisfy { $0.isHexDigit && !$0.isUppercase } }
        return !r.file.isEmpty && r.file != "." && r.file != ".." && !r.file.contains("/")
            && r.id.count <= 64 && !r.id.contains("\n")
            && hex(r.salt, 32) && (r.id.isEmpty ? r.proof.isEmpty : hex(r.proof, 64))
    }

    private static func safe(_ key: String) -> Bool {
        !key.isEmpty && key != "." && key != ".." && !key.contains("/")
            && key.allSatisfy { $0.isLetter || $0.isNumber || $0 == "." || $0 == "_" || $0 == "-" }
    }

    func put(_ record: ShareRecord, for key: String) {
        guard Self.safe(key), let data = try? JSONEncoder().encode(record) else { return }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try? data.write(to: dir.appendingPathComponent(key + ".json"),
                        options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    func remove(_ key: String) {
        guard Self.safe(key) else { return }
        try? FileManager.default.removeItem(at: dir.appendingPathComponent(key + ".json"))
    }
}
