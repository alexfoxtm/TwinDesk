// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The waiting-share records read back after a restart, without ever writing a pairing token: an
// entry's record keeps its computer id in the clear and a salted SHA-256 of id, fingerprint and
// token. A record whose pairing is gone keeps the id alone, with no proof. A record that is
// damaged, whose copy is gone, or whose computer is no longer paired is never sent: only its own
// copy under Caches/Outbox is deleted. A record that cannot be read yet (file protection) is
// reported as unreadable, so its copy and record are kept for a later read after unlock.
import Foundation
import CryptoKit

struct ShareRecord: Codable, Equatable {
    let file: String // the copy's name inside its Outbox folder
    let id: String // the computer it belongs to ("" for a share made with none paired)
    let salt: String // random per entry: equal pairings still give different proofs
    let proof: String // "" when only the computer is known (its pairing changed or was forgotten)
    // waiting | choice | sending. nil: a record from before the states existed (read as choice).
    let state: String?
    let target: String? // the share target picked for sending ("" = the connected computer)

    init(file: String, id: String, salt: String, proof: String, state: String? = nil, target: String? = nil) {
        self.file = file
        self.id = id
        self.salt = salt
        self.proof = proof
        self.state = state
        self.target = target
    }
}

// What the waiting list needs of its records, so ios/test can run it with a store that fails.
protocol ShareRecordSink {
    // nil: the records could not be read now (not the same as none).
    func load() -> [ShareRecordStore.Found]?
    @discardableResult func put(_ record: ShareRecord, for key: String) -> Bool
    @discardableResult func remove(_ key: String) -> Bool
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

    // The same computer and the same pairing, never just the same device id. A record with no
    // proof (the pairing changed or was forgotten) matches nothing.
    func owns(_ record: ShareRecord) -> Bool {
        id == record.id && !record.proof.isEmpty && proof(salt: record.salt) == record.proof
    }

    static func newSalt() -> String {
        var rng = SystemRandomNumberGenerator()
        return (0..<16).map { _ in String(format: "%02x", UInt8.random(in: .min ... .max, using: &rng)) }.joined()
    }

    static func record(file: String, owner: ShareOwner?, state: String? = nil, target: String? = nil) -> ShareRecord {
        let salt = newSalt()
        let proof = owner?.proof(salt: salt) ?? ""
        return ShareRecord(file: file, id: owner?.id ?? "", salt: salt, proof: proof, state: state, target: target)
    }
}

// One small JSON record per Outbox folder, kept in Application Support: iOS purges Caches, and a
// record that outlives its copy is what lets the next start drop that entry instead of sending
// it. Written with complete-until-first-unlock protection: readable after the first unlock (the
// app runs in the background while the phone is locked), never before it.
struct ShareRecordStore: ShareRecordSink {
    let dir: URL

    struct Found: Equatable {
        let key: String // the Outbox folder's name
        let record: ShareRecord? // nil: damaged, or unreadable now
        let unreadable: Bool // true: could not be read now (file protection, a read error), not damage

        init(key: String, record: ShareRecord?, unreadable: Bool = false) {
            self.key = key
            self.record = record
            self.unreadable = unreadable
        }
    }

    init(dir: URL) { self.dir = dir }

    func load() -> [Found]? {
        guard FileManager.default.fileExists(atPath: dir.path) else { return [] }
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else { return nil }
        return names.filter { $0.hasSuffix(".json") && Self.safe(String($0.dropLast(".json".count))) }.sorted().compactMap { name in
            let key = String(name.dropLast(".json".count))
            // Not readable now (file protection, a read error) is not damage: reported as
            // unreadable, so the caller keeps its copy and record for a read after unlock.
            guard let data = try? Data(contentsOf: dir.appendingPathComponent(name)) else {
                return Found(key: key, record: nil, unreadable: true)
            }
            let record = try? JSONDecoder().decode(ShareRecord.self, from: data)
            return Found(key: key, record: record.flatMap { Self.plausible($0) ? $0 : nil })
        }
    }

    // A record names one plain file in its own folder, with lowercase hex of the right length,
    // and a proof only when it names a computer. A record that keeps the id alone (its pairing
    // changed) is readable: a person may still pick that computer, and Forget still finds it.
    // Anything else is damaged, so its copy is never sent.
    private static func plausible(_ r: ShareRecord) -> Bool {
        func hex(_ s: String, _ n: Int) -> Bool { s.count == n && s.allSatisfy { $0.isHexDigit && !$0.isUppercase } }
        return !r.file.isEmpty && r.file != "." && r.file != ".." && !r.file.contains("/")
            && r.id.count <= 64 && !r.id.contains("\n")
            && hex(r.salt, 32) && (r.id.isEmpty ? r.proof.isEmpty : (r.proof.isEmpty || hex(r.proof, 64)))
    }

    private static func safe(_ key: String) -> Bool {
        !key.isEmpty && key != "." && key != ".." && !key.contains("/")
            && key.allSatisfy { $0.isLetter || $0.isNumber || $0 == "." || $0 == "_" || $0 == "-" }
    }

    @discardableResult
    func put(_ record: ShareRecord, for key: String) -> Bool {
        guard Self.safe(key), let data = try? JSONEncoder().encode(record) else { return false }
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try data.write(to: dir.appendingPathComponent(key + ".json"),
                           options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            return true
        } catch { return false }
    }

    @discardableResult
    func remove(_ key: String) -> Bool {
        guard Self.safe(key) else { return false }
        let url = dir.appendingPathComponent(key + ".json")
        guard FileManager.default.fileExists(atPath: url.path) else { return true }
        do { try FileManager.default.removeItem(at: url); return true } catch { return false }
    }
}
