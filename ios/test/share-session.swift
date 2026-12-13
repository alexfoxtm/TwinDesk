// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The share extension's staging and one ending without a device, a share sheet or the app: a
// disposable directory of fake payloads stands in for the adapter/IO, and two sessions share it.
import Foundation

@main
struct ShareSessionTests {
    static let fm = FileManager.default
    static var base: URL!

    static func payload(_ name: String, _ text: String) -> URL {
        let url = base.appendingPathComponent("payloads").appendingPathComponent(name)
        try! fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try! Data(text.utf8).write(to: url)
        return url
    }

    static func exists(_ url: URL) -> Bool { fm.fileExists(atPath: url.path) }

    static func stage(_ session: ShareSession, _ name: String, _ text: String) -> URL? {
        stage(session, session.directory, name, text)
    }

    static func stage(_ session: ShareSession, _ dir: URL, _ name: String, _ text: String) -> URL? {
        let dest = dir.appendingPathComponent(name)
        return session.stage(payload(name, text), to: dest) ? dest : nil
    }

    static func main() {
        base = fm.temporaryDirectory.appendingPathComponent("td-share-session-\(UUID().uuidString)")
        try! fm.createDirectory(at: base, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: base) }
        let root = base.appendingPathComponent("staging")
        try! fm.createDirectory(at: root, withIntermediateDirectories: true)

        // The newer share session: its staged file is the one an older session must never touch.
        let newer = ShareSession(root: root)
        newer.begin()
        let newerFile = stage(newer, "newer.txt", "newer")!
        precondition(exists(newerFile))

        // 1. A normal completion removes this session's files, and only them.
        let done = ShareSession(root: root)
        done.begin()
        let a = stage(done, "a.txt", "a")!
        let b = stage(done, done.subdirectory("0")!, "b.txt", "b")!
        precondition(exists(a) && exists(b))
        done.remove(a) // the extension removes each file as it is sent
        precondition(!exists(a))
        precondition(done.end(.completed) == .completed)
        precondition(!exists(done.directory), "a finished session leaves no staged files")
        precondition(!exists(b) && exists(newerFile))

        // 2. A cancel mid-way removes this session's files, and nothing of another session's.
        let mid = ShareSession(root: root)
        mid.begin()
        let c = stage(mid, "c.txt", "c")!
        let d = stage(mid, mid.subdirectory("1")!, "d.txt", "d")!
        precondition(exists(c) && exists(d))
        precondition(mid.end(.cancelled) == .cancelled)
        precondition(!mid.isOpen)
        precondition(!exists(mid.directory), "a cancelled session leaves no staged files")
        precondition(exists(newerFile))

        // 3. A callback that answers after the cancel writes nothing, completes nothing and
        //    removes none of the newer session's files.
        let late = payload("late.txt", "late")
        let latePath = mid.directory.appendingPathComponent("late.txt")
        precondition(!mid.stage(late, to: latePath) && !exists(latePath))
        precondition(mid.subdirectory("2") == nil && !exists(mid.directory))
        mid.remove(newerFile)
        precondition(exists(newerFile))
        precondition(!mid.stage(late, to: newer.directory.appendingPathComponent("intruder.txt")))
        precondition(mid.end(.completed) == nil && mid.end(.cancelled) == nil, "a late callback cannot end it again")
        mid.begin()
        precondition(!mid.isOpen && !exists(mid.directory), "a late callback cannot reopen the session")

        // An open session also refuses a path outside its own folder.
        precondition(!newer.stage(late, to: root.appendingPathComponent("outside.txt")))
        precondition(!newer.stage(late, to: newer.directory.appendingPathComponent("../\(mid.id.uuidString)/escape.txt")))

        // 4. One ending: Cancel wins, a late success changes nothing, and the request is dismissed once.
        let cancelled = ShareSession(root: root)
        cancelled.begin()
        let e = stage(cancelled, "e.txt", "e")!
        precondition(exists(e))
        precondition(cancelled.end(.cancelled) == .cancelled)
        precondition(!exists(cancelled.directory), "the ending removes the staged files")
        precondition(cancelled.end(.completed) == nil, "a late success after Cancel changes nothing")
        precondition(cancelled.end(.cancelled) == nil, "two callbacks in a row: the second changes nothing")
        precondition(cancelled.dismiss() == .cancelled)
        precondition(cancelled.dismiss() == nil, "the request is dismissed once")

        // 5. A timeout ends it the same way: a late callback cannot take it over.
        let timedOut = ShareSession(root: root)
        timedOut.begin()
        precondition(timedOut.end(.timedOut) == .timedOut)
        precondition(timedOut.end(.completed) == nil, "a late callback after a timeout changes nothing")
        precondition(timedOut.dismiss() == .timedOut)
        precondition(timedOut.dismiss() == nil)

        // 6. Normal completion, twice: the second answer changes nothing.
        let twice = ShareSession(root: root)
        twice.begin()
        let f = stage(twice, "f.txt", "f")!
        precondition(exists(f))
        precondition(twice.end(.completed) == .completed)
        precondition(!exists(twice.directory))
        precondition(twice.end(.completed) == nil && twice.end(.cancelled) == nil)
        precondition(twice.dismiss() == .completed)

        // The newer session's own completion still works.
        newer.end(.completed)
        precondition(!exists(newer.directory) && !exists(newerFile))
        print("share session: normal completion, cancel, timeout and a late callback end once")
    }
}
