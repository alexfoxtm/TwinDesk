// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A waiting share survives a restart still bound to its computer and pairing, and its record
// never carries the token: the same pairing matches, another computer or a new pairing on the
// same id does not, a damaged record or a missing copy is never sent, and a record removed after
// a successful send is not read back. Run from the repository root:
//   swiftc ios/TwinDesk/Core/ShareOwner.swift ios/TwinDesk/Core/ShareRecords.swift ios/test/share-records.swift -o /tmp/share-records && /tmp/share-records
import Foundation

@main
struct ShareRecordsTest {
    static let fm = FileManager.default

    static func main() {
        let a = ShareOwner(id: "mac-a", fp: "fp-a", token: "tok-a")
        let aAgain = ShareOwner(id: "mac-a", fp: "fp-a", token: "tok-a")
        let b = ShareOwner(id: "mac-b", fp: "fp-b", token: "tok-b")
        let aRepaired = ShareOwner(id: "mac-a", fp: "fp-a2", token: "tok-a2")
        let aNewToken = ShareOwner(id: "mac-a", fp: "fp-a", token: "tok-a2")
        let aNewFp = ShareOwner(id: "mac-a", fp: "fp-a2", token: "tok-a")

        // 1. The proof binds id, fingerprint and token: only the exact pairing matches.
        let salt = "00112233445566778899aabbccddeeff"
        let ra = a.record(file: "file.txt", salt: salt)
        precondition(aAgain.owns(ra), "the same computer and pairing matches")
        precondition(!b.owns(ra), "another computer never matches")
        precondition(!aRepaired.owns(ra), "a new pairing on the same id never matches")
        precondition(!aNewToken.owns(ra) && !aNewFp.owns(ra), "a new token or fingerprint never matches")
        precondition(ra.id == "mac-a" && ra.proof.count == 64, "the id is readable, the proof is SHA-256")

        // 2. What is written reveals nothing of the pairing: no token, no fingerprint.
        let json = String(data: try! JSONEncoder().encode(ra), encoding: .utf8)!
        precondition(!json.contains(a.token) && !json.contains(a.fp), "the record never carries the token or fingerprint")
        precondition(ra.proof != a.token && ra.proof != a.fp, "the proof is not either of them")

        // 3. A fresh salt per entry: the same pairing and file give a different proof.
        let rb = a.record(file: "file.txt", salt: ShareOwner.newSalt())
        precondition(rb.salt != ra.salt && rb.proof != ra.proof, "each entry has its own salt and proof")

        // 4. The store across a restart: a sent entry's record is gone, a damaged one is reported
        //    as damaged (so its copy is deleted, never sent), and a bad path is refused.
        let unowned = ShareOwner.record(file: "u.txt", owner: nil)
        let base = fm.temporaryDirectory.appendingPathComponent("td-share-records-\(UUID().uuidString)")
        try! fm.createDirectory(at: base, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: base) }
        let store = ShareRecordStore(dir: base)
        store.put(ra, for: "folder-1")
        store.put(unowned, for: "folder-2")
        store.put(ra, for: "../escape")
        precondition(!fm.fileExists(atPath: base.deletingLastPathComponent().appendingPathComponent("escape.json").path), "a path outside the store is refused")
        let loaded = ShareRecordStore(dir: base).load()!
        precondition(loaded.map(\.key) == ["folder-1", "folder-2"], "a new process reads both records back")
        precondition(loaded.first(where: { $0.key == "folder-1" })?.record == ra, "the record reads back unchanged")

        // A successful send removed folder-1's record: the next start cannot send it again.
        ShareRecordStore(dir: base).remove("folder-1")
        precondition(!(ShareRecordStore(dir: base).load() ?? []).contains { $0.key == "folder-1" }, "a sent entry is not sent twice after a restart")

        // A damaged record still says which Outbox folder it belonged to.
        try! Data("{not json".utf8).write(to: base.appendingPathComponent("folder-3.json"))
        // A record naming a path outside its folder is damaged too.
        let bad = ShareRecord(file: "../other.txt", id: "mac-a", salt: salt, proof: a.proof(salt: salt))
        try! JSONEncoder().encode(bad).write(to: base.appendingPathComponent("folder-4.json"))
        let after = ShareRecordStore(dir: base).load()!
        precondition(after.first(where: { $0.key == "folder-3" })?.record == nil, "a record that is not JSON is damaged")
        precondition(after.first(where: { $0.key == "folder-4" })?.record == nil, "a record naming another folder is damaged")

        // A record that cannot be read now is not damage: it is reported back, so the caller
        // keeps its copy and reads it again after unlock.
        try! fm.createDirectory(at: base.appendingPathComponent("folder-5.json"), withIntermediateDirectories: true)
        let five = (ShareRecordStore(dir: base).load() ?? []).first { $0.key == "folder-5" }
        precondition(five != nil && five?.record == nil, "a record that cannot be read is reported, not dropped")

        // A record that keeps only its computer id (the pairing changed) is readable, and no
        // pairing matches it: a person may still pick that computer, and Forget still finds it.
        let idOnly = ShareRecord(file: "file.txt", id: "mac-a", salt: salt, proof: "")
        store.put(idOnly, for: "folder-6")
        let six = (ShareRecordStore(dir: base).load() ?? []).first { $0.key == "folder-6" }
        precondition(six?.record == idOnly, "the id alone is a readable record")
        precondition(!a.owns(idOnly) && !aAgain.owns(idOnly), "and no pairing matches it")

        // Files.swift is where these records are used: restored at start, flushed, and dropped
        // when sent, cancelled or forgotten.
        let root = URL(fileURLWithPath: fm.currentDirectoryPath)
        let files = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/Core/Files.swift"), encoding: .utf8)) ?? ""
        precondition(files.contains("waiting.restore("), "Files restores the waiting list at start")
        precondition(files.contains("waiting.flush("), "Files asks the waiting decisions")
        precondition(files.contains("waiting.forget("), "Forget reaches the waiting list")
        precondition(files.contains("waiting.dismissPrompt("), "Cancel drops the prompt's records")
        print("share records: same pairing only, no token stored, damaged or missing never sent, sent once")
    }
}
