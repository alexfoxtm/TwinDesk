// TwinDesk — GPL-3.0, see LICENSE.
// The rules of Files › Move inside TwinDesk's folder, offline (as android/.../FsBrowseMoveTest.kt).
// Run: swiftc -o /tmp/fs-move ios/TwinDesk/Core/FsMove.swift ios/test/fs-move.swift && /tmp/fs-move
import Foundation

@main
struct FsMoveTest {
    static func main() throws {
        let fm = FileManager.default
        let base = fm.temporaryDirectory.appendingPathComponent("twindesk-fs-move-\(UUID().uuidString)", isDirectory: true)
        let root = base.appendingPathComponent("TwinDesk", isDirectory: true)
        let outside = base.appendingPathComponent("Outside", isDirectory: true)
        try fm.createDirectory(at: root, withIntermediateDirectories: true)
        try fm.createDirectory(at: outside, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: base) }

        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }
        func url(_ path: String) -> URL { root.appendingPathComponent(path) }
        func folder(_ path: String) { try? fm.createDirectory(at: url(path), withIntermediateDirectories: true) }
        func file(_ path: String, _ text: String = "x") {
            try? fm.createDirectory(at: url(path).deletingLastPathComponent(), withIntermediateDirectories: true)
            fm.createFile(atPath: url(path).path, contents: Data(text.utf8))
        }
        func text(_ path: String) -> String? { (try? String(contentsOf: url(path), encoding: .utf8)) }
        func refused(_ source: String, _ to: String, _ name: String) {
            switch FsMove.plan(root: root, sourcePath: source, to: to, fm: fm) {
            case .move: check(false, "\(name) is refused")
            case .refuse: check(fm.fileExists(atPath: url(source).path), "\(name) keeps the source")
            }
        }

        check(FsMove.supported, "this app answers move")
        folder("Docs")
        folder("Inbox")
        folder("Inbox/Sub")
        file("Inbox/a.txt", "hello")

        // A file into a folder, then back to the storage top (to empty).
        switch FsMove.plan(root: root, sourcePath: "Inbox/a.txt", to: "Docs", fm: fm) {
        case .refuse(let error, _, _): check(false, "a file into a folder is planned (\(error))")
        case .move(let from, let to, let parent):
            check(parent == "Inbox", "the parent is the source folder")
            check((try? fm.moveItem(at: from, to: to)) != nil, "a file moves into a folder")
            check(text("Docs/a.txt") == "hello", "its text is intact in Docs")
            check(!fm.fileExists(atPath: url("Inbox/a.txt").path), "it left Inbox")
        }
        switch FsMove.plan(root: root, sourcePath: "Docs/a.txt", to: "", fm: fm) {
        case .refuse(let error, _, _): check(false, "empty to is the top (\(error))")
        case .move(let from, let to, _):
            check(to.deletingLastPathComponent().standardizedFileURL == root.standardizedFileURL, "empty to is the storage top")
            check((try? fm.moveItem(at: from, to: to)) != nil, "it moves back to the top")
            check(text("a.txt") == "hello", "its text is intact at the top")
        }

        // Escapes, the item itself and its own child, a taken name, a missing folder and the root.
        refused("a.txt", "..", "a .. destination")
        refused("a.txt", "Docs\t", "a tab")
        refused("a.txt", "Docs/..", "a destination with ..")
        refused("Inbox", "Inbox", "the folder itself")
        refused("Inbox", "Inbox/Sub", "a folder into its child")
        refused("", "Docs", "the root as source")
        refused("a.txt", "Gone", "a missing folder")
        file("Docs/a.txt", "other")
        refused("a.txt", "Docs", "an existing name")
        check(text("Docs/a.txt") == "other", "the destination keeps its file")

        // A symlink out of the folder is not inside it, as source or as destination.
        try? fm.createSymbolicLink(at: url("Out"), withDestinationURL: outside)
        refused("Out", "Docs", "a symlink source outside")
        refused("a.txt", "Out", "a symlink destination outside")
        check(fm.fileExists(atPath: url("a.txt").path), "a.txt is still at the top")

        // The destination from the wire: an explicit empty string is the top; absent, non-string and
        // overlong are not a destination at all (Hub refuses those; Android does too).
        check(FsMove.destination("") == .path(""), "an explicit empty destination is the storage top")
        check(FsMove.destination(nil) == .invalid, "an absent destination is refused")
        check(FsMove.destination(5) == .invalid, "a non-string destination is refused")
        check(FsMove.destination(String(repeating: "a", count: 1001)) == .invalid, "an overlong destination is refused")
        check(FsMove.destination(String(repeating: "a", count: 1000)) == .path(String(repeating: "a", count: 1000)), "the limit itself is accepted")

        // A Move without a live consent ticket is not looked at and not answered; other ops need none.
        check(FsMove.answers("move", ticket: nil) == false, "a Move without a ticket is not answered")
        let living = FsMove.Consent()
        check(FsMove.answers("move", ticket: living.ticket(session: nil)) == true, "a Move with a live ticket is answered")
        check(FsMove.answers("mkdir", ticket: nil), "mkdir needs no ticket")

        // Consent: a queued Move's ticket goes stale on Files off/on or a session change, and no
        // filesystem change runs after that.
        let consent = FsMove.Consent()
        let first = consent.ticket(session: nil)
        var ran = 0
        check(first != nil && consent.run(first!) { ran += 1; return ran } == 1, "current consent runs the change")
        consent.revoke() // Files off, or off and on again
        check(consent.run(first!) { ran += 1; return ran } == nil, "after revoke nothing runs")
        check(ran == 1, "the revoked ticket did not mutate again")
        let second = consent.ticket(session: nil)
        check(second != nil && consent.run(second!) { ran += 1; return ran } == 2, "a new permission period runs its own change")
        let s1 = UUID(), s2 = UUID()
        let older = consent.ticket(session: s1)
        let newer = consent.ticket(session: s2) // another session took the work
        check(older != nil && consent.run(older!) { ran += 1; return ran } == nil, "an older session's ticket is stale")
        check(newer != nil && consent.run(newer!) { ran += 1; return ran } == 3, "the newest session's ticket is current")

        // The session ends on Link's queue: a ticket still queued behind it cannot begin, and main
        // holding the old session ID cannot take a fresh one until the next welcome.
        let ender = FsMove.Consent()
        let queued = ender.ticket(session: s1)
        ender.end()
        check(ender.ticket(session: s1) == nil, "no fresh ticket after the session ends")
        check(queued != nil && ender.run(queued!) { ran += 1; return ran } == nil, "a queued ticket cannot begin after the session ends")
        ender.begin()
        let next = ender.ticket(session: s2)
        check(next != nil && ender.run(next!) { ran += 1; return ran } == 4, "the next session runs its own change")

        if failures > 0 {
            FileHandle.standardError.write(Data("\(failures) failed\n".utf8))
            exit(1)
        }
        print("Fs move: a file into a folder and back, with escapes, itself, a child, a taken name, a missing folder, the root and symlinks refused")
    }
}
